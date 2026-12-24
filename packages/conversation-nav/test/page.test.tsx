import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComposerActions, ComposerValue } from "@earendil-works/elanor-react";
import { Composer } from "@earendil-works/elanor-react";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as ctx,
	deny,
	invalid,
	type JsonValue,
	type Self,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandIn,
	type StandInValue,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { componentOf, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PreferenceSections } from "@earendil-works/pi-roam/v1/web/preferences";
import { ComposerParts, TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import { configure, waitFor } from "@testing-library/dom";
import { type ReactNode, useEffect } from "react";
import {
	type BookmarkResult,
	ConversationLibrary,
	PromptStash,
	type SearchTerm,
	type StashMeta,
	type StashSegments,
} from "../contract.ts";
import { offsetText } from "../editing-model.ts";
import { EditingShortcuts } from "../editing-shortcuts.tsx";
import { historyIndex, historyKey } from "../history-index.ts";
import type { Message } from "../model.ts";
import { DEFAULT_BINDINGS } from "../preferences.ts";
import { PromptHistory } from "../prompt-history.tsx";
import { rememberSearch, validQuery } from "../search-history.ts";
import { NavigationPreferences } from "../settings.tsx";
import webFacet from "../web.tsx";

configure({ asyncUtilTimeout: 10_000 });

const ANNA = ids.person("anna");
const BOB = ids.person("bob");
const SESSION = ids.session("session-1");
const CONV = "1";
const CONV2 = "2";

type LibraryCtl = {
	bookmarks: StandInValue<number[]>;
	history: StandInValue<SearchTerm[]>;
	onSetBookmark?: (args: { entry: number; saved: boolean }) => Promise<"ok" | "limit" | "fail">;
	onRemember?: (args: { query: string }) => Promise<"ok" | "fail">;
	onClear?: () => Promise<"ok" | "fail">;
};

function libraryStandIn(ctl: LibraryCtl): StandIn {
	return {
		serve(host, calls) {
			host.serve(
				ConversationLibrary,
				(params, _principal, _admitted, self) => ({
					bookmarks: ctl.bookmarks.watch(self),
					searchHistory: ctl.history.watch(self),
					setBookmark: async (args: { entry: number; saved: boolean }): Promise<BookmarkResult> => {
						calls.record({ contract: ConversationLibrary.name, params, method: "setBookmark", args });
						const outcome = (await ctl.onSetBookmark?.(args)) ?? "ok";
						if (outcome === "fail") throw invalid("args", "bookmark write failed by test");
						if (outcome === "limit") return "limit";
						ctl.bookmarks.set(
							args.saved
								? [...new Set([...ctl.bookmarks.value, args.entry])].sort((a, b) => a - b)
								: ctl.bookmarks.value.filter((id) => id !== args.entry),
						);
						return "ok";
					},
					rememberSearch: async (args: { query: string }) => {
						calls.record({ contract: ConversationLibrary.name, params, method: "rememberSearch", args });
						const outcome = (await ctl.onRemember?.(args)) ?? "ok";
						if (outcome === "fail") throw invalid("args", "rememberSearch failed by test");
						const cleaned = validQuery(args.query);
						if (cleaned === undefined) throw invalid("args", "invalid query by test");
						ctl.history.set([...rememberSearch(ctl.history.value, cleaned, true)]);
						return null;
					},
					clearSearchHistory: async () => {
						calls.record({
							contract: ConversationLibrary.name,
							params,
							method: "clearSearchHistory",
							args: undefined,
						});
						const outcome = (await ctl.onClear?.()) ?? "ok";
						if (outcome === "fail") throw invalid("args", "clearSearchHistory failed by test");
						ctl.history.set([]);
						return null;
					},
				}),
				{
					admit: (_params: unknown, principal: { kind: string; person?: typeof ANNA }) =>
						constant(
							principal.kind === "person" && principal.person
								? allow({ person: principal.person })
								: deny("not a person"),
						),
				},
			);
		},
	};
}

type StashCtl = {
	meta: StandInValue<StashMeta | null>;
	body: StashSegments;
	busy?: boolean;
	leaseUntil?: () => number;
	leaseMs?: () => number;
	onSave?: (args: {
		baseline: number | null;
		segments: StashSegments;
	}) => Promise<"saved" | "occupied" | "fail"> | "saved" | "occupied" | "fail";
	onMarkReady?: (args: { stashId: string; revision: number }) => Promise<void> | void;
	onClaim?: (args: {
		stashId: string;
		revision: number;
	}) => Promise<{ kind: "stale" } | undefined> | { kind: "stale" } | undefined;
	onFinish?: (
		args: { stashId: string; claimId: string },
		attempt: number,
	) => "restored" | "stale" | "fail" | Promise<"restored" | "stale" | "fail">;
	onDiscard?: () => "discarded" | "stale" | "busy" | "fail";
	claimCalls: number;
	markReadyCalls: number;
	releaseCalls: number;
	finishCalls: number;
	discardCalls: number;
	lastRelease?: { stashId: string; claimId: string };
	lastClaimArgs?: { stashId: string; revision: number; leaseMs?: number };
	lastDiscardArgs?: { stashId: string; revision: number };
};

function stashCtl(partial?: Partial<StashCtl>): StashCtl {
	return {
		meta: partial?.meta ?? standInValue<StashMeta | null>(null),
		body: partial?.body ?? ["stashed draft"],
		busy: partial?.busy,
		leaseUntil: partial?.leaseUntil,
		leaseMs: partial?.leaseMs,
		onSave: partial?.onSave,
		onMarkReady: partial?.onMarkReady,
		onClaim: partial?.onClaim,
		onFinish: partial?.onFinish,
		onDiscard: partial?.onDiscard,
		claimCalls: 0,
		markReadyCalls: 0,
		releaseCalls: 0,
		finishCalls: 0,
		discardCalls: 0,
		lastRelease: undefined,
		lastClaimArgs: undefined,
		lastDiscardArgs: undefined,
	};
}

function stashStandIn(ctl: StashCtl): StandIn {
	let claimSeq = 0;
	let active: { stashId: string; claimId: string } | undefined;
	return {
		serve(host, calls) {
			host.serve(
				PromptStash,
				(params, _principal, _admitted, self) => ({
					current: ctl.meta.watch(self),
					save: async (args: { baseline: number | null; segments: StashSegments }) => {
						calls.record({ contract: PromptStash.name, params, method: "save", args });
						const outcome = (await ctl.onSave?.(args)) ?? "saved";
						if (outcome === "fail") throw invalid("args", "save failed by test");
						const existing = ctl.meta.value;
						if (existing !== null) return { kind: "occupied" as const, current: existing };
						if (outcome === "occupied")
							return {
								kind: "occupied" as const,
								current: { stashId: "other", revision: 1, baseline: 0, createdAt: 0, ready: false },
							};
						ctl.body = args.segments;
						const meta: StashMeta = {
							stashId: `stash-${++claimSeq}`,
							revision: 1,
							baseline: args.baseline,
							createdAt: Date.now(),
							ready: false,
						};
						ctl.meta.set(meta);
						return { kind: "saved" as const, stash: meta };
					},
					markReady: async (args: { stashId: string; revision: number }) => {
						calls.record({ contract: PromptStash.name, params, method: "markReady", args });
						ctl.markReadyCalls += 1;
						await ctl.onMarkReady?.(args);
						const meta = ctl.meta.value;
						if (!meta || meta.stashId !== args.stashId || meta.revision !== args.revision)
							return "stale" as const;
						if (active && active.stashId === meta.stashId) return "busy" as const;
						if (meta.ready) return "ready" as const;
						ctl.meta.set({ ...meta, ready: true, revision: meta.revision + 1 });
						return "ready" as const;
					},
					claim: async (args: { stashId: string; revision: number; leaseMs?: number }) => {
						calls.record({ contract: PromptStash.name, params, method: "claim", args });
						ctl.claimCalls += 1;
						ctl.lastClaimArgs = args;
						const custom = await ctl.onClaim?.(args);
						if (custom?.kind === "stale") return { kind: "stale" as const };
						const meta = ctl.meta.value;
						if (!meta) return { kind: "empty" as const };
						if (meta.stashId !== args.stashId || meta.revision !== args.revision)
							return { kind: "stale" as const };
						if (ctl.busy || active) return { kind: "busy" as const, current: meta };
						const claimId = `claim-${++claimSeq}`;
						active = { stashId: meta.stashId, claimId };
						const granted = ctl.leaseMs?.() ?? args.leaseMs ?? 10_000;
						const leaseUntil = ctl.leaseUntil?.() ?? Date.now() + granted;
						return {
							kind: "claimed" as const,
							claimId,
							leaseUntil,
							leaseMs: granted,
							stash: { ...meta, segments: ctl.body },
						};
					},
					releaseClaim: async (args: { stashId: string; claimId: string }) => {
						calls.record({ contract: PromptStash.name, params, method: "releaseClaim", args });
						ctl.releaseCalls += 1;
						ctl.lastRelease = args;
						if (active && active.stashId === args.stashId && active.claimId === args.claimId) active = undefined;
						return null;
					},
					finishRestore: async (args: { stashId: string; claimId: string }) => {
						calls.record({ contract: PromptStash.name, params, method: "finishRestore", args });
						ctl.finishCalls += 1;
						const outcome = (await ctl.onFinish?.(args, ctl.finishCalls)) ?? "restored";
						if (outcome === "fail") throw invalid("args", "finishRestore failed by test");
						if (outcome === "stale") return "stale" as const;
						if (!active || active.stashId !== args.stashId || active.claimId !== args.claimId)
							return "stale" as const;
						active = undefined;
						ctl.meta.set(null);
						return "restored" as const;
					},
					discard: async (args: { stashId: string; revision: number }) => {
						calls.record({ contract: PromptStash.name, params, method: "discard", args });
						ctl.discardCalls += 1;
						ctl.lastDiscardArgs = args;
						const outcome = ctl.onDiscard?.();
						if (outcome === "fail") throw invalid("args", "discard failed by test");
						if (outcome === "stale") return "stale" as const;
						if (outcome === "busy") return "busy" as const;
						const meta = ctl.meta.value;
						if (!meta || meta.stashId !== args.stashId || meta.revision !== args.revision)
							return "stale" as const;
						if (active) return "busy" as const;
						ctl.meta.set(null);
						return "discarded" as const;
					},
				}),
				{ admit: () => constant(allow({ person: ANNA })) },
			);
		},
	};
}

function chatEntry(id: number, person: string, name: string, text: string, sentAt: number) {
	return {
		id,
		kind: ChatEntry.kind,
		data: { author: { kind: "person", person, name }, said: text, mentions: [], sentAt },
	};
}

function assistantEntry(id: number, text: string, ts: number) {
	return {
		id,
		kind: "pi.assistant",
		model: [{ role: "assistant", content: [{ type: "text", text }], timestamp: ts }],
	};
}

const MAIN_ENTRIES = [
	chatEntry(1, ANNA, "Anna", "alpha navigation prompt", 1_700_000_000_000),
	assistantEntry(2, "alpha answer text", 1_700_000_001_000),
	chatEntry(3, BOB, "Bob", "bob asks about navigation", 1_700_000_002_000),
	chatEntry(5, ANNA, "Anna", "beta search terms", 1_700_000_003_000),
	chatEntry(6, ANNA, "Anna", "ＡＢＣ 全角匹配", 1_700_000_004_000),
];

const SUB_ENTRIES = [chatEntry(1, BOB, "Bob", "subagent-only prompt", 1_700_000_004_000)];

function agentStandIn(opts?: {
	failEntries?: boolean;
	entriesByConv?: Record<string, unknown[]>;
	nullView?: string[];
	paged?: boolean;
}): StandIn {
	const views = new Map<string, StandInValue<JsonValue>>();
	const returned = standInValue<JsonValue[]>([]);
	const entriesFor = (conv: string) => opts?.entriesByConv?.[conv] ?? (conv === CONV2 ? SUB_ENTRIES : MAIN_ENTRIES);
	const viewOf = (conv: string) => {
		let v = views.get(conv);
		if (!v) {
			const list = entriesFor(conv);
			// A paged conversation's live view only carries the most recent 20 entries; older ones exist solely in
			// read.entries pages.
			const viewEntries = opts?.paged
				? [...list].sort((a, b) => (a as { id: number }).id - (b as { id: number }).id).slice(-20)
				: list;
			v = standInValue((opts?.nullView?.includes(conv) ? null : { entries: viewEntries }) as unknown as JsonValue);
			views.set(conv, v);
		}
		return v;
	};
	return {
		session: SESSION,
		serve(host, calls) {
			host.serve(
				AgentConversation,
				((params: { session: string; conversation: string }, _p: unknown, _a: unknown, self: Self) => {
					const view = viewOf(params.conversation);
					return {
						view: () => view.watch(self),
						returned: () => returned.watch(self),
						entries: async (query: { limit?: number; maxEntry?: number }) => {
							calls.record({ contract: AgentConversation.name, params, method: "entries", args: query });
							if (opts?.failEntries) throw invalid("args", "entries failed by test");
							const list = entriesFor(params.conversation);
							if (!opts?.paged) return { items: list, more: false };
							const max = query.maxEntry ?? Number.POSITIVE_INFINITY;
							const sorted = [...list]
								.filter((entry) => (entry as { id: number }).id <= max)
								.sort((a, b) => (b as { id: number }).id - (a as { id: number }).id);
							const limit = query.limit ?? 100;
							return { items: sorted.slice(0, limit), more: sorted.length > limit };
						},
						image: async () => new Uint8Array(),
						submit: async () => null,
						withdraw: async () => "gone",
						take: async () => false,
						abort: async () => null,
						compact: async () => null,
						cancelCompaction: async () => null,
					};
				}) as never,
				{ admit: () => constant(allow({ granted: ["read"] })) as never },
			);
		},
	};
}

function FakeEntryLink(props: { children: (href: string) => ReactNode; entry: number; conversation: string }) {
	return <>{props.children(`#entry=${props.entry}`)}</>;
}

function SurfaceFixture({ panes }: { panes: { conversation: string; session?: string }[] }) {
	return (
		<>
			{panes.map((pane) => (
				<div key={`${pane.session ?? SESSION}/${pane.conversation}`} data-coding-session={pane.session ?? SESSION}>
					<section data-transcript={pane.conversation} data-surface={pane.conversation}>
						<div data-transcript-scroller="">
							{/* biome-ignore lint/a11y/noNoninteractiveTabindex: fixture row focused in tests. */}
							<div data-scroll-anchor="entry:1" data-reveal-entry="1" tabIndex={0}>
								<span>row one</span>
							</div>
							<div data-scroll-anchor="entry:3">row three</div>
							<div data-scroll-anchor="entry:5">row five</div>
						</div>
					</section>
				</div>
			))}
		</>
	);
}

function PaneFixture() {
	return (
		<div data-coding-session={SESSION}>
			<section data-transcript={CONV} data-surface="main">
				<div data-transcript-scroller="">
					{/* biome-ignore lint/a11y/noNoninteractiveTabindex: fixture row focused in tests. */}
					<div data-scroll-anchor="entry:1" tabIndex={0}>
						main row
					</div>
				</div>
			</section>
			<div data-subagents-pane={CONV2}>
				<section data-transcript={CONV2} data-surface="sub">
					<div data-transcript-scroller="">
						{/* biome-ignore lint/a11y/noNoninteractiveTabindex: fixture row focused in tests. */}
						<div data-scroll-anchor="entry:1" tabIndex={0}>
							sub row
						</div>
					</div>
				</section>
			</div>
			<input data-testid="other-input" aria-label="Other input" />
		</div>
	);
}

type ProbeShape = { parts: string[]; sections: string[] };
function RegistryProbe({ onShape }: { onShape: (shape: ProbeShape) => void }) {
	const parts = useRegistry(ComposerParts);
	const sections = useRegistry(PreferenceSections);
	useEffect(() => {
		onShape({
			parts: [...(parts?.values() ?? [])].map((entry) => `${entry.value.slot}:${entry.value.part}`).sort(),
			sections: (sections ?? []).map((section) => section.name),
		});
	}, [parts, sections, onShape]);
	return null;
}

async function openStandIns(extra?: {
	library?: Partial<LibraryCtl>;
	stash?: StashCtl;
	agent?: Parameters<typeof agentStandIn>[0];
}): Promise<{ page: PageStandIns; lib: LibraryCtl; st: StashCtl }> {
	const lib: LibraryCtl = {
		bookmarks: extra?.library?.bookmarks ?? standInValue([]),
		history: extra?.library?.history ?? standInValue([]),
		onSetBookmark: extra?.library?.onSetBookmark,
		onRemember: extra?.library?.onRemember,
		onClear: extra?.library?.onClear,
	};
	const st = extra?.stash ?? stashCtl();
	let shape: ProbeShape | undefined;
	const page = await pageStandIns(
		{
			as: { person: ANNA, name: "Anna" },
			sizes: [{ selector: "[data-transcript-scroller]", width: 900, height: 600 }],
			serve: [agentStandIn(extra?.agent), libraryStandIn(lib), stashStandIn(st)],
			components: [componentOf(TranscriptEntryLink, FakeEntryLink as never, { replaces: true })],
			builtIns: ["preferences", "transcript", "mentions"],
			facets: [{ name: "ruter.conversation-nav", facet: webFacet }],
		},
		ctx,
	);
	page.render(
		<RegistryProbe
			onShape={(s) => {
				shape = s;
			}}
		/>,
	);
	await waitFor(() => assert.ok(shape !== undefined));
	registryShapes.set(page, shape!);
	return { page, lib, st };
}
const registryShapes = new WeakMap<PageStandIns, ProbeShape>();

async function replaceNumberInput(user: PageStandIns["user"], input: HTMLInputElement, value: string) {
	await user.click(input);
	await user.keyboard("{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}");
	await user.type(input, value);
}

function PromptHarness({
	children,
	actionsRef,
}: {
	children: ReactNode;
	actionsRef: { current: ComposerActions | null };
}) {
	const valueToText = (v: ComposerValue) => v.map((part) => (typeof part === "string" ? part : part.label)).join("");
	return (
		<Composer.Root toText={valueToText} historyKey="test" actionsRef={actionsRef}>
			<Composer.Panel data-composer="">
				<Composer.InputGroup data-composer-field="">
					<Composer.Prompt data-message="" aria-label="Message" />
				</Composer.InputGroup>
				<Composer.Footer>{children}</Composer.Footer>
			</Composer.Panel>
		</Composer.Root>
	);
}

const WHERE = { workspace: ids.workspace("session-1"), session: SESSION, conversation: CONV as never };
const BUTTON_PROPS = { where: WHERE, insert: () => {}, focus: () => {} };

function publishHistory(
	conversation: string,
	messages: readonly Message[],
	latestEntryId: number,
	ready = true,
): { release: () => void; publish: (messages: readonly Message[], latestEntryId: number, ready?: boolean) => void } {
	const key = historyKey(ANNA, SESSION, conversation)!;
	const index = historyIndex(key);
	const token = Symbol("test-publisher");
	const releaseHold = index.retain();
	index.addPublisher(token);
	index.publish({ messages, latestEntryId, ready }, token);
	return {
		release: () => {
			index.removePublisher(token);
			releaseHold();
		},
		publish: (nextMessages, nextLatest, nextReady = true) => {
			index.publish({ messages: nextMessages, latestEntryId: nextLatest, ready: nextReady }, token);
		},
	};
}

test(
	"web facet: official extension points, per-surface scroller and pane keys, load/read errors, no removed UI and no browser storage",
	{ timeout: 120_000 },
	async () => {
		const stopLinkNav = (e: Event) => {
			if ((e.target as Element | null)?.closest?.("a")) e.preventDefault();
		};
		document.addEventListener("click", stopLinkNav, true);
		const layoutRects = () => {
			for (const el of document.querySelectorAll<HTMLElement>("[data-transcript-scroller]")) {
				el.getBoundingClientRect = () => new DOMRect(0, 0, 900, 600);
			}
			for (const el of document.querySelectorAll<HTMLElement>("[data-scroll-anchor]")) {
				el.getBoundingClientRect = () => new DOMRect(20, 120, 860, 60);
			}
		};
		let storageWrites = 0;
		const setItem = Storage.prototype.setItem;
		Storage.prototype.setItem = function (...args) {
			storageWrites++;
			return setItem.apply(this, args as [string, string]);
		};
		try {
			const lib = {
				bookmarks: standInValue([5]),
				history: standInValue<SearchTerm[]>([{ query: "saved term", at: 1 }]),
			};
			const { page } = await openStandIns({ library: lib });
			try {
				const shape = registryShapes.get(page)!;
				assert.ok(shape.parts.includes("footer:ruter.conversation-nav.prompt-history"));
				assert.ok(shape.parts.includes("footer:ruter.conversation-nav.editing-shortcuts"));
				assert.ok(shape.sections.includes("conversation-nav"));
				assert.equal(document.querySelector("[data-conversation-nav-settings-entry]"), null);

				page.render(<SurfaceFixture panes={[{ conversation: CONV }, { conversation: CONV2 }]} />);
				await waitFor(() => {
					assert.equal(document.querySelectorAll("[data-conversation-navigator]").length, 2);
				});
				layoutRects();
				const mainNav = document.querySelector(
					`[data-conversation-navigator][data-conversation="${CONV}"]`,
				) as HTMLElement;
				const subNav = document.querySelector(
					`[data-conversation-navigator][data-conversation="${CONV2}"]`,
				) as HTMLElement;
				assert.ok(mainNav && subNav);
				await waitFor(() =>
					assert.ok(mainNav.textContent?.includes("4 turns"), `main nav: ${mainNav.textContent}`),
				);
				await waitFor(() => assert.ok(subNav.textContent?.includes("1 turns"), `sub nav: ${subNav.textContent}`));

				// No reload button, no FAQ/help control, no background tabs; navigator gear settings exists.
				assert.equal(document.querySelector("[data-conversation-navigator] [class*='pageReload']"), null);
				assert.equal(mainNav.querySelector("[aria-label='Plugin help']"), null);
				assert.equal(mainNav.querySelector("[aria-label='插件帮助']"), null);
				assert.ok(mainNav.querySelector("button[aria-label='Navigation settings']"));

				// Tick click flashes the exact row in its own transcript only, on the original node.
				const tick = mainNav.querySelector("a[data-tick-entry='1']") as HTMLAnchorElement;
				assert.ok(tick);
				layoutRects();
				await page.user.click(tick);
				await waitFor(
					() => {
						const mainRow = document.querySelector("[data-surface='1'] [data-scroll-anchor='entry:1']");
						assert.ok(mainRow?.hasAttribute("data-conversation-nav-destination"));
					},
					{ timeout: 15_000 },
				);
				const flashed = document.querySelector("[data-surface='1'] [data-scroll-anchor='entry:1']") as HTMLElement;
				assert.ok(flashed.hasAttribute("data-conversation-nav-flash"));
				assert.equal(flashed.getAttribute("tabindex"), "-1");
				const subRow = document.querySelector("[data-surface='2'] [data-scroll-anchor='entry:1']");
				assert.ok(
					!subRow?.hasAttribute("data-conversation-nav-destination"),
					"subagent row not flashed by main nav",
				);

				// Unmount during the flash cleans the temporary attributes and restores the original tabindex on the same node.
				page.render(<div />);
				await waitFor(() => assert.equal(document.querySelectorAll("[data-conversation-navigator]").length, 0));
				assert.equal(document.querySelector(".revealHost"), null);
				await waitFor(() => {
					assert.equal(flashed.hasAttribute("data-conversation-nav-destination"), false);
					assert.equal(flashed.hasAttribute("data-conversation-nav-flash"), false);
					assert.equal(flashed.getAttribute("tabindex"), "0", "original tabindex restored");
				});

				// Native reveal mark disappearing resets the last reveal: revealing the same entry again flashes again.
				page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
				await waitFor(() => assert.ok(document.querySelector("[data-conversation-navigator]")));
				layoutRects();
				const rowAgain = document.querySelector("[data-surface='1'] [data-scroll-anchor='entry:1']") as HTMLElement;
				rowAgain.removeAttribute("data-reveal-entry");
				await new Promise((resolve) => setTimeout(resolve, 50));
				rowAgain.setAttribute("data-reveal-entry", "1");
				await waitFor(() => assert.ok(rowAgain.hasAttribute("data-conversation-nav-destination")), {
					timeout: 15_000,
				});
				// The two-second flash timeout clears the mark and restores the original tabindex.
				await waitFor(
					() => {
						assert.equal(rowAgain.hasAttribute("data-conversation-nav-flash"), false);
						assert.equal(rowAgain.hasAttribute("data-conversation-nav-destination"), false);
						assert.equal(rowAgain.getAttribute("tabindex"), "0");
					},
					{ timeout: 15_000 },
				);

				// R9: after an explicit jump completes, a native reveal of the same entry is not blocked by the old
				// force request.
				const tickAgain = document.querySelector(
					"[data-conversation-navigator] a[data-tick-entry='1']",
				) as HTMLAnchorElement;
				await page.user.click(tickAgain);
				await waitFor(() => assert.ok(rowAgain.hasAttribute("data-conversation-nav-destination")), {
					timeout: 15_000,
				});
				await waitFor(
					() => {
						assert.equal(rowAgain.hasAttribute("data-conversation-nav-destination"), false);
						assert.equal(rowAgain.getAttribute("tabindex"), "0");
					},
					{ timeout: 15_000 },
				);
				rowAgain.removeAttribute("data-reveal-entry");
				await new Promise((resolve) => setTimeout(resolve, 50));
				rowAgain.setAttribute("data-reveal-entry", "1");
				await waitFor(() => assert.ok(rowAgain.hasAttribute("data-conversation-nav-destination")), {
					timeout: 15_000,
				});

				page.render(<div />);
				await waitFor(() => assert.equal(document.querySelectorAll("[data-conversation-navigator]").length, 0));
				assert.equal(window.localStorage.length, 0, "localStorage untouched");
				assert.equal(storageWrites, 0, "no localStorage.setItem calls");
				assert.deepEqual(page.errors, []);
			} finally {
				await page.close(ctx);
			}
		} finally {
			Storage.prototype.setItem = setItem;
			document.removeEventListener("click", stopLinkNav, true);
		}

		// Entries read failure surfaces read-failed with Retry in search dialog.
		const failing = await openStandIns({ agent: { failEntries: true } });
		try {
			failing.page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await failing.page.screen
				.findByRole("button", { name: /^Search this conversation/ })
				.then((btn) => failing.page.user.click(btn));
			await waitFor(() => assert.ok(failing.page.screen.queryByText("Could not load earlier messages")));
			assert.ok(failing.page.screen.getByRole("button", { name: "Retry" }));
			assert.deepEqual(failing.page.errors, []);
		} finally {
			await failing.page.close(ctx);
		}

		// Library hold failure surfaces a library error output in the navigator dialog.
		const failingLib = await openStandIns();
		failingLib.page.behavior.failHolds(ConversationLibrary, "library unavailable");
		try {
			failingLib.page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await failingLib.page.screen
				.findByRole("button", { name: /^Search this conversation/ })
				.then((btn) => failingLib.page.user.click(btn));
			await waitFor(() => assert.ok(document.querySelector("[data-library-error]")));
			assert.deepEqual(failingLib.page.errors, []);
		} finally {
			await failingLib.page.close(ctx);
		}
	},
);

test(
	"search and bookmarks: optimistic toggle with rollback, limit result, bookmark mode reverse/filter, NFKC highlight, search history clear and error separation",
	{ timeout: 120_000 },
	async () => {
		let releaseSet!: () => void;
		let mode: "hold" | "fail" | "limit" | "ok" = "hold";
		const lib = {
			bookmarks: standInValue([1, 5]),
			history: standInValue<SearchTerm[]>([
				{ query: "alpha", at: 2 },
				{ query: "navigation", at: 1 },
			]),
			onSetBookmark: async (args: { entry: number; saved: boolean }): Promise<"ok" | "limit" | "fail"> => {
				if (mode === "hold" && args.entry === 5 && !args.saved) {
					mode = "fail"; // only hold the first call
					await new Promise<void>((resolve) => {
						releaseSet = resolve;
					});
					return "fail";
				}
				if (mode === "limit") return "limit";
				return "ok";
			},
		};
		const { page } = await openStandIns({ library: lib });
		try {
			page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await waitFor(() => assert.ok(document.querySelector("[data-conversation-navigator]")));
			const nav = document.querySelector("[data-conversation-navigator]") as HTMLElement;
			await page.user.click(nav.querySelector("button[aria-haspopup='dialog']") as HTMLElement);
			await page.screen.findByPlaceholderText("Search this conversation");

			const input = page.screen.getByRole("combobox", { name: "Search this conversation" });
			await page.user.type(input, "beta");
			await page.screen.findByText("1 matches");
			const targetSave = document.querySelector("[data-bookmark-entry='5']") as HTMLButtonElement;
			assert.ok(targetSave, "bookmark button for entry 5");
			await page.user.click(targetSave);
			// 5 was already bookmarked -> optimistic removal: data-saved removed immediately before server answers.
			assert.equal(targetSave.getAttribute("data-saved"), null, "optimistic removal before server answers");
			releaseSet();
			await waitFor(() => {
				const btn = document.querySelector("[data-bookmark-entry='5']") as HTMLElement;
				assert.ok(btn?.hasAttribute("data-saved"), "bookmark restored after failed write");
			});
			await waitFor(() => assert.ok(page.screen.queryByText(/could not be saved to your Pi/i)));

			// M6: a refused 501st bookmark rolls back the optimistic state and explains the limit.
			mode = "limit";
			await page.user.click(page.screen.getByRole("button", { name: "Clear search text" }));
			await page.user.type(input, "abc");
			await page.screen.findByText("1 matches");
			// N4: full-width ＡＢＣ is highlighted by the original text, not the normalized query.
			const mark = document.querySelector("[role='option'] mark");
			assert.equal(mark?.textContent, "ＡＢＣ");
			const addBtn = document.querySelector("[data-bookmark-entry='6']") as HTMLButtonElement;
			await page.user.click(addBtn);
			await waitFor(() => {
				const btn = document.querySelector("[data-bookmark-entry='6']") as HTMLElement;
				assert.ok(btn && !btn.hasAttribute("data-saved"), "limit rollback");
			});
			await waitFor(() => assert.ok(page.screen.queryByText(/Bookmark limit reached/i)));
			mode = "ok";

			// Bookmarks mode lists saved messages newest first and filters by keyword.
			await page.user.click(page.screen.getByRole("button", { name: "Clear search text" }));
			await page.user.click(page.screen.getByRole("button", { name: /Bookmarks/ }));
			const results = () =>
				[...document.querySelectorAll("[role='listbox'] [role='option']")].map((el) => el.textContent ?? "");
			await waitFor(() => assert.equal(results().length, 2));
			assert.ok(results()[0]!.includes("beta search terms"), `newest bookmark first: ${results()[0]}`);
			await page.user.type(input, "alpha");
			await waitFor(() => assert.equal(results().length, 1));
			await page.user.click(page.screen.getByRole("button", { name: "Back to search" }));

			// Search history page lists terms and Clear search history empties them on server (synced).
			await page.user.click(page.screen.getByRole("button", { name: "Search history" }));
			await page.screen.findByText("alpha");
			assert.equal(lib.history.value.length, 2);
			await page.user.click(page.screen.getByRole("button", { name: "Clear search history" }));
			await waitFor(() => assert.equal(lib.history.value.length, 0));
			await page.screen.findByText("No successful searches yet");
			const clearCalls = page.log.calls.filter(
				(c) => c.contract === ConversationLibrary.name && c.method === "clearSearchHistory",
			);
			assert.equal(clearCalls.length, 1);
			assert.equal(window.localStorage.length, 0);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"search history errors are independent of bookmark errors and clearing failure is reported separately",
	{ timeout: 120_000 },
	async () => {
		const { page } = await openStandIns({
			library: {
				history: standInValue<SearchTerm[]>([{ query: "alpha", at: 1 }]),
				onClear: async () => "fail",
				onRemember: async () => "fail",
			},
		});
		try {
			page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await waitFor(() => assert.ok(document.querySelector("[data-conversation-navigator]")));
			await page.user.click(document.querySelector("[data-nav-search]") as HTMLElement);
			const input = await page.screen.findByPlaceholderText("Search this conversation");
			await page.user.type(input, "beta");
			await page.screen.findByText("1 matches");
			// Clicking a result tries to remember the query; its failure shows in the search-history error, not the bookmark one.
			await page.user.click(document.querySelector("[role='option'] a") as HTMLElement);
			await page.user.click(document.querySelector("[data-nav-search]") as HTMLElement);
			await page.user.click(await page.screen.findByRole("button", { name: "Search history" }));
			await page.screen.findByText("alpha");
			await page.user.click(page.screen.getByRole("button", { name: "Clear search history" }));
			await waitFor(() => assert.ok(document.querySelector("[data-search-history-error]")));
			assert.match(
				document.querySelector("[data-search-history-error]")!.textContent ?? "",
				/clear search history/i,
			);
			assert.equal(document.querySelector("[data-bookmark-error]"), null, "bookmark error not reused");
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"bookmarks: rapid toggles on one entry run in intent order and the final state matches the last intent",
	{ timeout: 120_000 },
	async () => {
		let releaseFirst!: () => void;
		const firstHold = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		let calls = 0;
		const { page, lib } = await openStandIns({
			library: {
				bookmarks: standInValue([]),
				onSetBookmark: async () => {
					calls += 1;
					if (calls === 1) await firstHold;
					return "ok";
				},
			},
		});
		try {
			page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await waitFor(() => assert.ok(document.querySelector("[data-conversation-navigator]")));
			await page.user.click(document.querySelector("[data-nav-search]") as HTMLElement);
			const input = await page.screen.findByPlaceholderText("Search this conversation");
			await page.user.type(input, "beta");
			await page.screen.findByText("1 matches");
			const button = () => document.querySelector("[data-bookmark-entry='5']") as HTMLButtonElement;
			await page.user.click(button());
			assert.ok(button().hasAttribute("data-saved"), "first intent shows optimistically");
			await page.user.click(button());
			await waitFor(() =>
				assert.equal(button().getAttribute("data-saved"), null, "second intent overrides optimistically"),
			);
			releaseFirst();
			const writes = () => page.log.calls.filter((c) => c.method === "setBookmark");
			await waitFor(() => assert.equal(writes().length, 2));
			await waitFor(() => assert.deepEqual(lib.bookmarks.value, []));
			assert.equal(button().getAttribute("data-saved"), null);
			assert.deepEqual(
				writes().map((c) => c.args),
				[
					{ entry: 5, saved: true },
					{ entry: 5, saved: false },
				],
			);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"search results show the first 80 and load more in batches instead of truncating",
	{ timeout: 120_000 },
	async () => {
		const entries = Array.from({ length: 85 }, (_, i) =>
			chatEntry(i + 1, ANNA, "Anna", `needle message number ${i + 1}`, 1_700_000_000_000 + i),
		);
		const { page } = await openStandIns({ agent: { entriesByConv: { [CONV]: entries } } });
		try {
			page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await waitFor(() => assert.ok(document.querySelector("[data-conversation-navigator]")));
			await page.user.click(document.querySelector("[data-nav-search]") as HTMLElement);
			const input = await page.screen.findByPlaceholderText("Search this conversation");
			await page.user.type(input, "needle");
			await page.screen.findByText("85 matches");
			const options = () => document.querySelectorAll("[role='listbox'] [role='option']");
			assert.equal(options().length, 80);
			const more = document.querySelector("[data-load-more]") as HTMLButtonElement;
			assert.ok(more);
			assert.match(more.textContent ?? "", /5/);
			await page.user.click(more);
			await waitFor(() => assert.equal(options().length, 85));
			assert.equal(document.querySelector("[data-load-more]"), null);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"composer surface stays stable after mount: no extra renders, no repeated listeners or observers",
	{ timeout: 120_000 },
	async () => {
		const { page } = await openStandIns();
		const actionsRef = { current: null as ComposerActions | null };
		let keydownAdds = 0;
		let observerCreates = 0;
		const proto = (() => {
			let p: object | null = Object.getPrototypeOf(document.createElement("div"));
			while (p && !Object.hasOwn(p, "addEventListener")) p = Object.getPrototypeOf(p);
			return p as EventTarget;
		})();
		const originalAdd = proto.addEventListener;
		proto.addEventListener = function (
			this: EventTarget,
			type: string,
			listener: EventListenerOrEventListenerObject | null,
			options?: boolean | AddEventListenerOptions,
		) {
			if (
				type === "keydown" &&
				this instanceof Object &&
				typeof (this as Element).hasAttribute === "function" &&
				(this as Element).hasAttribute("data-composer")
			)
				keydownAdds += 1;
			return originalAdd.call(this, type, listener, options);
		};
		const observerDescriptor = Object.getOwnPropertyDescriptor(globalThis, "MutationObserver")!;
		const OriginalObserver = globalThis.MutationObserver;
		const CountingObserver = class extends OriginalObserver {
			constructor(callback: MutationCallback) {
				super(callback);
				observerCreates += 1;
			}
		};
		Object.defineProperty(globalThis, "MutationObserver", {
			configurable: true,
			writable: true,
			value: CountingObserver,
		});
		try {
			page.render(
				<PromptHarness actionsRef={actionsRef}>
					<PromptHistory {...BUTTON_PROPS} />
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			await page.screen.findByRole("textbox", { name: "Message" });
			await waitFor(() => assert.equal(keydownAdds, 2));
			const observerAfterMount = observerCreates;
			// Reset the render counters, wait, and assert nothing re-rendered or re-subscribed in the meantime.
			page.rendered("PromptHistory");
			page.rendered("EditingShortcuts");
			await new Promise((resolve) => setTimeout(resolve, 300));
			assert.equal(page.rendered("PromptHistory").length, 0, "PromptHistory did not re-render while idle");
			assert.equal(page.rendered("EditingShortcuts").length, 0, "EditingShortcuts did not re-render while idle");
			assert.equal(keydownAdds, 2, "no repeated keydown listener registration");
			assert.equal(observerCreates, observerAfterMount, "no repeated MutationObserver creation");
			assert.deepEqual(page.errors, []);
		} finally {
			proto.addEventListener = originalAdd;
			Object.defineProperty(globalThis, "MutationObserver", observerDescriptor);
			await page.close(ctx);
		}
	},
);

test(
	"prompt history: recalls only the person's own prompts, Esc restores draft and editing exits browsing",
	{ timeout: 120_000 },
	async () => {
		const ownOld: Message = { id: 1, role: "user", text: "anna first", time: 10, person: ANNA };
		const ownNew: Message = { id: 9, role: "user", text: "anna latest", time: 90, person: ANNA };
		const history = publishHistory(
			CONV,
			[
				ownOld,
				{ id: 2, role: "user", text: "unauthored prompt", time: 20 },
				{ id: 3, role: "user", text: "bob prompt", time: 30, person: BOB },
				ownNew,
			],
			9,
		);
		const actionsRef = { current: null as ComposerActions | null };
		const { page } = await openStandIns();
		try {
			page.render(
				<PromptHarness actionsRef={actionsRef}>
					<PromptHistory {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await page.screen.findByRole("textbox", { name: "Message" });
			await page.user.click(prompt);
			await page.user.keyboard("{ArrowUp}");
			await waitFor(() => assert.equal(offsetText(actionsRef.current!.getValue()), "anna latest"));
			assert.ok(await page.screen.findByText("History 2/2"));
			// Esc returns to the original draft (empty) from the first recalled prompt.
			await page.user.keyboard("{Escape}");
			await waitFor(() => assert.equal(offsetText(actionsRef.current!.getValue()), ""));
			assert.equal(page.screen.queryByText(/History \d/), null);

			// Browsing again then editing exits browsing instead of jumping further.
			await page.user.keyboard("{ArrowUp}");
			await waitFor(() => assert.equal(offsetText(actionsRef.current!.getValue()), "anna latest"));
			await page.user.keyboard("X");
			await waitFor(() => assert.equal(page.screen.queryByText(/History \d/), null));
			assert.deepEqual(page.errors, []);
		} finally {
			history.release();
			await page.close(ctx);
		}
	},
);

test(
	"prompt stash: Ctrl+S write then clear, continued typing during save kept, non-empty manual restore prepends and discard works",
	{ timeout: 120_000 },
	async () => {
		let saveStarted!: () => void;
		const started = new Promise<void>((resolve) => {
			saveStarted = resolve;
		});
		let finishSave!: () => void;
		const hold = new Promise<void>((resolve) => {
			finishSave = resolve;
		});
		let holdMode = true;
		const stash = stashCtl({
			onSave: async (): Promise<"saved" | "fail"> => {
				if (!holdMode) return "saved";
				saveStarted();
				await hold;
				return "saved";
			},
		});
		const actionsRef = { current: null as ComposerActions | null };
		const { page } = await openStandIns({ stash });
		try {
			page.render(
				<PromptHarness actionsRef={actionsRef}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await page.screen.findByRole("textbox", { name: "Message" });
			actionsRef.current!.insert("first part", { at: { start: 0, end: 0 } });
			await page.user.click(prompt);

			// Press Ctrl+S: save request starts and holds on server; composer not cleared yet.
			await page.user.keyboard("{Control>}s{/Control}");
			await started;
			assert.ok(
				offsetText(actionsRef.current!.getValue()).includes("first part"),
				"not cleared before server confirmation",
			);

			// User continues typing while the save is in flight; after confirmation their new text is kept, not cleared.
			actionsRef.current!.insert(" second", { at: { start: 10, end: 10 } });
			finishSave();
			await page.screen.findByText(/newer edits were left in place/i);
			assert.equal(
				offsetText(actionsRef.current!.getValue()),
				"first part second",
				"newer edits kept after in-flight save",
			);

			// Now composer holds newer text while a stash exists -> Ctrl+S reports occupied and keeps draft.
			await page.user.keyboard("{Control>}s{/Control}");
			await page.screen.findByText(/already stashed/i);

			// Non-empty manual restore: Restore button prepends stashed text and preserves current draft.
			const second = await openStandIns({
				stash: stashCtl({
					meta: standInValue<StashMeta | null>({
						stashId: "existing",
						revision: 1,
						baseline: 9999,
						createdAt: Date.now(),
						ready: false,
					}),
					body: ["stashed draft"],
				}),
			});
			const actions2 = { current: null as ComposerActions | null };
			try {
				second.page.render(
					<PromptHarness actionsRef={actions2}>
						<EditingShortcuts {...BUTTON_PROPS} />
					</PromptHarness>,
				);
				const prompt2 = await second.page.screen.findByRole("textbox", { name: "Message" });
				actions2.current!.insert("existing draft", { at: { start: 0, end: 0 } });
				await second.page.user.click(prompt2);
				await second.page.user.click(await second.page.screen.findByRole("button", { name: "Restore" }));
				await waitFor(() =>
					assert.equal(offsetText(actions2.current!.getValue()), "stashed draft\n\nexisting draft"),
				);
				assert.equal(second.st.meta.value, null, "finishRestore retired the stash");
				assert.equal(second.st.claimCalls, 1);
				assert.equal(second.st.finishCalls, 1);
				assert.deepEqual(second.st.lastClaimArgs, { stashId: "existing", revision: 1 });

				// Plain Ctrl+S on an empty-stash composer saves and clears once server confirms.
				const third = await openStandIns();
				const actions3 = { current: null as ComposerActions | null };
				try {
					third.page.render(
						<PromptHarness actionsRef={actions3}>
							<EditingShortcuts {...BUTTON_PROPS} />
						</PromptHarness>,
					);
					const prompt3 = await third.page.screen.findByRole("textbox", { name: "Message" });
					actions3.current!.insert("clean stash", { at: { start: 0, end: 0 } });
					await third.page.user.click(prompt3);
					await third.page.user.keyboard("{Control>}s{/Control}");
					await waitFor(() => assert.equal(offsetText(actions3.current!.getValue()), ""), { timeout: 10_000 });
					assert.ok(third.st.meta.value !== null, "stash saved on server");
					const savedStashId = third.st.meta.value!.stashId;
					// M9: Discard removes the stash with its identity.
					await third.page.user.click(await third.page.screen.findByRole("button", { name: "Discard" }));
					await waitFor(() => assert.equal(third.st.meta.value, null));
					assert.equal(third.st.discardCalls, 1);
					assert.deepEqual(third.st.lastDiscardArgs, { stashId: savedStashId, revision: 1 });
					assert.ok(await third.page.screen.findByText(/Stashed prompt discarded/i));
					assert.deepEqual(third.page.errors, []);
				} finally {
					await third.page.close(ctx);
				}
				assert.deepEqual(second.page.errors, []);
			} finally {
				await second.page.close(ctx);
			}
			assert.deepEqual(page.errors, []);
		} finally {
			holdMode = false;
			await page.close(ctx);
		}
	},
);

test(
	"auto restore belongs to the saving composer only, waits for visibility, and uses entry-id baselines",
	{ timeout: 120_000 },
	async () => {
		const stash = stashCtl();
		const actionsA = { current: null as ComposerActions | null };
		const actionsB = { current: null as ComposerActions | null };
		const { page } = await openStandIns({ stash });
		const initial: Message[] = [{ id: 3, role: "user", text: "old own prompt", time: 10, person: ANNA }];
		const history = publishHistory(CONV, initial, 5);
		const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
		let visibility: "visible" | "hidden" = "visible";
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
		try {
			page.render(
				<div>
					<PromptHarness actionsRef={actionsA}>
						<EditingShortcuts {...BUTTON_PROPS} />
					</PromptHarness>
					<PromptHarness actionsRef={actionsB}>
						<EditingShortcuts {...BUTTON_PROPS} />
					</PromptHarness>
				</div>,
			);
			const prompts = await page.screen.findAllByRole("textbox", { name: "Message" });
			assert.equal(prompts.length, 2);
			// Composer A stashes its draft; its baseline is the largest committed entry id (view entries reach 6).
			actionsA.current!.insert("owned stash", { at: { start: 0, end: 0 } });
			await page.user.click(prompts[0]!);
			await page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), ""));
			assert.ok(stash.meta.value);
			const saved = stash.meta.value!;
			assert.equal(saved.baseline, 6);

			// An old own message (id <= baseline) with a large timestamp never triggers auto restore.
			history.publish(
				[...initial, { id: 4, role: "user", text: "still old", time: Date.now() + 86_400_000, person: ANNA }],
				6,
				true,
			);
			await new Promise((resolve) => setTimeout(resolve, 150));
			assert.equal(stash.claimCalls, 0, "old message with a future clock does not trigger restore");

			// A newly committed own message (id > baseline) auto-restores only in the saving composer (A).
			history.publish(
				[
					...initial,
					{ id: 4, role: "user", text: "still old", time: 10, person: ANNA },
					{ id: 7, role: "user", text: "new prompt", time: 20, person: ANNA },
				],
				7,
				true,
			);
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), "owned stash"));
			assert.equal(offsetText(actionsB.current!.getValue()), "", "other composer never auto-restores");
			assert.equal(stash.claimCalls, 1, "only the saving composer claimed");
			assert.equal(stash.finishCalls, 1);
			await waitFor(() => assert.equal(stash.meta.value, null));

			// Visibility: a hidden page does not auto-restore; becoming visible again resumes it.
			visibility = "hidden";
			document.dispatchEvent(new Event("visibilitychange"));
			await new Promise((resolve) => setTimeout(resolve, 50));
			const currentLength = offsetText(actionsA.current!.getValue()).length;
			actionsA.current!.insert("second stash", { at: { start: 0, end: currentLength } });
			await page.user.click(prompts[0]!);
			await page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), ""));
			const saved2 = stash.meta.value!;
			assert.equal(saved2.baseline, 7);
			const beforeClaims = stash.claimCalls;
			history.publish(
				[
					...initial,
					{ id: 7, role: "user", text: "new prompt", time: 20, person: ANNA },
					{ id: 9, role: "user", text: "later prompt", time: 30, person: ANNA },
				],
				9,
				true,
			);
			await new Promise((resolve) => setTimeout(resolve, 200));
			assert.equal(stash.claimCalls, beforeClaims, "hidden page does not claim");
			visibility = "visible";
			document.dispatchEvent(new Event("visibilitychange"));
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), "second stash"));
			assert.equal(stash.claimCalls, beforeClaims + 1);
			assert.deepEqual(page.errors, []);
		} finally {
			if (originalVisibility) Object.defineProperty(document, "visibilityState", originalVisibility);
			history.release();
			await page.close(ctx);
		}
	},
);

test(
	"restore edge cases: stale finish is not reported as success, transient finish retries once, expired lease and stale claim never insert",
	{ timeout: 120_000 },
	async () => {
		const meta = (): StashMeta => ({ stashId: "edge-1", revision: 1, baseline: 9999, createdAt: 1, ready: false });
		const runCase = async (
			stash: Partial<StashCtl>,
			act: (page: PageStandIns, actions: { current: ComposerActions | null }, st: StashCtl) => Promise<void>,
		) => {
			const opened = await openStandIns({ stash: stashCtl(stash) });
			const actions = { current: null as ComposerActions | null };
			try {
				opened.page.render(
					<PromptHarness actionsRef={actions}>
						<EditingShortcuts {...BUTTON_PROPS} />
					</PromptHarness>,
				);
				await opened.page.screen.findByRole("textbox", { name: "Message" });
				await act(opened.page, actions, opened.st);
				assert.deepEqual(opened.page.errors, []);
			} finally {
				await opened.page.close(ctx);
			}
		};

		// finishRestore returns stale: draft inserted, but a warning is shown (never "restored").
		await runCase(
			{ meta: standInValue(meta()), body: ["restored body"], onFinish: () => "stale" },
			async (page, actions, st) => {
				await page.user.click(await page.screen.findByRole("button", { name: "Restore" }));
				await waitFor(() => assert.equal(offsetText(actions.current!.getValue()), "restored body"));
				await page.screen.findByText(/could not confirm the stash was cleared/i);
				assert.equal(page.screen.queryByText(/Stashed prompt restored/i), null);
				assert.equal(st.finishCalls, 1, "definitive stale is not retried");
			},
		);

		// Transient finishRestore failure retries once without inserting the draft twice.
		await runCase(
			{
				meta: standInValue(meta()),
				body: ["retry body"],
				onFinish: (_args, attempt) => (attempt === 1 ? "fail" : "restored"),
			},
			async (page, actions, st) => {
				await page.user.click(await page.screen.findByRole("button", { name: "Restore" }));
				await page.screen.findByText(/Stashed prompt restored/i);
				assert.equal(offsetText(actions.current!.getValue()), "retry body");
				assert.equal(st.finishCalls, 2, "finishRestore retried once");
			},
		);

		// Claim response arrives after the relative lease deadline: never insert, release the claim and warn.
		await runCase(
			{
				meta: standInValue(meta()),
				body: ["expired body"],
				leaseMs: () => 0,
				onClaim: async () => {
					await new Promise((resolve) => setTimeout(resolve, 15));
					return undefined;
				},
			},
			async (page, actions, st) => {
				await page.user.click(await page.screen.findByRole("button", { name: "Restore" }));
				await page.screen.findByText(/lease expired/i);
				assert.equal(offsetText(actions.current!.getValue()), "");
				assert.equal(st.releaseCalls, 1);
				assert.equal(st.finishCalls, 0);
				assert.notEqual(st.meta.value, null, "stash kept after expired claim");
			},
		);

		// Server reports the stash stale (changed elsewhere): no insert, stale warning.
		await runCase(
			{ meta: standInValue(meta()), body: ["stale body"], onClaim: () => ({ kind: "stale" }) },
			async (page, actions, st) => {
				await page.user.click(await page.screen.findByRole("button", { name: "Restore" }));
				await page.screen.findByText(/changed in another tab or device/i);
				assert.equal(offsetText(actions.current!.getValue()), "");
				assert.equal(st.finishCalls, 0);
			},
		);
	},
);

test(
	"changing conversation during an in-flight save or claim leaves the new scope's composer untouched",
	{ timeout: 120_000 },
	async () => {
		let saveStarted!: () => void;
		const started = new Promise<void>((resolve) => {
			saveStarted = resolve;
		});
		let finishSave!: () => void;
		const saveHold = new Promise<void>((resolve) => {
			finishSave = resolve;
		});
		let claimStarted!: () => void;
		const claimStart = new Promise<void>((resolve) => {
			claimStarted = resolve;
		});
		let finishClaim!: () => void;
		const claimHold = new Promise<void>((resolve) => {
			finishClaim = resolve;
		});
		const stash = stashCtl({
			onSave: async (): Promise<"saved"> => {
				saveStarted();
				await saveHold;
				return "saved";
			},
			onClaim: async () => {
				claimStarted();
				await claimHold;
				return undefined;
			},
		});
		const actions = { current: null as ComposerActions | null };
		const { page } = await openStandIns({ stash });
		const history = publishHistory(CONV, [], 0, true);
		try {
			const view = (conversation: string) => (
				<PromptHarness actionsRef={actions}>
					<EditingShortcuts
						{...BUTTON_PROPS}
						where={{ ...BUTTON_PROPS.where, conversation: conversation as never }}
					/>
				</PromptHarness>
			);
			page.render(view(CONV));
			const prompt = await page.screen.findByRole("textbox", { name: "Message" });
			actions.current!.insert("old scope draft", { at: { start: 0, end: 0 } });
			await page.user.click(prompt);
			await page.user.keyboard("{Control>}s{/Control}");
			await started;
			// Switch to another conversation while the save is still in flight; type there.
			page.render(view(CONV2));
			await waitFor(() => assert.ok(page.rendered("EditingShortcuts").length > 0));
			await new Promise((resolve) => setTimeout(resolve, 60));
			const oldLength = offsetText(actions.current!.getValue()).length;
			actions.current!.insert("new scope draft", { at: { start: 0, end: oldLength } });
			finishSave();
			await new Promise((resolve) => setTimeout(resolve, 150));
			assert.equal(offsetText(actions.current!.getValue()), "new scope draft", "new scope's composer untouched");
			assert.ok(stash.meta.value, "the old scope's stash was still saved");

			// Claim in flight when the scope changes: never insert into the new scope and never retire the stash.
			await waitFor(() => assert.ok(document.querySelector("[data-prompt-stash]")));
			await page.user.click(await page.screen.findByRole("button", { name: "Restore" }));
			await claimStart;
			page.render(view(CONV));
			await waitFor(() => assert.ok(page.rendered("EditingShortcuts").length > 0));
			await new Promise((resolve) => setTimeout(resolve, 60));
			finishClaim();
			await new Promise((resolve) => setTimeout(resolve, 150));
			assert.equal(offsetText(actions.current!.getValue()), "new scope draft");
			assert.equal(stash.finishCalls, 0);
			assert.notEqual(stash.meta.value, null, "stash kept for a later restore");
			assert.deepEqual(page.errors, []);
		} finally {
			history.release();
			await page.close(ctx);
		}
	},
);

test(
	"multi-pane search shortcut routes Ctrl+F to the focused pane inside one session frame and ignores editors",
	{ timeout: 120_000 },
	async () => {
		const { page } = await openStandIns();
		try {
			page.render(<PaneFixture />);
			await waitFor(() => assert.equal(document.querySelectorAll("[data-conversation-navigator]").length, 2));
			const subRow = document.querySelector("[data-surface='sub'] [data-scroll-anchor='entry:1']") as HTMLElement;
			const mainRow = document.querySelector("[data-surface='main'] [data-scroll-anchor='entry:1']") as HTMLElement;
			const dialogs = () => document.querySelectorAll("dialog[open]");
			// Focus in the subagent pane: Ctrl+F opens only the subagent navigator's dialog.
			await page.user.click(subRow);
			await page.user.keyboard("{Control>}f{/Control}");
			await waitFor(() =>
				assert.ok(
					document.querySelector(`[data-conversation-navigator][data-conversation="${CONV2}"] dialog[open]`),
				),
			);
			assert.equal(dialogs().length, 1, "only the subagent navigator opened");
			await page.user.keyboard("{Escape}");
			await waitFor(() => assert.equal(dialogs().length, 0));
			// Focus in the main transcript: Ctrl+F opens only the main navigator's dialog.
			await page.user.click(mainRow);
			await page.user.keyboard("{Control>}f{/Control}");
			await waitFor(() =>
				assert.ok(
					document.querySelector(`[data-conversation-navigator][data-conversation="${CONV}"] dialog[open]`),
				),
			);
			assert.equal(dialogs().length, 1);
			// Escape while an input method is composing does not close the dialog.
			document
				.querySelector("dialog[open]")
				?.dispatchEvent(
					new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }),
				);
			await new Promise((resolve) => setTimeout(resolve, 50));
			assert.equal(dialogs().length, 1, "composing Escape keeps the dialog open");
			await page.user.keyboard("{Escape}");
			await waitFor(() => assert.equal(dialogs().length, 0));
			// Shift+Alt+K is not the alternate shortcut, and a plain input keeps Ctrl+F for itself.
			await page.user.click(mainRow);
			await page.user.keyboard("{Alt>}{Shift>}k{/Shift}{/Alt}");
			await new Promise((resolve) => setTimeout(resolve, 100));
			assert.equal(dialogs().length, 0, "Shift+Alt+K does not open search");
			const other = page.screen.getByLabelText("Other input");
			await page.user.click(other);
			await page.user.keyboard("{Control>}f{/Control}");
			await new Promise((resolve) => setTimeout(resolve, 100));
			assert.equal(dialogs().length, 0, "Ctrl+F in a plain input is left to the browser");
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"settings and preferences section: window bounds, shortcut conflict (including Alt+K) and reset, preference saves",
	{ timeout: 120_000 },
	async () => {
		const { page } = await openStandIns();
		try {
			page.render(<NavigationPreferences />);
			const minInput = (await page.screen.findByLabelText("Minimum nodes")) as HTMLInputElement;
			const maxInput = page.screen.getByLabelText("Maximum nodes") as HTMLInputElement;
			await replaceNumberInput(page.user, minInput, "60");
			await replaceNumberInput(page.user, maxInput, "20");
			await waitFor(() => assert.equal(minInput.value, "60"));
			await page.user.click(page.screen.getByRole("button", { name: "Save settings" }));
			await page.screen.findByText(/Enter whole numbers from 3 to 120/);
			let sets = page.log.calls.filter((c) => c.method === "set" && c.contract === "pi.preferences.mine");
			assert.equal(sets.length, 0, "invalid bounds never saved");

			await replaceNumberInput(page.user, maxInput, "80");
			await waitFor(() => assert.equal(maxInput.value, "80"));
			await page.user.click(page.screen.getByRole("button", { name: "Save settings" }));
			await waitFor(() => {
				sets = page.log.calls.filter((c) => c.method === "set" && c.contract === "pi.preferences.mine");
				assert.ok(
					sets.some(
						(c) =>
							JSON.stringify((c.args as { value?: unknown })?.value) ===
							JSON.stringify({ minimum: 60, maximum: 80 }),
					),
				);
			});

			// Shortcut conflict: change "Delete current line" to ctrl+w (already bound to word) -> duplicate alert, Save disabled.
			const lineRow = page.screen.getByText("Delete current line").closest("div") as HTMLElement;
			await page.user.click(lineRow.querySelector("button") as HTMLButtonElement);
			const recorder = await page.screen.findByLabelText("Press a key combination");
			await page.user.click(recorder);
			await page.user.keyboard("{Control>}w{/Control}");
			await page.screen.findByText(/already assigned to another action/);
			assert.equal((page.screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled, true);

			// Reserved alternate search chord Alt+K is rejected as a conflict too.
			await page.user.keyboard("{Alt>}k{/Alt}");
			await page.screen.findByText(/already assigned to another action/);
			assert.equal((page.screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled, true);

			// Non-modifier chord rejected too.
			await page.user.keyboard("q");
			await page.screen.findByText(/Use Ctrl, Alt or ⌘ with another key/);

			// Valid new combination saves.
			await page.user.keyboard("{Control>}{Shift>}u{/Control}{/Shift}");
			const saveKey = page.screen.getByRole("button", { name: "Save" });
			await waitFor(() => assert.equal((saveKey as HTMLButtonElement).disabled, false));
			await page.user.click(saveKey);
			await waitFor(() => {
				const calls = page.log.calls.filter((c) => c.method === "set" && c.contract === "pi.preferences.mine");
				assert.ok(
					calls.some((c) => (c.args as { value?: Record<string, string> })?.value?.line === "ctrl+shift+u"),
				);
			});

			// Reset shortcut defaults restores DEFAULT_BINDINGS and saves them.
			await page.user.click(page.screen.getByRole("button", { name: "Reset shortcut defaults" }));
			await waitFor(() => {
				const calls = page.log.calls.filter((c) => c.method === "set" && c.contract === "pi.preferences.mine");
				assert.ok(
					calls.some(
						(c) => JSON.stringify((c.args as { value?: unknown })?.value) === JSON.stringify(DEFAULT_BINDINGS),
					),
				);
			});
			assert.equal(window.localStorage.length, 0);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"unknown baseline stays manual-only while a confirmed empty conversation auto-restores after its first message",
	{ timeout: 120_000 },
	async () => {
		// (a) view is null and the shared index is not ready: baseline is unknown (null), never auto-restored.
		const unknown = await openStandIns({ agent: { nullView: [CONV] } });
		const actionsA = { current: null as ComposerActions | null };
		try {
			unknown.page.render(
				<PromptHarness actionsRef={actionsA}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await unknown.page.screen.findByRole("textbox", { name: "Message" });
			actionsA.current!.insert("manual only draft", { at: { start: 0, end: 0 } });
			await unknown.page.user.click(prompt);
			await unknown.page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), ""));
			const saveCall = unknown.page.log.calls.find((c) => c.method === "save");
			assert.equal((saveCall?.args as { baseline?: unknown })?.baseline, null);
			assert.equal(unknown.st.meta.value?.baseline, null);

			// Old own messages arrive later: an unknown baseline never auto-restores.
			const history = publishHistory(
				CONV,
				[{ id: 3, role: "user", text: "old own prompt", time: 10, person: ANNA }],
				3,
				true,
			);
			try {
				await new Promise((resolve) => setTimeout(resolve, 200));
				assert.equal(unknown.st.claimCalls, 0, "unknown baseline never auto-restores");
				// Manual restore still works.
				await unknown.page.user.click(await unknown.page.screen.findByRole("button", { name: "Restore" }));
				await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), "manual only draft"));
				assert.equal(unknown.st.finishCalls, 1);
			} finally {
				history.release();
			}
			assert.deepEqual(unknown.page.errors, []);
		} finally {
			await unknown.page.close(ctx);
		}

		// (b) a confirmed empty conversation (view arrived with no entries) saves baseline 0 and auto-restores after
		// the first committed message.
		const empty = await openStandIns({ agent: { entriesByConv: { [CONV]: [] } } });
		const actionsB = { current: null as ComposerActions | null };
		try {
			empty.page.render(
				<PromptHarness actionsRef={actionsB}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await empty.page.screen.findByRole("textbox", { name: "Message" });
			actionsB.current!.insert("empty conv draft", { at: { start: 0, end: 0 } });
			await empty.page.user.click(prompt);
			await empty.page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsB.current!.getValue()), ""));
			assert.equal(empty.st.meta.value?.baseline, 0);
			const history = publishHistory(
				CONV,
				[{ id: 1, role: "user", text: "first message", time: 10, person: ANNA }],
				1,
				true,
			);
			try {
				await waitFor(() => assert.equal(offsetText(actionsB.current!.getValue()), "empty conv draft"));
				assert.equal(empty.st.claimCalls, 1);
				assert.equal(empty.st.finishCalls, 1);
			} finally {
				history.release();
			}
			assert.deepEqual(empty.page.errors, []);
		} finally {
			await empty.page.close(ctx);
		}
	},
);

