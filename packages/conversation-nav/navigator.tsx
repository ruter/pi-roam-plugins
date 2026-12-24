import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useAction, useComponent, useHeld, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type CSSProperties,
	type MouseEvent,
	type ReactNode,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useBookmarks } from "./bookmarks.ts";
import { ConversationLibrary } from "./contract.ts";
import { useDestinationFlash } from "./destination.ts";
import { placePreview } from "./geometry.ts";
import { useHistory } from "./history.ts";
import { Icon } from "./icons.tsx";
import { displayChord, isAlternateSearch, matchesChord } from "./keybindings.ts";
import { messages as texts } from "./messages.ts";
import type { Message } from "./model.ts";
import {
	authorOf,
	complete,
	type Range,
	searchMessages,
	snippetOf,
	suggest,
	type Turn,
	turnIndexAt,
	windowCapacity,
	windowTurns,
} from "./model.ts";
import styles from "./navigator.module.css";
import { EditingBindingsPreference, NavigationPreference } from "./preferences.ts";
import { validQuery } from "./search-history.ts";
import { SearchHistoryPanel } from "./search-history-panel.tsx";
import { SettingsEditor } from "./settings.tsx";
import { registerSearchTarget } from "./shortcut-router.ts";
import { findTranscriptScroller, watchTranscriptScroller } from "./transcript-surface.ts";

type SearchMode = "search" | "bookmarks" | "history" | "settings";
type Props = { session: SessionId; conversation: ConversationKey; root: HTMLElement };
const LIBRARY_READ = ["bookmarks", "searchHistory"] as const;

function openModal(dialog: HTMLDialogElement) {
	if (dialog.open) return;
	const show: unknown = dialog.showModal;
	if (typeof show === "function") dialog.showModal();
	else dialog.setAttribute("open", "");
}
function closeModal(dialog: HTMLDialogElement) {
	if (!dialog.open) return;
	const close: unknown = dialog.close;
	if (typeof close === "function") dialog.close();
	else {
		dialog.removeAttribute("open");
		dialog.dispatchEvent(new Event("close"));
	}
}

