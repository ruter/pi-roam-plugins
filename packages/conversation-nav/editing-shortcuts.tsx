import { Composer, type ComposerValue } from "@earendil-works/elanor-react";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, useAction, useHeld, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { composerPromptOf, useComposerSurface } from "./composer-surface.ts";
import { PromptStash } from "./contract.ts";
import {
	hasUpload,
	lineRange,
	offsetText,
	previousWordRange,
	promptSelection,
	restoreDeletionOnce,
	sameSegments,
	selectionContainsUpload,
	sliceValue,
	stashSegmentsOf,
	valueLength,
} from "./editing-model.ts";
import { historyKey, useHistorySnapshot } from "./history-index.ts";
import { matchesChord } from "./keybindings.ts";
import { messages as texts } from "./messages.ts";
import { ownPrompts } from "./model.ts";
import styles from "./navigator.module.css";
import { EditingBindingsPreference } from "./preferences.ts";

type Notice =
	| "upload"
	| "occupied"
	| "unsupported"
	| "restored"
	| "failed"
	| "busy"
	| "savedKept"
	| "stale"
	| "expired"
	| "unconfirmed"
	| "discarded";
const CURRENT_READ = ["current"] as const;
const VIEW_READ = ["view"] as const;
/** Safety margin kept before a claim's local deadline, capped to a quarter of short leases. */
const LEASE_SAFETY_MS = 25;
/** Bounded delayed retry for automatic restores that hit a busy stash. */
const BUSY_RETRY_MS = 800;
const BUSY_RETRY_LIMIT = 3;
function monotonicNow(): number {
	return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function latestViewEntry(view: unknown): number {
	const entries = (view as { entries?: readonly { id?: unknown }[] } | null | undefined)?.entries;
	if (!Array.isArray(entries)) return 0;
	let max = 0;
	for (const entry of entries) if (typeof entry?.id === "number" && entry.id > max) max = entry.id;
	return max;
}

/** Inside Composer.Root via the official footer slot. Stashes live on the server; deletions stay in memory. */
export function EditingShortcuts({ where }: ComposerButtonProps) {
	const { t } = useMessages(texts);
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const session = where.session;
	const conversation = where.conversation;
	const indexKey = historyKey(person, session, conversation);
	const params = session && conversation ? { session, conversation } : undefined;
	const hold = useHeld(PromptStash, params, CURRENT_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const stash = held ? held.data.current : null;
	const stashRef = useRef(stash);
	stashRef.current = stash;
	const conversationHold = useHeld(AgentConversation, params, VIEW_READ);
	const view = conversationHold.kind === "ready" ? conversationHold.held.data.view : undefined;
	const viewReady = view !== undefined && view !== null;
	const viewLatest = viewReady ? latestViewEntry(view) : 0;
	const snapshot = useHistorySnapshot(indexKey);
	const { overlap } = useAction(held);
	const run = useEffectEvent(overlap);
	const messages = snapshot.messages;
	const own = useMemo(() => ownPrompts(messages, person), [messages, person]);
	const actions = Composer.useActions();
	const status = Composer.useStatus();
	const value = Composer.useValue((current: ComposerValue) => current);
	const [bindings] = usePreference(EditingBindingsPreference);
	const marker = useRef<HTMLSpanElement>(null);
	const killed = useRef<ComposerValue>([]);
	// Generation counters: each async flow captures the generation it started in and touches nothing once the scope
	// (person, session, conversation) changed or the component unmounted. Busy flags hold the generation that owns them.
	const generation = useRef(0);
	const mounted = useRef(true);
	const saving = useRef(0);
	const claiming = useRef(0);
	const marking = useRef(0);
	const markingPromise = useRef<Promise<void> | null>(null);
	const busyRetry = useRef<{ key: string; count: number; timer?: ReturnType<typeof setTimeout> }>({
		key: "",
		count: 0,
	});
	// Only the composer instance that saved a stash may auto-restore it; other tabs/devices only get the manual button.
	const ownStashId = useRef<string | undefined>(undefined);
	const [notice, setNotice] = useState<Notice>();
	const [visible, setVisible] = useState(
		() => typeof document === "undefined" || document.visibilityState !== "hidden",
	);
	const visibleRef = useRef(visible);
	visibleRef.current = visible;
	const statusRef = useRef(status);
	statusRef.current = status;
	const [retryTick, setRetryTick] = useState(0);
	const attempts = useRef<{ key: string; count: number }>({ key: "", count: 0 });
	const scopeKey = indexKey ?? "";

	const isCurrent = useEffectEvent((gen: number) => mounted.current && generation.current === gen);

	function clearBusyTimer() {
		const timer = busyRetry.current.timer;
		if (timer !== undefined) {
			clearTimeout(timer);
			busyRetry.current.timer = undefined;
		}
	}
	function resetBusyRetry(key = "") {
		clearBusyTimer();
		busyRetry.current = { key, count: 0 };
	}
	function scheduleBusyRetry(gen: number, key: string) {
		if (!isCurrent(gen)) return;
		clearBusyTimer();
		if (busyRetry.current.key !== key) busyRetry.current = { key, count: 0 };
		if (busyRetry.current.count >= BUSY_RETRY_LIMIT) return;
		busyRetry.current.count += 1;
		busyRetry.current.timer = setTimeout(() => {
			busyRetry.current.timer = undefined;
			if (!isCurrent(gen)) return;
			// Give the re-evaluation a fresh attempt budget; the bounded busy counter above prevents loops.
			attempts.current = { key: "", count: 0 };
			setRetryTick((n) => n + 1);
		}, BUSY_RETRY_MS);
	}

	// biome-ignore lint/correctness/useExhaustiveDependencies: resets the async generation on scope change.
	useLayoutEffect(() => {
		generation.current += 1;
		mounted.current = true;
		ownStashId.current = undefined;
		killed.current = [];
		saving.current = 0;
		claiming.current = 0;
		marking.current = 0;
		markingPromise.current = null;
		attempts.current = { key: "", count: 0 };
		const timer = busyRetry.current.timer;
		if (timer !== undefined) clearTimeout(timer);
		busyRetry.current = { key: "", count: 0 };
		setNotice(undefined);
		return () => {
			// Layout-effect cleanup runs at commit time, shrinking the window in which an in-flight flow could still
			// see the previous scope as current.
			mounted.current = false;
			generation.current += 1;
			markingPromise.current = null;
			const pendingTimer = busyRetry.current.timer;
			if (pendingTimer !== undefined) clearTimeout(pendingTimer);
			busyRetry.current = { key: "", count: 0 };
		};
	}, [scopeKey]);

	useEffect(() => {
		if (typeof document === "undefined") return;
		const onVisibility = () => {
			const next = document.visibilityState === "visible";
			visibleRef.current = next;
			setVisible(next);
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, []);

	// A new visibility state may retry the automatic lifecycle from a clean attempt budget.
	// biome-ignore lint/correctness/useExhaustiveDependencies: visible is an intentional trigger to reset the budget.
	useEffect(() => {
		attempts.current = { key: "", count: 0 };
		const timer = busyRetry.current.timer;
		if (timer !== undefined) clearTimeout(timer);
		busyRetry.current = { key: "", count: 0 };
	}, [visible]);

	// Forget the saved-stash identity once that stash is gone or replaced by another.
	useEffect(() => {
		if (ownStashId.current !== undefined && (stash === null || stash.stashId !== ownStashId.current)) {
			ownStashId.current = undefined;
		}
	}, [stash]);

	async function releaseBestEffort(
		plain: NonNullable<typeof held>["plain"],
		stashId: string,
		claimId: string,
	): Promise<void> {
		try {
			await run((ctx) => plain.releaseClaim({ stashId, claimId }, ctx));
		} catch {
			// Best effort: a released reference or lost connection leaves the short lease to expire on its own.
		}
	}

	const restore = useEffectEvent(async (manual: boolean, attemptKey = "") => {
		if (!stash || !held || !person || !indexKey || status.disabled || status.readOnly || claiming.current !== 0)
			return;
		const gen = generation.current;
		const plain = held.plain;
		const before = actions.getValue();
		if (!manual && valueLength(before) !== 0) return;
		claiming.current = gen;
		// Lock the stash identity before any await: waiting for markReady may only refresh the revision of this same
		// stash, never switch the restore to a different stash that replaced it meanwhile.
		const expectedStashId = stash.stashId;
		try {
			// A manual restore that arrives while markReady is in flight waits for it to settle, then claims the
			// latest revision of the same stash (markReady can bump the revision) instead of racing it.
			if (manual && marking.current !== 0) {
				const pending = markingPromise.current;
				if (pending) {
					try {
						await pending;
					} catch {
						// A failed markReady settles too; the claim below reports the stash's actual state.
					}
				}
				if (!isCurrent(gen)) return;
				if (statusRef.current.disabled || statusRef.current.readOnly) return;
			}
			const liveStash = stashRef.current;
			if (!liveStash || liveStash.stashId !== expectedStashId) {
				if (isCurrent(gen)) setNotice("stale");
				return;
			}
			const expectedRevision = liveStash.revision;
			const startedAt = monotonicNow();
			const result = await run((ctx) => plain.claim({ stashId: expectedStashId, revision: expectedRevision }, ctx));
			const auto = !manual;
			const retryAuto = () => {
				if (auto && isCurrent(gen)) setRetryTick((n) => n + 1);
			};
			if (!isCurrent(gen)) {
				// Scope changed while claiming: never touch the editor; free the lease if we took one.
				if (result.kind === "done" && result.value.kind === "claimed") {
					await releaseBestEffort(plain, result.value.stash.stashId, result.value.claimId);
				}
				return;
			}
			if (result.kind === "failed") {
				if (auto) resetBusyRetry(attemptKey);
				setNotice("failed");
				retryAuto();
				return;
			}
			if (result.value.kind === "empty") {
				if (auto) resetBusyRetry(attemptKey);
				retryAuto();
				return;
			}
			if (result.value.kind === "stale") {
				if (auto) resetBusyRetry(attemptKey);
				setNotice("stale");
				retryAuto();
				return;
			}
			if (result.value.kind === "busy") {
				setNotice("busy");
				if (auto) scheduleBusyRetry(gen, attemptKey);
				return;
			}
			resetBusyRetry(attemptKey);
			const { claimId, leaseMs, stash: body } = result.value;
			const latest = stashRef.current;
			// Re-check the claimed identity against this scope's stash before touching the editor.
			if (
				body.stashId !== expectedStashId ||
				body.revision !== expectedRevision ||
				latest?.stashId !== expectedStashId ||
				latest.revision !== expectedRevision
			) {
				await releaseBestEffort(plain, body.stashId, claimId);
				setNotice("stale");
				retryAuto();
				return;
			}
			// Clock-independent lease check: the local monotonic deadline is derived from the granted relative lease,
			// never from the server's wall clock. A claim whose response arrived after the deadline is expired.
			const margin = Math.min(LEASE_SAFETY_MS, Math.floor(Math.max(0, leaseMs) / 4));
			const localDeadline = startedAt + Math.max(0, leaseMs - margin);
			if (monotonicNow() >= localDeadline) {
				await releaseBestEffort(plain, body.stashId, claimId);
				setNotice("expired");
				retryAuto();
				return;
			}
			const liveStatus = statusRef.current;
			if (liveStatus.disabled || liveStatus.readOnly) {
				await releaseBestEffort(plain, body.stashId, claimId);
				return;
			}
			const current = actions.getValue();
			if (auto) {
				// Auto restore re-checks synchronously before inserting: still visible, still the saving instance, and
				// the composer still empty. Otherwise release the lease and wait for the next evaluation.
				const isVisibleNow =
					visibleRef.current && (typeof document === "undefined" || document.visibilityState === "visible");
				if (!isVisibleNow || ownStashId.current !== expectedStashId || valueLength(current) !== 0) {
					await releaseBestEffort(plain, body.stashId, claimId);
					retryAuto();
					return;
				}
			}
			const segments = body.segments as unknown as ComposerValue;
			const content: ComposerValue = valueLength(current) ? [...segments, "\n\n"] : segments;
			let inserted = false;
			try {
				inserted = actions.insert(content, { at: { start: 0, end: 0 } });
			} catch {
				inserted = false;
			}
			if (!inserted) {
				await releaseBestEffort(plain, body.stashId, claimId);
				if (isCurrent(gen)) setNotice("failed");
				return;
			}
			// The draft is in the editor now; this instance must not auto-restore it a second time.
			if (ownStashId.current === body.stashId) ownStashId.current = undefined;
			// Only after the editor took the text do we retire the stash on the server. Never report success unless
			// the server confirmed it; a transient failure is retried once without inserting the text again.
			let finished = await run((ctx) => plain.finishRestore({ stashId: body.stashId, claimId }, ctx));
			if (finished.kind === "failed" && isCurrent(gen)) {
				finished = await run((ctx) => plain.finishRestore({ stashId: body.stashId, claimId }, ctx));
			}
			if (!isCurrent(gen)) return;
			if (finished.kind === "done" && finished.value === "restored") {
				setNotice("restored");
				if (manual) actions.focus({ at: "caret" });
			} else {
				// Stale (for example an expired lease) or still unconfirmed: warn instead of claiming success.
				setNotice("unconfirmed");
			}
		} finally {
			if (claiming.current === gen) claiming.current = 0;
		}
	});

	const discard = useEffectEvent(async () => {
		if (!stash || !held || !person || !indexKey || status.disabled || status.readOnly) return;
		const gen = generation.current;
		const expectedStashId = stash.stashId;
		const expectedRevision = stash.revision;
		const result = await run((ctx) =>
			held.plain.discard({ stashId: expectedStashId, revision: expectedRevision }, ctx),
		);
		if (!isCurrent(gen)) return;
		if (result.kind === "failed") {
			setNotice("failed");
			return;
		}
		if (result.value === "discarded") {
			if (ownStashId.current === expectedStashId) ownStashId.current = undefined;
			setNotice("discarded");
		} else if (result.value === "busy") {
			setNotice("busy");
		} else {
			setNotice("stale");
		}
	});

	const stashDraft = useEffectEvent((event: KeyboardEvent) => {
		if (!held || !person || !indexKey || status.disabled || status.readOnly || saving.current !== 0) return;
		const current = actions.getValue();
		if (stash) {
			if (valueLength(current) === 0) void restore(true);
			else setNotice("occupied");
			return;
		}
		if (!valueLength(current)) return;
		if (hasUpload(current)) {
			setNotice("upload");
			return;
		}
		const segments = stashSegmentsOf(current);
		if (!segments) {
			setNotice("unsupported");
			return;
		}
		const gen = generation.current;
		// A known baseline is the largest committed entry id from the live view or indexed history (0 for a confirmed
		// empty conversation); with neither available the baseline is unknown (null), which disables auto restore and
		// keeps the stash manual-only.
		const baseline =
			viewReady || snapshot.ready ? Math.max(viewLatest, snapshot.latestEntryId, own.at(-1)?.id ?? 0, 0) : null;
		const plain = held.plain;
		saving.current = gen;
		void (async () => {
			try {
				const result = await run((ctx) => plain.save({ baseline, segments }, ctx));
				if (!isCurrent(gen)) return;
				if (result.kind === "failed") {
					setNotice("failed");
					return;
				}
				if (result.value.kind === "occupied") {
					setNotice("occupied");
					return;
				}
				ownStashId.current = result.value.stash.stashId;
				// Clear the input only once the write is confirmed and nothing newer was typed meanwhile.
				if (sameSegments(actions.getValue(), current)) {
					const cleared = actions.insert([], { at: { start: 0, end: valueLength(actions.getValue()) }, event });
					setNotice(cleared ? undefined : "savedKept");
				} else {
					setNotice("savedKept");
				}
			} finally {
				if (saving.current === gen) saving.current = 0;
			}
		})();
	});

	const onKey = useEffectEvent((event: KeyboardEvent) => {
		if (
			!person ||
			status.disabled ||
			status.readOnly ||
			event.defaultPrevented ||
			event.isComposing ||
			event.keyCode === 229
		)
			return;
		const prompt = composerPromptOf(event.target, surface.field);
		if (!prompt) return;
		const kind = matchesChord(bindings.stash, event)
			? "stash"
			: matchesChord(bindings.line, event)
				? "line"
				: matchesChord(bindings.word, event)
					? "word"
					: matchesChord(bindings.yank, event)
						? "yank"
						: undefined;
		if (!kind) return;
		event.preventDefault();
		event.stopPropagation();
		if (kind === "stash") {
			if (!event.repeat) stashDraft(event);
			return;
		}
		const selection = promptSelection(prompt);
		if (!selection) return;
		const current = actions.getValue();
		if (kind === "yank") {
			if (event.repeat) return;
			// Replacing a selection must not destroy an uploading or failed attachment; keep the yank buffer.
			if (selectionContainsUpload(current, selection)) {
				setNotice("upload");
				return;
			}
			restoreDeletionOnce(killed, (content) => actions.insert(content, { at: selection, event }));
			return;
		}
		const text = offsetText(current);
		const range = kind === "line" ? lineRange(text, selection) : previousWordRange(text, selection);
		const removed = sliceValue(current, range.start, range.end);
		if (!removed.length) return;
		if (hasUpload(removed)) {
			setNotice("upload");
			return;
		}
		if (actions.insert([], { at: range, event })) killed.current = removed;
	});
	const surface = useComposerSurface(marker, indexKey ?? "", onKey);
	// Auto restore after the next of the person's own messages is committed; a failed send consumes nothing.
	// Only one automatic lifecycle request runs at a time (markReady or claim), and every completion triggers one
	// re-evaluation so the effect sees the latest stash revision and editor state.
	// biome-ignore lint/correctness/useExhaustiveDependencies: retryTick is an intentional re-evaluation trigger.
	useEffect(() => {
		if (!stash || !person || !indexKey || !held || status.disabled || status.readOnly) return;
		if (ownStashId.current !== stash.stashId || !visible) return;
		// An unknown baseline (neither the live view nor indexed history arrived at save time) never auto-restores.
		const baseline = stash.baseline;
		if (baseline === null) return;
		if (claiming.current !== 0 || marking.current !== 0) return;
		const sent = stash.ready || (snapshot.ready && own.some((m) => m.id > baseline));
		if (!sent) return;
		const attemptKey = `${stash.stashId}:${stash.revision}:${stash.ready}:${valueLength(value)}:${snapshot.latestEntryId}:${own.length}`;
		if (busyRetry.current.key !== attemptKey) resetBusyRetry(attemptKey);
		if (attempts.current.key !== attemptKey) attempts.current = { key: attemptKey, count: 0 };
		if (attempts.current.count >= 2) return;
		attempts.current.count += 1;
		if (valueLength(value) === 0) {
			void restore(false, attemptKey);
			return;
		}
		if (!stash.ready) {
			const gen = generation.current;
			const plain = held.plain;
			const { stashId, revision } = stash;
			marking.current = gen;
			let busy = false;
			let job: Promise<void> | undefined;
			job = (async () => {
				try {
					const result = await run((ctx) => plain.markReady({ stashId, revision }, ctx));
					if (!isCurrent(gen)) return;
					if (result.kind === "done" && result.value === "stale") {
						resetBusyRetry(attemptKey);
						setNotice("stale");
					} else if (result.kind === "done" && result.value === "busy") {
						// Another claim owns the stash: retry a bounded number of times with a delay.
						busy = true;
						setNotice("busy");
						scheduleBusyRetry(gen, attemptKey);
					} else if (result.kind === "done" && result.value === "ready") {
						resetBusyRetry(attemptKey);
					}
				} finally {
					if (marking.current === gen) marking.current = 0;
					if (markingPromise.current === job) markingPromise.current = null;
					if (!busy && isCurrent(gen)) setRetryTick((n) => n + 1);
				}
			})();
			markingPromise.current = job;
		}
	}, [
		stash,
		own,
		snapshot.ready,
		snapshot.latestEntryId,
		value,
		person,
		indexKey,
		status.disabled,
		status.readOnly,
		held,
		visible,
		retryTick,
	]);
	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => setNotice(undefined), 5000);
		return () => clearTimeout(timer);
	}, [notice]);
	const noticeKey =
		notice === "upload"
			? "uploadsPending"
			: notice === "occupied"
				? "stashOccupied"
				: notice === "busy"
					? "stashBusy"
					: notice === "unsupported"
						? "stashUnsupported"
						: notice === "failed"
							? "stashFailed"
							: notice === "stale"
								? "stashStale"
								: notice === "expired"
									? "stashExpired"
									: notice === "unconfirmed"
										? "stashUnconfirmed"
										: notice === "discarded"
											? "stashDiscarded"
											: notice === "savedKept"
												? "stashSavedKept"
												: "stashRestored";
	// Manual-only stashes (unknown baseline, or not saved by this composer instance) never auto-restore here, even
	// when ready, so their badge must not promise automatic restore.
	const manualOnly = Boolean(stash && (stash.baseline === null || ownStashId.current !== stash.stashId));
	return (
		<span ref={marker} hidden>
			{surface.field &&
				(stash || notice) &&
				createPortal(
					<div className={`${styles.scope} ${styles.stashBadge}`} data-prompt-stash="">
						<output>
							{notice
								? t(noticeKey)
								: manualOnly
									? t("stashManual")
									: stash?.ready
										? t("stashReady")
										: t("stashWaiting")}
						</output>
						{stash && (
							<>
								<button
									type="button"
									data-stash-restore=""
									onMouseDown={(event) => event.preventDefault()}
									onClick={() => void restore(true)}
								>
									{t("restoreStash")}
								</button>
								<button
									type="button"
									data-stash-discard=""
									onMouseDown={(event) => event.preventDefault()}
									disabled={status.disabled || status.readOnly}
									onClick={() => void discard()}
								>
									{t("discardStash")}
								</button>
							</>
						)}
					</div>,
					surface.field,
				)}
		</span>
	);
}