test(
	"lease handling uses the relative lease duration: skewed server clocks still restore, delayed claim responses expire",
	{ timeout: 120_000 },
	async () => {
		const meta = (): StashMeta => ({ stashId: "lease-1", revision: 1, baseline: 9999, createdAt: 1, ready: false });
		// (a) Server leaseUntil is 60 seconds behind the client clock, but the granted relative lease is valid.
		const skewed = await openStandIns({
			stash: stashCtl({
				meta: standInValue(meta()),
				body: ["skewed body"],
				leaseUntil: () => Date.now() - 60_000,
				leaseMs: () => 10_000,
			}),
		});
		const actionsA = { current: null as ComposerActions | null };
		try {
			skewed.page.render(
				<PromptHarness actionsRef={actionsA}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			await skewed.page.screen.findByRole("textbox", { name: "Message" });
			await skewed.page.user.click(await skewed.page.screen.findByRole("button", { name: "Restore" }));
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), "skewed body"));
			await skewed.page.screen.findByText(/Stashed prompt restored/i);
			assert.equal(skewed.st.finishCalls, 1);
			assert.deepEqual(skewed.page.errors, []);
		} finally {
			await skewed.page.close(ctx);
		}

		// (b) The claim response arrives after the granted lease: never insert, release the claim, warn.
		const delayed = await openStandIns({
			stash: stashCtl({
				meta: standInValue(meta()),
				body: ["late body"],
				leaseMs: () => 80,
				onClaim: async () => {
					await new Promise((resolve) => setTimeout(resolve, 130));
					return undefined;
				},
			}),
		});
		const actionsB = { current: null as ComposerActions | null };
		try {
			delayed.page.render(
				<PromptHarness actionsRef={actionsB}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			await delayed.page.screen.findByRole("textbox", { name: "Message" });
			await delayed.page.user.click(await delayed.page.screen.findByRole("button", { name: "Restore" }));
			await delayed.page.screen.findByText(/lease expired/i);
			assert.equal(offsetText(actionsB.current!.getValue()), "");
			assert.equal(delayed.st.releaseCalls, 1);
			assert.equal(delayed.st.finishCalls, 0);
			assert.notEqual(delayed.st.meta.value, null);
			assert.deepEqual(delayed.page.errors, []);
		} finally {
			await delayed.page.close(ctx);
		}
	},
);