export function Navigator({ session, conversation, root }: Props) {
	const { t } = useMessages(texts);
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const history = useHistory(session, conversation, person);
	const link = useComponent(TranscriptEntryLink);
	const [scroller, setScroller] = useState<HTMLElement | null>(() => findTranscriptScroller(root));
	const [position, setPosition] = useState({ left: 0, top: 0, height: 0, width: 0 });
	const [active, setActive] = useState(0);
	const [hovered, setHovered] = useState<number | undefined>();
	const [frozenWindow, setFrozenWindow] = useState<readonly Turn[]>();
	const pointerInRail = useRef(false);
	const flash = useDestinationFlash(root);
	const [viewport, setViewport] = useState<{ first: number; last: number }>();
	const [configuration] = usePreference(NavigationPreference);
	const [bindings] = usePreference(EditingBindingsPreference);
	const [dialogPlacement, setDialogPlacement] = useState({ left: 0, top: 0 });
	const [mode, setMode] = useState<SearchMode>("search");
	const settingsOpen = mode === "settings";
	const bookmarksOnly = mode === "bookmarks";
	const historyOpen = mode === "history";
	const resultsVisible = mode === "search" || bookmarksOnly;

	const libraryHold = useHeld(ConversationLibrary, { session, conversation }, LIBRARY_READ);
	const library = libraryHold.kind === "ready" ? libraryHold.held.plain : undefined;
	const serverBookmarks = libraryHold.kind === "ready" ? libraryHold.held.data.bookmarks : [];
	const savedSearches = libraryHold.kind === "ready" ? libraryHold.held.data.searchHistory : [];
	const {
		shown: bookmarks,
		toggle: toggleBookmark,
		errors: bookmarkErrors,
	} = useBookmarks(serverBookmarks, library ? library.setBookmark : undefined);
	const bookmarkErrorKinds = useMemo(() => [...new Set(bookmarkErrors.values())], [bookmarkErrors]);
	const { overlap: runLibrary } = useAction();
	const callLibrary = useEffectEvent(runLibrary);
	const [searchError, setSearchError] = useState<"remember" | "clear" | undefined>();
	const [resultLimit, setResultLimit] = useState(80);

	const [preview, setPreview] = useState<Turn | undefined>();
	const previewAnchor = useRef<HTMLAnchorElement | null>(null);
	const previewElement = useRef<HTMLElement | null>(null);
	const [previewPlacement, setPreviewPlacement] = useState({ top: 0, left: 0 });
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(0);
	const searchButton = useRef<HTMLButtonElement>(null);
	const dialog = useRef<HTMLDialogElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const rows = useRef<HTMLDivElement>(null);
	const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const id = useId();

	useEffect(() => {
		setScroller(findTranscriptScroller(root));
		return watchTranscriptScroller(root, setScroller);
	}, [root]);
	useEffect(() => {
		if (!scroller) return;
		let frame = 0;
		const measure = () => {
			frame = 0;
			const r = scroller.getBoundingClientRect();
			const width = r.width || scroller.clientWidth;
			const height = r.height || scroller.clientHeight;
			setPosition((old) => {
				const next = { left: r.left, top: Math.max(8, r.top), height, width };
				return Object.keys(next).every((k) => next[k as keyof typeof next] === old[k as keyof typeof old])
					? old
					: next;
			});
			const anchors = [...scroller.querySelectorAll<HTMLElement>("[data-scroll-anchor^='entry:']")];
			let entry = 0;
			let distance = Infinity;
			let first = Infinity,
				last = 0;
			for (const el of anchors) {
				const rect = el.getBoundingClientRect();
				if (rect.bottom < r.top || rect.top > r.bottom) continue;
				const entryId = Number(el.dataset.scrollAnchor?.slice(6));
				first = Math.min(first, entryId);
				last = Math.max(last, entryId);
				const d = Math.abs(rect.top - (r.top + Math.min(r.height * 0.3, 160)));
				if (d < distance) {
					distance = d;
					entry = entryId;
				}
			}
			if (entry && history.turns.length) {
				setActive(history.turns[turnIndexAt(history.turns, entry)]!.id);
				setViewport((old) => (old?.first === first && old.last === last ? old : { first, last }));
			}
		};
		const queue = () => {
			if (!frame) frame = requestAnimationFrame(measure);
		};
		const resize = new ResizeObserver(queue);
		resize.observe(scroller);
		resize.observe(root);
		const mutation = new MutationObserver(queue);
		mutation.observe(scroller, { childList: true, subtree: true });
		scroller.addEventListener("scroll", queue, { passive: true });
		window.addEventListener("resize", queue);
		window.addEventListener("scroll", queue, true);
		measure();
		return () => {
			resize.disconnect();
			mutation.disconnect();
			scroller.removeEventListener("scroll", queue);
			window.removeEventListener("resize", queue);
			window.removeEventListener("scroll", queue, true);
			cancelAnimationFrame(frame);
		};
	}, [scroller, root, history.turns]);

	useLayoutEffect(() => {
		const el = dialog.current;
		if (!el || position.width <= 0) return;
		if (!open) {
			if (el.open) {
				closeModal(el);
				searchButton.current?.focus({ preventScroll: true });
			}
			return;
		}
		setPreview(undefined);
		if (!el.open) {
			openModal(el);
			input.current?.focus();
		}
		const center = () => {
			const area = root.getBoundingClientRect();
			const read = scroller?.getBoundingClientRect() ?? area;
			const width = el.offsetWidth,
				height = el.offsetHeight;
			const viewportTop = window.visualViewport?.offsetTop ?? 0;
			const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
			const left = Math.max(12, Math.min(window.innerWidth - width - 12, (read.left + read.right - width) / 2));
			const top = Math.max(
				viewportTop + 12,
				Math.min(viewportTop + viewportHeight - height - 12, (area.top + area.bottom - height) / 2),
			);
			setDialogPlacement((old) => (old.left === left && old.top === top ? old : { left, top }));
		};
		const observer = new ResizeObserver(center);
		observer.observe(el);
		observer.observe(root);
		if (scroller) observer.observe(scroller);
		window.addEventListener("resize", center);
		center();
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", center);
		};
	}, [open, root, scroller, position]);
	useEffect(() => () => clearTimeout(previewTimer.current), []);
	useEffect(() => {
		if (!open) return;
		clearTimeout(previewTimer.current);
		setPreview(undefined);
	}, [open]);
	// Switching conversations, surfaces or accounts never leaves one conversation's search or mode in another's.
	// biome-ignore lint/correctness/useExhaustiveDependencies: resets local dialog state per scope.
	useEffect(() => {
		setMode("search");
		setQuery("");
		setSelected(0);
		setOpen(false);
		setSearchError(undefined);
		setResultLimit(80);
	}, [session, conversation, root, person]);

	function toggle(entry: number) {
		toggleBookmark(entry);
	}
	function remember(term: string, matched: boolean) {
		if (!library || !matched) return;
		const cleaned = validQuery(term);
		if (cleaned === undefined) return;
		void callLibrary((ctx) => library.rememberSearch({ query: cleaned }, ctx)).then((result) => {
			setSearchError(result.kind === "failed" ? "remember" : undefined);
		});
	}
	function clearHistory() {
		if (!library) return;
		void callLibrary((ctx) => library.clearSearchHistory(ctx)).then((result) => {
			setSearchError(result.kind === "failed" ? "clear" : undefined);
		});
	}

	const messages = useMemo(
		() => (bookmarksOnly ? history.messages.filter((m) => bookmarks.has(m.id)) : history.messages),
		[bookmarksOnly, bookmarks, history.messages],
	);
	// Phase one: match and rank only (no highlight ranges for messages that are not rendered).
	const hits = useMemo(() => (query.trim() ? searchMessages(messages, query) : []), [messages, query]);
	const suggestions = useMemo(() => suggest(history.words, query), [history.words, query]);
	const bookmarkedMessages = useMemo(
		() =>
			bookmarksOnly
				? messages
						.filter((message) => bookmarks.has(message.id))
						.slice()
						.reverse()
				: [],
		[bookmarksOnly, bookmarks, messages],
	);
	const resultCount = query.trim() ? hits.length : bookmarksOnly ? bookmarkedMessages.length : 0;

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new query, mode or scope starts at the first page.
	useEffect(() => {
		setResultLimit(80);
	}, [query, mode, session, conversation]);
	// Phase two: build snippets and highlight ranges only for the rendered page of results, within the 180-char window.
	const shown: (Message & { ranges?: Range[] })[] = useMemo(() => {
		if (query.trim()) {
			return hits.slice(0, resultLimit).map((hit) => {
				const { snippet, ranges } = snippetOf(hit.message.text, query, hit.at);
				return { ...hit.message, text: snippet, ranges };
			});
		}
		return bookmarkedMessages.slice(0, resultLimit).map((message) => ({ ...message }));
	}, [query, hits, resultLimit, bookmarkedMessages]);
	const selectableCount = historyOpen ? savedSearches.length : resultsVisible ? shown.length : 0;
	useEffect(() => {
		setSelected((i) => Math.min(i, Math.max(0, selectableCount - 1)));
	}, [selectableCount]);
	const capacity = windowCapacity(position.height, configuration.minimum, configuration.maximum);
	const computedWindow = useMemo(
		() => windowTurns(history.turns, active, capacity, viewport),
		[history.turns, active, capacity, viewport],
	);
	const windowed = frozenWindow ?? computedWindow;
	useEffect(() => {
		rows.current
			?.querySelector<HTMLElement>(
				historyOpen ? `[data-history-index="${selected}"]` : `[data-result-index="${selected}"]`,
			)
			?.scrollIntoView({ block: "nearest" });
	}, [selected, historyOpen]);
	useLayoutEffect(() => {
		const anchor = previewAnchor.current;
		const card = previewElement.current;
		if (!preview || open || !anchor || !card) return;
		if (position.height <= 0 || !windowed.some((turn) => turn.id === preview.id)) {
			setPreview(undefined);
			return;
		}
		const place = () => {
			if (!anchor.isConnected) {
				setPreview(undefined);
				return;
			}
			const box = card.getBoundingClientRect();
			const next = placePreview(anchor.getBoundingClientRect(), box.width, box.height, {
				width: window.innerWidth,
				height: window.visualViewport?.height ?? window.innerHeight,
				top: window.visualViewport?.offsetTop ?? 0,
			});
			setPreviewPlacement((old) => (old.top === next.top && old.left === next.left ? old : next));
		};
		const observer = new ResizeObserver(place);
		observer.observe(card);
		observer.observe(anchor);
		observer.observe(root);
		window.addEventListener("resize", place);
		place();
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", place);
		};
	}, [preview, open, position, windowed, root]);

	function entryLink(entry: number, children: (href: string) => ReactNode) {
		return (
			<TranscriptEntryLink
				key={entry}
				session={session}
				conversation={conversation}
				entry={entry as Parameters<typeof TranscriptEntryLink>[0]["entry"]}
			>
				{children}
			</TranscriptEntryLink>
		);
	}
	function jump(event: MouseEvent<HTMLAnchorElement>, entry: number) {
		if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) flash(entry);
	}
	function close() {
		setOpen(false);
	}
	function updateQuery(value: string) {
		setQuery(value);
		setMode((old) => (old === "bookmarks" ? "bookmarks" : "search"));
		setSelected(0);
	}
	function showPreview(turn: Turn, anchor: HTMLAnchorElement) {
		clearTimeout(previewTimer.current);
		previewAnchor.current = anchor;
		setPreview(turn);
	}
	function hidePreview() {
		clearTimeout(previewTimer.current);
		previewTimer.current = setTimeout(() => setPreview(undefined), 160);
	}
	const visible =
		history.available && Boolean(link) && position.width > 0 && position.height > 160 && root.isConnected;
	const visibleRef = useRef(false);
	visibleRef.current = visible;
	const openSearchFromShortcut = useEffectEvent(() => {
		setMode("search");
		setOpen(true);
		requestAnimationFrame(() => {
			input.current?.focus();
			input.current?.select();
		});
	});
	useEffect(() => {
		return registerSearchTarget({
			root,
			session,
			conversation,
			matches: (event) => matchesChord(bindings.search, event) || isAlternateSearch(event),
			available: () => visibleRef.current,
			open: () => openSearchFromShortcut(),
		});
	}, [root, session, conversation, bindings.search]);
	const style = {
		"--nav-left": `${position.left + 8}px`,
		"--nav-top": `${position.top + position.height / 2}px`,
		"--nav-edge-top": `${position.top + 12}px`,
		"--nav-height": `${Math.min(560, position.height - 48)}px`,
		"--panel-left": `${dialogPlacement.left}px`,
		"--panel-top": `${dialogPlacement.top}px`,
	} as CSSProperties;
	if (!visible) return null;
	return (
		<div className={styles.scope} style={style} data-conversation-navigator="" data-conversation={conversation}>
			<nav
				className={styles.rail}
				aria-label={t("navigation")}
				onPointerEnter={() => {
					pointerInRail.current = true;
					setFrozenWindow((old) => old ?? computedWindow);
				}}
				onPointerLeave={(event) => {
					pointerInRail.current = false;
					if (!event.currentTarget.contains(document.activeElement)) setFrozenWindow(undefined);
					setHovered(undefined);
					hidePreview();
				}}
				onFocus={() => {
					setFrozenWindow((old) => old ?? computedWindow);
				}}
				onBlur={(event) => {
					if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
					pointerInRail.current = false;
					setFrozenWindow(undefined);
					setHovered(undefined);
					hidePreview();
				}}
			>
				<button
					ref={searchButton}
					className={styles.searchTrigger}
					data-nav-search=""
					type="button"
					aria-label={`${t("searchPlaceholder")} (${displayChord(bindings.search)} / ${displayChord("alt+k")})`}
					aria-haspopup="dialog"
					aria-expanded={open}
					onClick={() => {
						setMode("search");
						setOpen(true);
					}}
				>
					<Icon name="search" />
				</button>
				<div className={styles.divider} />
				<div
					className={styles.ticks}
					onPointerLeave={() => {
						setHovered(undefined);
						hidePreview();
					}}
				>
					{windowed.map((turn, index) =>
						entryLink(turn.id, (href) => (
							<a
								key={turn.id}
								href={href}
								className={styles.tick}
								data-tick-entry={turn.id}
								data-active={turn.id === active ? "" : undefined}
								data-saved={bookmarks.has(turn.id) ? "" : undefined}
								aria-label={t("turnLabel", turn.number, turn.text.slice(0, 80))}
								aria-current={turn.id === active ? "step" : undefined}
								onFocus={(event) => {
									showPreview(turn, event.currentTarget);
									setHovered(index);
								}}
								onPointerEnter={(event) => {
									showPreview(turn, event.currentTarget);
									setFrozenWindow((old) => old ?? computedWindow);
									setHovered(index);
								}}
								onClick={(event) => {
									jump(event, turn.id);
									setActive(turn.id);
									setPreview(undefined);
								}}
							>
								<span
									style={{
										transform: `scaleX(${hovered === undefined ? 1 : 1 + 1.1 * Math.exp(-((index - hovered) ** 2) / 2.88)})`,
									}}
								/>
							</a>
						)),
					)}
				</div>
				<button
					type="button"
					className={`${styles.iconButton} ${styles.railSettings}`}
					data-nav-settings=""
					aria-label={t("navSettings")}
					title={t("navSettings")}
					aria-haspopup="dialog"
					aria-expanded={open && settingsOpen}
					onClick={() => {
						setMode("settings");
						setOpen(true);
					}}
				>
					<Icon name="settings" />
				</button>
			</nav>
			{preview && !open && (
				<section
					ref={previewElement}
					className={styles.preview}
					data-nav-preview=""
					style={previewPlacement}
					onPointerEnter={() => clearTimeout(previewTimer.current)}
					onPointerLeave={hidePreview}
					aria-label={t("preview")}
				>
					<div className={styles.previewMeta}>
						<span>{t("turn", preview.number)}</span>
						<time>{t("time", preview.time)}</time>
						<button
							type="button"
							className={styles.iconButton}
							data-saved={bookmarks.has(preview.id) ? "" : undefined}
							aria-label={bookmarks.has(preview.id) ? t("removeBookmark") : t("addBookmark")}
							aria-pressed={bookmarks.has(preview.id)}
							onClick={() => void toggle(preview.id)}
						>
							<Icon name="bookmark" />
						</button>
					</div>
					{entryLink(preview.id, (href) => (
						<a
							className={styles.previewTitle}
							href={href}
							onClick={(event) => {
								jump(event, preview.id);
								setPreview(undefined);
							}}
						>
							{preview.text}
						</a>
					))}
					<p className={styles.previewReply}>{preview.reply || t("noReply")}</p>
					{bookmarkErrorKinds.map((kind) => (
						<output key={kind} data-bookmark-error={kind}>
							{t(kind === "limit" ? "bookmarkLimit" : "bookmarkError")}
						</output>
					))}
				</section>
			)}
			<dialog
				ref={dialog}
				className={styles.dialog}
				data-nav-dialog=""
				aria-labelledby={`${id}-title`}
				onKeyDown={(e) => {
					if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
					if (e.key === "Escape") close();
				}}
				onCancel={() => setOpen(false)}
				onClose={() => setOpen(false)}
				onClick={(e) => {
					if (e.target === e.currentTarget) close();
				}}
			>
				<div className={styles.dialogContent}>
					<div className={styles.searchHead}>
						<Icon name="search" />
						<div className={styles.searchInput}>
							<input
								ref={input}
								data-nav-search-input=""
								value={query}
								placeholder={t("searchPlaceholder")}
								aria-label={t("searchPlaceholder")}
								role="combobox"
								aria-autocomplete="list"
								aria-expanded={resultsVisible || historyOpen}
								aria-controls={
									historyOpen ? `${id}-history-results` : resultsVisible ? `${id}-results` : undefined
								}
								aria-activedescendant={
									historyOpen && savedSearches[selected]
										? `${id}-history-${selected}`
										: resultsVisible && shown[selected]
											? `${id}-result-${selected}`
											: undefined
								}
								onChange={(event) => updateQuery(event.target.value)}
								onKeyDown={(event) => {
									if (event.nativeEvent.isComposing) return;
									if (event.key === "ArrowDown" || event.key === "ArrowUp") {
										event.preventDefault();
										setSelected((index) =>
											selectableCount
												? (index + (event.key === "ArrowDown" ? 1 : -1) + selectableCount) % selectableCount
												: 0,
										);
									} else if (event.key === "Enter") {
										event.preventDefault();
										rows.current
											?.querySelector<HTMLElement>(
												historyOpen
													? `[data-history-index="${selected}"]`
													: `[data-result-index="${selected}"] a`,
											)
											?.click();
									} else if (
										event.key === "Tab" &&
										!event.shiftKey &&
										resultsVisible &&
										query.trim() &&
										suggestions[0]
									) {
										event.preventDefault();
										updateQuery(complete(query, suggestions[0].text));
									}
								}}
							/>
							{query && (
								<button
									type="button"
									className={`${styles.iconButton} ${styles.clearSearch}`}
									aria-label={t("clearSearch")}
									title={t("clearSearch")}
									onClick={() => {
										updateQuery("");
										input.current?.focus();
									}}
								>
									<Icon name="clear" />
								</button>
							)}
						</div>
						<button
							type="button"
							className={styles.closeSearchButton}
							data-nav-close=""
							aria-label={t("closeSearch")}
							onClick={close}
						>
							<span>{t("close")}</span>
							<kbd>Esc</kbd>
						</button>
					</div>
					<div className={styles.contextLine}>
						<h2 id={`${id}-title`}>{t("currentConversation")}</h2>
						<span>{history.loading ? t("indexing") : t("turns", history.turns.length)}</span>
						<div className={styles.contextActions}>
							{mode !== "search" && (
								<button
									type="button"
									className={styles.iconButton}
									data-nav-back=""
									aria-label={t("backToSearch")}
									title={t("backToSearch")}
									onClick={() => {
										setMode("search");
										setSelected(0);
										input.current?.focus();
									}}
								>
									<Icon name="back" />
								</button>
							)}
							<button
								type="button"
								className={`${styles.iconButton} ${styles.settingsTrigger}`}
								data-nav-history-mode=""
								aria-label={t("searchHistoryTitle")}
								title={t("searchHistoryTitle")}
								aria-pressed={historyOpen}
								onClick={() => {
									setMode(historyOpen ? "search" : "history");
									setSelected(0);
								}}
							>
								<Icon name="history" />
							</button>
							<button
								type="button"
								className={styles.filter}
								data-nav-bookmarks=""
								aria-pressed={bookmarksOnly}
								onClick={() => {
									setMode(bookmarksOnly ? "search" : "bookmarks");
									setSelected(0);
								}}
							>
								<Icon name="bookmark" />
								{t("bookmarks")}
								{bookmarks.size ? <span>{bookmarks.size}</span> : null}
							</button>
							<button
								type="button"
								className={`${styles.iconButton} ${styles.settingsTrigger}`}
								aria-label={t("navSettings")}
								title={t("navSettings")}
								aria-pressed={settingsOpen}
								onClick={() => setMode(settingsOpen ? "search" : "settings")}
							>
								<Icon name="settings" />
							</button>
						</div>
					</div>
					{settingsOpen ? (
						<SettingsEditor />
					) : historyOpen ? (
						<SearchHistoryPanel
							terms={savedSearches}
							selected={selected}
							onSelect={setSelected}
							listRef={rows}
							id={id}
							onClear={clearHistory}
							onPick={(term) => {
								setMode("search");
								setQuery(term);
								setSelected(0);
								requestAnimationFrame(() => input.current?.focus());
							}}
						/>
					) : (
						<>
							{query.trim() && suggestions.length > 0 && (
								<fieldset className={styles.suggestions} aria-label={t("suggestions")}>
									<span>{t("complete")}</span>
									{suggestions.map((s) => (
										<button
											key={s.text}
											type="button"
											onClick={() => {
												updateQuery(complete(query, s.text));
												input.current?.focus();
											}}
										>
											{s.text}
											<small>{s.count}</small>
										</button>
									))}
								</fieldset>
							)}
							<div className={styles.resultHeading} aria-live="polite">
								<span>
									{query.trim()
										? `${t("matches", resultCount)}${history.loading ? t("indexingSuffix") : ""}`
										: bookmarksOnly
											? t("savedMessages")
											: t("searchScope")}
								</span>
								<span>{query.trim() && suggestions.length ? t("tabComplete") : ""}</span>
							</div>
							<div
								ref={rows}
								className={styles.results}
								id={`${id}-results`}
								role="listbox"
								aria-label={t("conversationMessages")}
							>
								{shown.map((m, i) => {
									const author = authorOf(m, person);
									const roleText =
										author.kind === "you"
											? t("you")
											: author.kind === "assistant"
												? "Pi"
												: author.kind === "person"
													? author.name
													: t("otherUser");
									return (
										<div
											key={m.id}
											className={styles.result}
											role="option"
											tabIndex={-1}
											id={`${id}-result-${i}`}
											aria-selected={selected === i}
											data-result-index={i}
											onPointerMove={() => setSelected(i)}
										>
											{entryLink(m.id, (href) => (
												<a
													href={href}
													tabIndex={-1}
													onClick={(event) => {
														remember(
															query,
															Boolean(query.trim()) && hits.some((hit) => hit.message.id === m.id),
														);
														jump(event, m.id);
														close();
													}}
												>
													<span className={styles.resultMeta}>
														<span className={styles.role}>{roleText}</span>
														<time>{t("time", m.time)}</time>
													</span>
													<span className={styles.resultText}>
														<Highlighted text={m.text} ranges={m.ranges} />
													</span>
													<span className={styles.resultArrow}>
														<Icon name="arrow" />
													</span>
												</a>
											))}
											<button
												className={styles.resultSave}
												type="button"
												tabIndex={selected === i ? 0 : -1}
												aria-label={bookmarks.has(m.id) ? t("removeBookmark") : t("addBookmark")}
												aria-pressed={bookmarks.has(m.id)}
												data-saved={bookmarks.has(m.id) ? "" : undefined}
												data-bookmark-entry={m.id}
												onClick={() => void toggle(m.id)}
											>
												<Icon name="bookmark" />
											</button>
										</div>
									);
								})}
								{resultCount > shown.length && (
									<button
										type="button"
										className={styles.loadMore}
										data-load-more=""
										onClick={() => setResultLimit((n) => n + 80)}
									>
										{t("loadMore", resultCount - shown.length)}
									</button>
								)}
								{shown.length === 0 && (
									<div className={styles.empty}>
										<Icon name={bookmarksOnly ? "bookmark" : "search"} />
										<p>
											{query.trim()
												? t("nothingFound")
												: bookmarksOnly
													? t("noBookmarks")
													: history.loading
														? t("reading")
														: t("startSearch")}
										</p>
										<span>
											{query.trim()
												? t("tryShorter")
												: bookmarksOnly
													? t("bookmarkHint")
													: t("startSearchHint")}
										</span>
									</div>
								)}
							</div>
						</>
					)}

					{history.error && (
						<div className={styles.error} role="alert">
							{t("readFailed")}
							<button type="button" onClick={history.retry}>
								{t("retry")}
							</button>
						</div>
					)}
					{bookmarkErrorKinds.map((kind) => (
						<output key={kind} className={styles.error} data-bookmark-error={kind}>
							{t(kind === "limit" ? "bookmarkLimit" : "bookmarkError")}
						</output>
					))}
					{searchError && (
						<output className={styles.error} data-search-history-error="">
							{t(searchError === "clear" ? "searchClearFailed" : "searchSaveFailed")}
						</output>
					)}
					{libraryHold.kind === "failed" && (
						<output className={styles.error} data-library-error="">
							{libraryHold.error}
						</output>
					)}
					<footer className={styles.footer}>
						<span>
							<kbd>↑</kbd>
							<kbd>↓</kbd> {t("choose")} <kbd>↵</kbd> {historyOpen ? t("useTerm") : t("locate")}
						</span>
						<span>
							{t("searchScope")}
							<kbd>esc</kbd> {t("close")}
						</span>
					</footer>
				</div>
			</dialog>
		</div>
	);
}

function Highlighted({ text, ranges }: { text: string; ranges?: readonly Range[] }) {
	if (!ranges?.length) return <>{text}</>;
	const parts: ReactNode[] = [];
	let at = 0;
	for (const range of ranges) {
		const start = Math.max(at, Math.min(text.length, range.start));
		const end = Math.max(start, Math.min(text.length, range.end));
		if (start > at) parts.push(text.slice(at, start));
		if (end > start) parts.push(<mark key={`${start}-${end}`}>{text.slice(start, end)}</mark>);
		at = end;
	}
	if (at < text.length) parts.push(text.slice(at));
	return <>{parts}</>;
}