test(
	"auto restore re-checks visibility after claim, and markReady coordination re-evaluates when the composer clears",
	{ timeout: 120_000 },
	async () => {
		// (a) Claim in flight, then hidden: release the claim, insert nothing; visible again resumes.
		let claimStarted!: () => void;
		const claimStart = new Promise<void>((resolve) => {
			claimStarted = resolve;
		});
		let releaseFirstClaim!: () => void;
		const firstClaimHold = new Promise<void>((resolve) => {
			releaseFirstClaim = resolve;
		});
		let firstClaim = true;
		const stashA = stashCtl({
			leaseMs: () => 10_000,
			onClaim: async () => {
				if (!firstClaim) return undefined;
				firstClaim = false;
				claimStarted();
				await firstClaimHold;
				return undefined;
			},
		});
		const actionsA = { current: null as ComposerActions | null };
		const { page: pageA } = await openStandIns({ stash: stashA });
		// openStandIns creates the page's document, so install the visibility override afterwards.
		const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
		let visibility: "visible" | "hidden" = "visible";
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
		const historyA = publishHistory(
			CONV,
			[{ id: 3, role: "user", text: "old own", time: 10, person: ANNA }],
			6,
			true,
		);
		try {
			pageA.render(
				<PromptHarness actionsRef={actionsA}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await pageA.screen.findByRole("textbox", { name: "Message" });
			actionsA.current!.insert("visibility draft", { at: { start: 0, end: 0 } });
			await pageA.user.click(prompt);
			await pageA.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), ""));
			assert.equal(stashA.meta.value?.baseline, 6);

			historyA.publish(
				[
					{ id: 3, role: "user", text: "old own", time: 10, person: ANNA },
					{ id: 7, role: "user", text: "new own", time: 20, person: ANNA },
				],
				7,
				true,
			);
			await claimStart;
			visibility = "hidden";
			document.dispatchEvent(new Event("visibilitychange"));
			await new Promise((resolve) => setTimeout(resolve, 40));
			releaseFirstClaim();
			await waitFor(() => assert.ok(stashA.releaseCalls >= 1));
			assert.equal(offsetText(actionsA.current!.getValue()), "", "hidden auto restore inserts nothing");
			assert.equal(stashA.finishCalls, 0);
			assert.equal(stashA.claimCalls, 1);

			visibility = "visible";
			document.dispatchEvent(new Event("visibilitychange"));
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), "visibility draft"));
			assert.equal(stashA.claimCalls, 2);
			assert.equal(stashA.finishCalls, 1);
			assert.deepEqual(pageA.errors, []);
		} finally {
			if (originalVisibility) Object.defineProperty(document, "visibilityState", originalVisibility);
			historyA.release();
			await pageA.close(ctx);
		}

		// (b) markReady is in flight while the composer becomes empty: its completion re-evaluates and restores.
		let markStarted!: () => void;
		const markStart = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		let releaseMark!: () => void;
		const markHold = new Promise<void>((resolve) => {
			releaseMark = resolve;
		});
		const stashB = stashCtl({
			onMarkReady: async () => {
				markStarted();
				await markHold;
			},
		});
		const actionsB = { current: null as ComposerActions | null };
		const { page: pageB } = await openStandIns({ stash: stashB });
		const historyB = publishHistory(
			CONV,
			[{ id: 3, role: "user", text: "old own", time: 10, person: ANNA }],
			6,
			true,
		);
		try {
			pageB.render(
				<PromptHarness actionsRef={actionsB}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await pageB.screen.findByRole("textbox", { name: "Message" });
			actionsB.current!.insert("coordinated draft", { at: { start: 0, end: 0 } });
			await pageB.user.click(prompt);
			await pageB.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsB.current!.getValue()), ""));
			// Type something new so the sent message triggers markReady instead of an immediate empty-composer claim.
			actionsB.current!.insert("another draft", { at: { start: 0, end: 0 } });
			historyB.publish(
				[
					{ id: 3, role: "user", text: "old own", time: 10, person: ANNA },
					{ id: 7, role: "user", text: "new own", time: 20, person: ANNA },
				],
				7,
				true,
			);
			await markStart;
			assert.equal(stashB.markReadyCalls, 1);
			assert.equal(stashB.claimCalls, 0);
			// The user clears the composer while markReady is still in flight.
			actionsB.current!.insert([], { at: { start: 0, end: offsetText(actionsB.current!.getValue()).length } });
			releaseMark();
			await waitFor(() => assert.equal(offsetText(actionsB.current!.getValue()), "coordinated draft"));
			assert.equal(stashB.claimCalls, 1);
			assert.equal(stashB.finishCalls, 1);
			assert.deepEqual(pageB.errors, []);
		} finally {
			historyB.release();
			await pageB.close(ctx);
		}
	},
);

test(
	"bookmark errors are tracked per entry: one entry failing stays visible when another succeeds, and clears on its own retry",
	{ timeout: 120_000 },
	async () => {
		let failEntry5 = true;
		const { page, lib } = await openStandIns({
			library: {
				bookmarks: standInValue([5]),
				onSetBookmark: async (args) => {
					if (args.entry === 5 && !args.saved && failEntry5) return "fail";
					return "ok";
				},
			},
		});
		try {
			page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await waitFor(() => assert.ok(document.querySelector("[data-conversation-navigator]")));
			await page.user.click(document.querySelector("[data-nav-search]") as HTMLElement);
			const input = await page.screen.findByPlaceholderText("Search this conversation");
			// Entry 5 (bookmarked) fails to un-bookmark.
			await page.user.type(input, "beta");
			await page.screen.findByText("1 matches");
			await page.user.click(document.querySelector("[data-bookmark-entry='5']") as HTMLElement);
			await waitFor(() => assert.ok(document.querySelector("[data-bookmark-error='failed']")));
			// Entry 6 succeeds: entry 5's failure must remain visible.
			await page.user.click(page.screen.getByRole("button", { name: "Clear search text" }));
			await page.user.type(input, "abc");
			await page.screen.findByText("1 matches");
			await page.user.click(document.querySelector("[data-bookmark-entry='6']") as HTMLElement);
			await waitFor(() => assert.ok(lib.bookmarks.value.includes(6)));
			assert.ok(
				document.querySelector("[data-bookmark-error='failed']"),
				"other entry's success keeps entry 5's error",
			);
			// Retrying entry 5 successfully clears its own error.
			failEntry5 = false;
			await page.user.click(page.screen.getByRole("button", { name: "Clear search text" }));
			await page.user.type(input, "beta");
			await page.screen.findByText("1 matches");
			await page.user.click(document.querySelector("[data-bookmark-entry='5']") as HTMLElement);
			await waitFor(() => assert.ok(!lib.bookmarks.value.includes(5)));
			await waitFor(() => assert.equal(document.querySelector("[data-bookmark-error]"), null));
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"history pagination: useHistory merges older read.entries pages and entry 1 is searchable",
	{ timeout: 120_000 },
	async () => {
		const entries = Array.from({ length: 130 }, (_, i) =>
			chatEntry(
				i + 1,
				ANNA,
				"Anna",
				i === 0 ? "oldest needle entry" : `paged prompt ${i + 1}`,
				1_700_000_000_000 + i,
			),
		);
		const { page } = await openStandIns({ agent: { entriesByConv: { [CONV]: entries }, paged: true } });
		try {
			page.render(<SurfaceFixture panes={[{ conversation: CONV }]} />);
			await waitFor(() => assert.ok(document.querySelector("[data-conversation-navigator]")));
			const nav = document.querySelector("[data-conversation-navigator]") as HTMLElement;
			await waitFor(() => assert.ok(nav.textContent?.includes("130 turns"), `nav: ${nav.textContent}`));
			const queries = page.log.calls
				.filter((c) => c.contract === AgentConversation.name && c.method === "entries")
				.map((c) => c.args as { maxEntry?: number });
			assert.ok(queries.length >= 2, "more than one page requested");
			assert.equal(queries[0]?.maxEntry, undefined);
			assert.ok(
				queries.some((q) => q.maxEntry === 30),
				`second page asks for maxEntry 30: ${JSON.stringify(queries)}`,
			);
			// Entry 1 is absent from the 20-entry live view and only arrives in the second read.entries page.
			await page.user.click(document.querySelector("[data-nav-search]") as HTMLElement);
			const input = await page.screen.findByPlaceholderText("Search this conversation");
			await page.user.type(input, "oldest needle");
			await page.screen.findByText("1 matches");
			const link = document.querySelector("[data-result-index='0'] a") as HTMLAnchorElement;
			assert.equal(link.getAttribute("href"), "#entry=1");
			assert.ok(link.textContent?.includes("oldest needle entry"), `result text: ${link.textContent}`);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test(
	"Ctrl+Y replacing a DOM selection with an uploading chip keeps the chip and the yank buffer",
	{ timeout: 120_000 },
	async () => {
		const { page } = await openStandIns();
		const actionsRef = { current: null as ComposerActions | null };
		try {
			page.render(
				<PromptHarness actionsRef={actionsRef}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await page.screen.findByRole("textbox", { name: "Message" });
			const selectAll = () => {
				const range = document.createRange();
				range.selectNodeContents(prompt);
				const selection = window.getSelection()!;
				selection.removeAllRanges();
				selection.addRange(range);
			};
			// Delete "secret" with Ctrl+U so the yank buffer holds it.
			actionsRef.current!.insert("secret", { at: { start: 0, end: 0 } });
			await page.user.click(prompt);
			await waitFor(() => assert.ok(prompt.textContent?.includes("secret")));
			selectAll();
			await page.user.keyboard("{Control>}u{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsRef.current!.getValue()), ""));
			// Add an uploading chip; selecting it and pressing Ctrl+Y must not remove the chip.
			actionsRef.current!.insert([{ id: "u1", label: "video.mov", kind: "upload" } as never], {
				at: { start: 0, end: 0 },
			});
			await waitFor(() => assert.ok(prompt.querySelector("[data-chip-id]")));
			selectAll();
			await page.user.keyboard("{Control>}y{/Control}");
			await page.screen.findByText(/Wait for attachments to finish uploading/i);
			assert.equal(offsetText(actionsRef.current!.getValue()), "\ufffc", "upload chip kept");
			// The yank buffer survived: with a collapsed caret, Ctrl+Y restores "secret" once.
			const range = document.createRange();
			range.selectNodeContents(prompt);
			range.collapse(false);
			const selection = window.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);
			await page.user.keyboard("{Control>}y{/Control}");
			await waitFor(() => assert.ok(offsetText(actionsRef.current!.getValue()).includes("secret")));
			const afterFirst = offsetText(actionsRef.current!.getValue());
			await page.user.keyboard("{Control>}y{/Control}");
			await new Promise((resolve) => setTimeout(resolve, 50));
			assert.equal(offsetText(actionsRef.current!.getValue()), afterFirst, "yank restores once");
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

test("auto restore retries busy claims with a bounded delay and succeeds", { timeout: 120_000 }, async () => {
	let busyLeft = 2;
	let stash!: StashCtl;
	stash = stashCtl({
		onClaim: async () => {
			if (busyLeft > 0) {
				busyLeft -= 1;
				stash.busy = true;
			} else {
				stash.busy = false;
			}
			return undefined;
		},
	});
	const actions = { current: null as ComposerActions | null };
	const { page } = await openStandIns({ stash });
	const history = publishHistory(CONV, [{ id: 3, role: "user", text: "old own", time: 10, person: ANNA }], 6, true);
	try {
		page.render(
			<PromptHarness actionsRef={actions}>
				<EditingShortcuts {...BUTTON_PROPS} />
			</PromptHarness>,
		);
		const prompt = await page.screen.findByRole("textbox", { name: "Message" });
		actions.current!.insert("busy retry draft", { at: { start: 0, end: 0 } });
		await page.user.click(prompt);
		await page.user.keyboard("{Control>}s{/Control}");
		await waitFor(() => assert.equal(offsetText(actions.current!.getValue()), ""));
		assert.equal(stash.meta.value?.baseline, 6);
		history.publish(
			[
				{ id: 3, role: "user", text: "old own", time: 10, person: ANNA },
				{ id: 7, role: "user", text: "new own", time: 20, person: ANNA },
			],
			7,
			true,
		);
		await waitFor(() => assert.equal(stash.claimCalls, 1));
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(stash.claimCalls, 1, "busy retry waits for the delay instead of retrying immediately");
		await waitFor(() => assert.equal(offsetText(actions.current!.getValue()), "busy retry draft"), {
			timeout: 10_000,
		});
		assert.equal(stash.claimCalls, 3);
		assert.equal(stash.finishCalls, 1);
		assert.deepEqual(page.errors, []);
	} finally {
		history.release();
		await page.close(ctx);
	}
});

test("busy auto-restore retries are capped at three delayed attempts", { timeout: 120_000 }, async () => {
	const stash = stashCtl({ busy: true });
	const actions = { current: null as ComposerActions | null };
	const { page } = await openStandIns({ stash });
	const history = publishHistory(CONV, [{ id: 3, role: "user", text: "old own", time: 10, person: ANNA }], 6, true);
	try {
		page.render(
			<PromptHarness actionsRef={actions}>
				<EditingShortcuts {...BUTTON_PROPS} />
			</PromptHarness>,
		);
		const prompt = await page.screen.findByRole("textbox", { name: "Message" });
		actions.current!.insert("always busy draft", { at: { start: 0, end: 0 } });
		await page.user.click(prompt);
		await page.user.keyboard("{Control>}s{/Control}");
		await waitFor(() => assert.equal(offsetText(actions.current!.getValue()), ""));
		history.publish(
			[
				{ id: 3, role: "user", text: "old own", time: 10, person: ANNA },
				{ id: 7, role: "user", text: "new own", time: 20, person: ANNA },
			],
			7,
			true,
		);
		await waitFor(() => assert.equal(stash.claimCalls, 4), { timeout: 10_000 });
		await new Promise((resolve) => setTimeout(resolve, 1000));
		assert.equal(stash.claimCalls, 4, "stops after three delayed retries");
		assert.equal(stash.finishCalls, 0);
		assert.equal(offsetText(actions.current!.getValue()), "");
		assert.deepEqual(page.errors, []);
	} finally {
		history.release();
		await page.close(ctx);
	}
});

test(
	"manual restore waits for an in-flight markReady and claims the latest revision",
	{ timeout: 120_000 },
	async () => {
		let markStarted!: () => void;
		const markStart = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		let releaseMark!: () => void;
		const markHold = new Promise<void>((resolve) => {
			releaseMark = resolve;
		});
		const stash = stashCtl({
			onMarkReady: async () => {
				markStarted();
				await markHold;
			},
		});
		const actions = { current: null as ComposerActions | null };
		const { page } = await openStandIns({ stash });
		const history = publishHistory(CONV, [{ id: 3, role: "user", text: "old own", time: 10, person: ANNA }], 6, true);
		try {
			page.render(
				<PromptHarness actionsRef={actions}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await page.screen.findByRole("textbox", { name: "Message" });
			actions.current!.insert("manual wait draft", { at: { start: 0, end: 0 } });
			await page.user.click(prompt);
			await page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actions.current!.getValue()), ""));
			assert.equal(stash.meta.value?.baseline, 6);
			actions.current!.insert("current draft", { at: { start: 0, end: 0 } });
			history.publish(
				[
					{ id: 3, role: "user", text: "old own", time: 10, person: ANNA },
					{ id: 7, role: "user", text: "new own", time: 20, person: ANNA },
				],
				7,
				true,
			);
			await markStart;
			assert.equal(stash.markReadyCalls, 1);
			assert.equal(stash.claimCalls, 0);
			await page.user.click(await page.screen.findByRole("button", { name: "Restore" }));
			await new Promise((resolve) => setTimeout(resolve, 100));
			assert.equal(stash.claimCalls, 0, "manual restore waits for markReady to settle");
			releaseMark();
			await waitFor(() =>
				assert.equal(offsetText(actions.current!.getValue()), "manual wait draft\n\ncurrent draft"),
			);
			assert.equal(stash.claimCalls, 1);
			assert.equal(stash.finishCalls, 1);
			assert.equal(stash.lastClaimArgs?.revision, 2, "claims the revision bumped by markReady");
			await page.screen.findByText(/Stashed prompt restored/i);
			assert.deepEqual(page.errors, []);
		} finally {
			history.release();
			await page.close(ctx);
		}
	},
);

test(
	"manual restore waiting for markReady never switches to a different stash that replaced it",
	{ timeout: 120_000 },
	async () => {
		let markStarted!: () => void;
		const markStart = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		let releaseMark!: () => void;
		const markHold = new Promise<void>((resolve) => {
			releaseMark = resolve;
		});
		const stash = stashCtl({
			onMarkReady: async () => {
				markStarted();
				await markHold;
			},
		});
		const actions = { current: null as ComposerActions | null };
		const { page } = await openStandIns({ stash });
		const history = publishHistory(CONV, [{ id: 3, role: "user", text: "old own", time: 10, person: ANNA }], 6, true);
		try {
			page.render(
				<PromptHarness actionsRef={actions}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await page.screen.findByRole("textbox", { name: "Message" });
			actions.current!.insert("draft A", { at: { start: 0, end: 0 } });
			await page.user.click(prompt);
			await page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actions.current!.getValue()), ""));
			assert.equal(stash.meta.value?.stashId, "stash-1");
			actions.current!.insert("current draft", { at: { start: 0, end: 0 } });
			history.publish(
				[
					{ id: 3, role: "user", text: "old own", time: 10, person: ANNA },
					{ id: 7, role: "user", text: "new own", time: 20, person: ANNA },
				],
				7,
				true,
			);
			await markStart;
			assert.equal(stash.markReadyCalls, 1);
			assert.equal(stash.claimCalls, 0);
			// The manual restore starts waiting for markReady(A) to settle.
			await page.user.click(await page.screen.findByRole("button", { name: "Restore" }));
			await new Promise((resolve) => setTimeout(resolve, 80));
			assert.equal(stash.claimCalls, 0, "manual restore is waiting for markReady(A)");
			// Meanwhile another tab replaces the stash with a different draft B (unknown baseline makes the badge
			// switch observable, confirming React saw the replacement before markReady settles).
			stash.body = ["draft B"];
			stash.meta.set({
				stashId: "stash-B",
				revision: 1,
				baseline: null,
				createdAt: Date.now(),
				ready: false,
			});
			await page.screen.findByText(/click Restore or use the restore shortcut/i);
			releaseMark();
			await page.screen.findByText(/stash changed in another tab or device/i);
			assert.equal(stash.claimCalls, 0, "never claims the replacement stash B");
			assert.equal(stash.finishCalls, 0, "never finishes restoring B");
			assert.equal(offsetText(actions.current!.getValue()), "current draft", "editor content unchanged");
			assert.equal(stash.meta.value?.stashId, "stash-B");
			assert.equal(stash.meta.value?.ready, false);
			assert.equal(stash.meta.value?.baseline, null);
			assert.deepEqual(page.errors, []);
		} finally {
			history.release();
			await page.close(ctx);
		}
	},
);

test(
	"manual-only stashes show accurate badge copy instead of promising restore after the next message",
	{ timeout: 120_000 },
	async () => {
		// (a) Unknown baseline (view null, index not ready) after Ctrl+S in the saving composer.
		const unknown = await openStandIns({ agent: { nullView: [CONV] } });
		const actionsA = { current: null as ComposerActions | null };
		try {
			unknown.page.render(
				<PromptHarness actionsRef={actionsA}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await unknown.page.screen.findByRole("textbox", { name: "Message" });
			actionsA.current!.insert("manual badge draft", { at: { start: 0, end: 0 } });
			await unknown.page.user.click(prompt);
			await unknown.page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsA.current!.getValue()), ""));
			await unknown.page.screen.findByText(/click Restore or use the restore shortcut/i);
			assert.equal(unknown.page.screen.queryByText(/restores after your next message/i), null);
			assert.deepEqual(unknown.page.errors, []);
		} finally {
			await unknown.page.close(ctx);
		}

		// (b) Another instance's stash is manual-only for this composer, whether not ready yet or already ready.
		for (const ready of [false, true]) {
			const actionsB = { current: null as ComposerActions | null };
			const other = await openStandIns({
				stash: stashCtl({
					meta: standInValue<StashMeta | null>({
						stashId: `other-manual-${ready ? "ready" : "waiting"}`,
						revision: 1,
						baseline: 6,
						createdAt: 1,
						ready,
					}),
				}),
			});
			try {
				other.page.render(
					<PromptHarness actionsRef={actionsB}>
						<EditingShortcuts {...BUTTON_PROPS} />
					</PromptHarness>,
				);
				await other.page.screen.findByText(/click Restore or use the restore shortcut/i);
				assert.equal(other.page.screen.queryByText(/restores after your next message/i), null);
				assert.equal(other.page.screen.queryByText(/restore when this draft is empty/i), null);
				assert.deepEqual(other.page.errors, []);
			} finally {
				await other.page.close(ctx);
			}
		}

		// (c) The saving composer with a known baseline still promises restore after the next message.
		const actionsC = { current: null as ComposerActions | null };
		const saving = await openStandIns();
		try {
			saving.page.render(
				<PromptHarness actionsRef={actionsC}>
					<EditingShortcuts {...BUTTON_PROPS} />
				</PromptHarness>,
			);
			const prompt = await saving.page.screen.findByRole("textbox", { name: "Message" });
			actionsC.current!.insert("waiting badge draft", { at: { start: 0, end: 0 } });
			await saving.page.user.click(prompt);
			await saving.page.user.keyboard("{Control>}s{/Control}");
			await waitFor(() => assert.equal(offsetText(actionsC.current!.getValue()), ""));
			await saving.page.screen.findByText(/restores after your next message is sent/i);
			assert.equal(saving.page.screen.queryByText(/click Restore or use the restore shortcut/i), null);
			assert.deepEqual(saving.page.errors, []);
		} finally {
			await saving.page.close(ctx);
		}
	},
);
