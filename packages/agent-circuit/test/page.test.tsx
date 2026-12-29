import assert from "node:assert/strict";
import { test } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as ctx,
	epochOf,
	type JsonValue,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind, type ConversationInfo, ROOT_MAIN, type SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandIn,
	type StandInValue,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
	OpenConversationProvider,
	type SessionPart,
	SessionParts,
	type SessionSide,
	SessionSideProvider,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { configure, fireEvent, waitFor } from "@testing-library/dom";
import type { ReactNode } from "react";
import { chipInterior, dieGeometry, dieTokenBaseline, dieTokenFontSize, truncateLabel } from "../chip.tsx";
import { CircuitCommands, CircuitHeaderButton, CircuitPane, OpenCircuit, StatePanel } from "../circuit-pane.tsx";
import type { CircuitSnapshot } from "../contract.ts";
import { SessionCircuitMetrics } from "../contract.ts";
import { computeCircuitLayout } from "../layout.ts";
import { formatTokens } from "../model.ts";
import { CircuitPaneToken } from "../pane-token.ts";
import webFacet from "../web.tsx";

configure({ asyncUtilTimeout: 8_000 });

const SESSION = ids.session("session-circuit-page");
const PI = ids.workspace("pi-root");
const AGENT_THING = ids.thing("session-agent-thing", AgentKind);

function info(key: string, patch: Partial<ConversationInfo> = {}): ConversationInfo {
	return {
		conversation: key as ConversationKey,
		name: key === "1" ? "main-thread" : `conv-${key}`,
		model: null,
		location: null,
		run: { kind: "idle" },
		lastActivityAt: epochOf(1_700_000_000_000),
		...patch,
	};
}

function sub(key: string, name: string, patch: Partial<SubagentRow> = {}): SubagentRow {
	return {
		conversation: key as ConversationKey,
		name,
		model: null,
		location: null,
		run: { kind: "idle" },
		lastActivityAt: epochOf(1_700_000_000_100),
		forked: false,
		...patch,
	};
}

type AgentSeed = {
	main: ConversationKey | null;
	conversations: ConversationInfo[];
	subagents: SubagentRow[];
	archived: SubagentRow[];
};

function agentStandIn(seed: AgentSeed): StandIn {
	return standIn(AgentKind, ({ self }) => {
		const list = <T,>(items: T[]) =>
			standInValue({ rows: items, moreAfter: false } as unknown as JsonValue).watch(self);
		return {
			main: standInValue(seed.main as unknown as JsonValue).watch(self),
			model: standInValue(null).watch(self),
			location: standInValue(null).watch(self),
			conversations: list(seed.conversations),
			settings: list([] as never[]),
			subagents: list(seed.subagents),
			archivedSubagents: list(seed.archived),
			setModel: async () => null,
			moveLocation: async () => null,
			setCompaction: async () => null,
			setMain: async () => null,
			addAgent: async () => null,
			setTools: async () => null,
			archiveAgent: async () => null,
		} as never;
	});
}

function metricsStandIn(metrics: StandInValue<CircuitSnapshot | null>, admitRead = true): StandIn {
	return {
		session: SESSION,
		serve(host) {
			host.serve(
				SessionCircuitMetrics,
				(_params, _principal, _admitted, self) => ({
					metrics: () => metrics.watch(self),
				}),
				{
					admit: () => {
						const granted: "read"[] = admitRead ? ["read"] : [];
						return constant(allow({ granted }));
					},
				},
			);
		},
	};
}

function RegistryProbe({ onParts }: { readonly onParts: (parts: readonly SessionPart[]) => void }): null {
	const parts = useRegistry(SessionParts);
	if (parts !== undefined) onParts(parts as readonly SessionPart[]);
	return null;
}

async function openPageWith(options: {
	agent: AgentSeed;
	metrics: StandInValue<CircuitSnapshot | null>;
	admitMetricsRead?: boolean;
}): Promise<{ page: PageStandIns }> {
	const page = await pageStandIns(
		{
			language: "en",
			sizes: [{ selector: "[data-circuit-pane]", width: 560, height: 800 }],
			tree: {
				workspace: PI,
				kind: ids.kind("pi.workspace"),
				name: "Pi",
				children: [
					{
						workspace: SESSION as unknown as SessionId,
						kind: ids.kind("pi.sessions.session"),
						name: "Circuit Session",
						things: [
							{
								thing: AGENT_THING,
								kind: AgentKind.name,
								name: "Agent",
								ticks: ["read"],
							},
						],
					},
				],
			},
			serve: [agentStandIn(options.agent), metricsStandIn(options.metrics, options.admitMetricsRead ?? true)],
			builtIns: ["preferences", "transcript"],
			facets: [{ name: "ruter.agent-circuit", facet: webFacet }],
		},
		ctx,
	);
	return { page };
}

function renderPane(
	page: PageStandIns,
	openConversation?: (conversation: ConversationKey) => void,
	wrapper?: (node: ReactNode) => ReactNode,
): void {
	const pane = (
		<CircuitPane
			conversation={ROOT_MAIN}
			route={{ value: undefined, go() {}, replace() {} } as never}
			session={SESSION}
		/>
	);
	const withOpen =
		openConversation !== undefined ? (
			<OpenConversationProvider value={openConversation}>{pane}</OpenConversationProvider>
		) : (
			pane
		);
	page.render(wrapper ? wrapper(withOpen) : withOpen);
}

async function waitForSchematic(): Promise<void> {
	await waitFor(() => assert.ok(document.querySelector("[data-schematic]")));
}

test("rich session: registrations, schematic chips/ticks/tokens/totals, click/hover/focus, archived filter and zh-Hans", async () => {
	const active = [
		sub("10", "deep-research-agent", { run: { kind: "busy" } }),
		sub("3", "qa-reviewer", { run: { kind: "failed", reason: "boom" }, forked: true }),
		sub("11", "stopped-worker", { run: { kind: "stopped", reason: "stop" } }),
	];
	const archived = [sub("2", "old-explorer"), sub("20", "old-builder")];
	const metrics = standInValue<CircuitSnapshot | null>({
		main: ROOT_MAIN,
		rows: [
			{ conversation: ROOT_MAIN, tokens: 50_000, spawnTime: epochOf(1_700_000_000_000) },
			{ conversation: "2" as ConversationKey, tokens: 1_000, spawnTime: epochOf(1_700_000_000_010) },
			{ conversation: "3" as ConversationKey, tokens: 14_200, spawnTime: epochOf(1_700_000_000_020) },
			{ conversation: "10" as ConversationKey, tokens: 136_800, spawnTime: epochOf(1_700_000_000_030) },
			{ conversation: "20" as ConversationKey, tokens: 5_000, spawnTime: epochOf(1_700_000_000_040) },
			{ conversation: "11" as ConversationKey, tokens: 0, spawnTime: epochOf(1_700_000_000_050) },
		],
	});
	const seed: AgentSeed = {
		main: ROOT_MAIN,
		conversations: [info("1"), ...active.map((s) => info(String(s.conversation), { run: s.run }))],
		subagents: active,
		archived,
	};

	const { page } = await openPageWith({ agent: seed, metrics });
	try {
		// 1. Verify SessionParts registration from the web facet.
		let parts: readonly SessionPart[] = [];
		page.render(
			<RegistryProbe
				onParts={(next) => {
					parts = next;
				}}
			/>,
		);
		await waitFor(() => assert.ok(parts.length >= 2));
		const sideEntry = parts.find((p) => p.slot === "side" && p.part === CircuitPaneToken.part);
		assert.ok(sideEntry && sideEntry.slot === "side");
		assert.equal(sideEntry.placement, "beside");
		assert.equal(sideEntry.tabs, "one");
		assert.equal(sideEntry.opens, "menu");
		assert.equal(sideEntry.keepMounted, false);
		assert.equal(typeof sideEntry.commands, "function");
		assert.ok(parts.some((p) => p.slot === "header" && p.component === CircuitHeaderButton));

		// 2. Render with an opener and assert blueprint structure.
		const opened: ConversationKey[] = [];
		renderPane(page, (conversation) => opened.push(conversation));
		await waitForSchematic();

		assert.ok(document.body.textContent?.includes("PI ROAM // SESSION AGENT SCHEMATIC"));
		const chips = [...document.querySelectorAll<SVGGElement>("[data-chip]")];
		assert.equal(chips.length, 5, "archived subagents included by default");

		// Numeric key order 2, 3, 10, 11, 20 -> ordinals 1..5.
		const chip2 = document.querySelector('[data-chip="2"]')!;
		assert.equal(chip2.getAttribute("data-ordinal"), "1");
		const tick3 = document.querySelector('[data-bus-tick="3"]')!;
		assert.equal(tick3.textContent, "[T2]");
		const tick10 = document.querySelector('[data-bus-tick="10"]')!;
		assert.equal(tick10.textContent, "[T3]");

		// Formatted tokens live as pure numerals inside each central die (never CORE_DIE or a header TOKENS line).
		assert.ok(document.body.textContent?.includes("136.8K"));
		assert.ok(document.body.textContent?.includes("14.2K"));
		assert.ok(document.body.textContent?.includes("50K"));
		const schematicText = document.querySelector("[data-schematic]")?.textContent ?? "";
		assert.ok(!schematicText.includes("CORE_DIE"), "CORE_DIE label no longer rendered");
		const dieTokenText = (key: string) =>
			document.querySelector(`[data-chip="${key}"] [data-chip-tokens]`)?.textContent;
		assert.equal(dieTokenText("10"), "136.8K");
		assert.equal(dieTokenText("3"), "14.2K");
		assert.equal(dieTokenText("11"), "0");
		for (const el of document.querySelectorAll("[data-chip] [data-chip-tokens]")) {
			assert.ok(!el.textContent?.includes("TOKENS"), "die token numeral has no TOKENS suffix");
			assert.ok(el.getAttribute("clip-path"), "die token numeral carries an SVG clipPath");
		}

		// Visible chip labels (not just <title> tooltips) and true 45° / 90° micro-traces inside chips.
		const chip10Text = chip10VisibleText("10");
		assert.ok(chip10Text.includes("deep-research-agent"), chip10Text);
		assert.ok(chip10Text.includes("136.8K"), chip10Text);
		assert.ok(chip10Text.includes("RUNNING"), chip10Text);
		assert.ok(!chip10Text.includes("CORE_DIE"), chip10Text);
		assert.ok(!chip10Text.includes("TOKENS"), chip10Text);
		assert.ok(
			document.querySelector('[data-chip="10"]')?.getAttribute("aria-label")?.includes("tokens"),
			"aria-label retains token unit context",
		);
		assert.ok(document.querySelector('[data-chip="10"] title')?.textContent?.includes("136.8K TOKENS"));
		const dieFont10 = Number(
			document.querySelector('[data-chip="10"] [data-chip-tokens]')?.getAttribute("font-size"),
		);
		const dieFont3 = Number(document.querySelector('[data-chip="3"] [data-chip-tokens]')?.getAttribute("font-size"));
		assert.ok(dieFont10 > dieFont3, `larger chip token font ${dieFont10} > smaller ${dieFont3}`);
		assertMicroTraces45("10");
		// Session-relative sizing: 136.8K agent renders a visibly larger IC package than 14.2K agent.
		const chipBodySize = (key: string) => {
			const body = document.querySelector(`[data-chip="${key}"] rect[class*="chipBody"]`);
			assert.ok(body);
			return { width: Number(body.getAttribute("width")), height: Number(body.getAttribute("height")) };
		};
		const bigChip = chipBodySize("10");
		const smallChip = chipBodySize("3");
		assert.ok(bigChip.width > smallChip.width * 1.3, `width ${bigChip.width} vs ${smallChip.width}`);
		assert.ok(bigChip.height > smallChip.height * 1.4, `height ${bigChip.height} vs ${smallChip.height}`);
		assert.equal(truncateLabel("🚀🚀🚀abc", 2), "🚀…");
		assert.equal(
			/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(truncateLabel("👩‍🚀abc", 2)),
			false,
		);
		for (const textNode of document.querySelectorAll("[data-chip-name]")) {
			assert.ok(textNode.getAttribute("clip-path"), "chip names carry an SVG clipPath");
		}

		// Pulse overlays are exact trace paths (no offset-path or radius-less circles).
		assert.ok(document.querySelector('[data-pulse="bus"]')?.tagName === "path");
		const spawnPulse = document.querySelector('[data-pulse="spawn"][data-for="10"]')!;
		assert.equal(
			spawnPulse.getAttribute("d"),
			document.querySelector('[data-trace="spawn"][data-for="10"]')?.getAttribute("d"),
		);
		const returnPulse = document.querySelector('[data-pulse="return"][data-for="10"]')!;
		assert.notEqual(spawnPulse.getAttribute("d"), returnPulse.getAttribute("d"));
		assert.ok((spawnPulse.getAttribute("style") ?? "").includes("animation-delay"));
		assert.equal(document.querySelectorAll('[data-trace-draw="spawn"]').length, 5);
		assert.ok(
			[...document.querySelectorAll("[data-trace-draw]")].every((el) => el.getAttribute("pathLength") === "1"),
		);
		assert.equal(document.querySelectorAll("[data-trace-draw]").length, 10);

		// Legend HTML status labels carry distinct status colors.
		const okLegend = document.querySelector('[data-legend-status="ok"]')!;
		const runLegend = document.querySelector('[data-legend-status="running"]')!;
		const failLegend = document.querySelector('[data-legend-status="failed"]')!;
		const colors = [okLegend, runLegend, failLegend].map((el) => getComputedStyle(el).color);
		assert.ok(
			colors.every((c) => c.length > 0),
			`computed legend colors: ${colors.join(", ")}`,
		);
		assert.ok(new Set(colors).size === 3, `legend status colors are distinct: ${colors.join(", ")}`);

		// Tab order: MAIN first, then branches in ascending ordinal order.
		const focusables = [...document.querySelectorAll("[data-schematic] [tabindex='0']")];
		assert.equal(focusables[0]?.hasAttribute("data-main-chip"), true);
		const domOrdinals = focusables.slice(1).map((el) => Number(el.getAttribute("data-ordinal")));
		assert.deepEqual(
			domOrdinals,
			[...domOrdinals].sort((a, b) => a - b),
		);
		assert.equal(document.querySelector('[data-chip="10"]')?.getAttribute("data-status"), "running");
		assert.equal(document.querySelector('[data-chip="3"]')?.getAttribute("data-status"), "failed");
		assert.equal(document.querySelector('[data-chip="11"]')?.getAttribute("data-status"), "stopped");
		assert.ok(document.body.textContent?.includes("● STOPPED"));
		assert.ok(document.querySelectorAll('[data-trace="spawn"]').length === 5);
		assert.ok(document.querySelectorAll('[data-trace="return"]').length === 5);
		assert.equal(document.querySelectorAll("[data-pins]").length >= 6, true);

		// Legend & full session totals (50,000 + 1,000 + 14,200 + 136,800 + 5,000 = 207,000 -> 207K).
		const totalEl = document.querySelector("[data-total-tokens]")!;
		assert.equal(totalEl.getAttribute("data-total-tokens"), "207000");
		assert.equal(totalEl.textContent, formatTokens(207_000));
		assert.equal(document.querySelector("[data-subagent-count]")?.getAttribute("data-subagent-count"), "5");
		// 3. Click subagent and MAIN -> exact conversation keys opened.
		const target10 = document.querySelector('[data-chip="10"]')!;
		await page.user.click(target10);
		assert.deepEqual(opened, ["10"]);
		const mainChip = document.querySelector("[data-main-chip]")!;
		await page.user.click(mainChip);
		assert.deepEqual(opened, ["10", ROOT_MAIN]);

		// Keyboard Enter also opens.
		fireEvent.keyDown(target10, { key: "Enter" });
		assert.deepEqual(opened, ["10", ROOT_MAIN, "10"]);
		// 4. Hover highlights linked branch AND MAIN; focus state stays independent of hover state.
		await page.user.hover(target10);
		assert.equal(target10.getAttribute("data-highlighted"), "true");
		assert.equal(mainChip.getAttribute("data-highlighted"), "true", "linked subagent also highlights MAIN");
		assert.equal(document.querySelector("[data-schematic]")?.getAttribute("data-has-highlight"), "true");
		assert.equal(document.querySelector('[data-branch="3"]')?.getAttribute("data-dimmed"), "true");
		assert.equal(document.querySelector('[data-branch="3"] [data-chip="3"]')?.getAttribute("data-dimmed"), "true");
		assert.equal(
			document.querySelector("[data-main-bus]")?.parentElement?.getAttribute("data-bus-highlighted") ??
				document.querySelector("[data-schematic]")?.getAttribute("data-bus-highlighted"),
			"true",
		);
		await page.user.unhover(target10);
		assert.equal(target10.getAttribute("data-highlighted"), null);

		// Independent hover and focus: hovered wins, and unhovering reveals the still-focused key.
		const target3 = document.querySelector('[data-chip="3"]')!;
		fireEvent.focusIn(target3);
		await page.user.hover(target10);
		await waitFor(() => assert.equal(target10.getAttribute("data-highlighted"), "true"));
		await page.user.unhover(target10);
		await waitFor(() => assert.equal(target3.getAttribute("data-highlighted"), "true"));
		assert.equal(target3.getAttribute("data-highlighted"), "true");
		fireEvent.focusOut(target3);
		await waitFor(() => assert.equal(target3.getAttribute("data-highlighted"), null));
		fireEvent.focusIn(target10);
		await waitFor(() => assert.equal(target10.getAttribute("data-highlighted"), "true"));
		fireEvent.focusOut(target10);
		await waitFor(() => assert.equal(target10.getAttribute("data-highlighted"), null));
		await page.user.hover(mainChip);
		await waitFor(() => assert.equal(mainChip.getAttribute("data-highlighted"), "true"));
		assert.equal(document.querySelector('[data-chip="3"]')?.getAttribute("data-dimmed"), "true");
		await page.user.unhover(mainChip);
		await waitFor(() => assert.equal(mainChip.getAttribute("data-highlighted"), null));
		// 5. Archived toggle: hides archived, preserves [Tn] ordinals and full token totals.
		const toggle = document.querySelector("[data-archived-toggle]")!;
		assert.ok(toggle.textContent?.includes("Hide archived (2)"));
		await page.user.click(toggle);
		await waitFor(() => assert.equal(document.querySelector('[data-chip="2"]'), null));
		assert.equal(document.querySelectorAll("[data-chip]").length, 3);
		assert.equal(document.querySelector('[data-chip="3"]')?.getAttribute("data-ordinal"), "2");
		assert.equal(document.querySelector('[data-bus-tick="3"]')?.textContent, "[T2]");
		assert.equal(document.querySelector('[data-bus-tick="10"]')?.textContent, "[T3]");
		assert.equal(document.querySelector("[data-total-tokens]")?.getAttribute("data-total-tokens"), "207000");
		await page.user.click(document.querySelector("[data-archived-toggle]")!);
		await waitFor(() => assert.ok(document.querySelector('[data-chip="2"]')));
		// 6. Live metrics update changes token count and total while keeping DOM node identity stable.
		const chipNodeBefore = document.querySelector('[data-chip="10"]')!;
		const drawNodeBefore = document.querySelector('[data-branch="10"] [data-trace-draw="spawn"]')!;
		metrics.set({
			main: ROOT_MAIN,
			rows: [
				{ conversation: ROOT_MAIN, tokens: 60_000, spawnTime: epochOf(1) },
				{ conversation: "2" as ConversationKey, tokens: 1_000, spawnTime: epochOf(2) },
				{ conversation: "3" as ConversationKey, tokens: 14_200, spawnTime: epochOf(3) },
				{ conversation: "10" as ConversationKey, tokens: 1_250_000, spawnTime: epochOf(4) },
				{ conversation: "20" as ConversationKey, tokens: 5_000, spawnTime: epochOf(5) },
				{ conversation: "11" as ConversationKey, tokens: 0, spawnTime: epochOf(6) },
			],
		});
		await waitFor(() => assert.equal(dieTokenText("10"), "1.25M"));
		assert.equal(
			document.querySelector('[data-chip="10"]'),
			chipNodeBefore,
			"chip DOM node identity stable across metrics",
		);
		assert.equal(
			document.querySelector('[data-branch="10"] [data-trace-draw="spawn"]'),
			drawNodeBefore,
			"entrance draw path not remounted",
		);
		// 7. Simplified Chinese catalog renders.
		page.behavior.setLanguage("zh-Hans");
		await waitFor(() => assert.ok(document.body.textContent?.includes("图例 LEGEND")));
		assert.ok(document.body.textContent?.includes("会话指标 METRICS"));
		assert.ok(document.querySelector("[data-archived-toggle]")?.textContent?.includes("隐藏已归档"));
		page.behavior.setLanguage("en");
		await waitFor(() =>
			assert.equal(document.querySelector("[data-legend]")?.firstElementChild?.textContent, "LEGEND"),
		);

		// 8. CircuitCommands renders null and OpenCircuit command metadata is well-formed.
		assert.equal(typeof (sideEntry.slot === "side" ? sideEntry.commands : undefined), "function");
		page.render(<CircuitCommands open={() => {}} session={SESSION} conversation={ROOT_MAIN} />);
		assert.ok(OpenCircuit.id.endsWith(".open-circuit"));
		assert.ok(OpenCircuit.title);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

test("empty session, read-only click notice, header button and loading panel", async () => {
	const metrics = standInValue<CircuitSnapshot | null>({
		main: ROOT_MAIN,
		rows: [{ conversation: ROOT_MAIN, tokens: 0, spawnTime: null }],
	});
	const { page } = await openPageWith({
		agent: { main: ROOT_MAIN, conversations: [info("1")], subagents: [], archived: [] },
		metrics,
	});
	try {
		renderPane(page, undefined);
		await waitForSchematic();
		assert.ok(document.querySelector('[data-empty-note="empty"]'));
		assert.ok(document.body.textContent?.includes("No subagents spawned yet"));
		assert.equal(document.querySelectorAll("[data-chip]").length, 0);
		assert.ok(document.querySelector("[data-main-chip]"));

		// No OpenConversationProvider: clicking MAIN gives the read-only notice, no throw.
		await page.user.click(document.querySelector("[data-main-chip]")!);
		await waitFor(() => assert.ok(document.querySelector("[data-readonly-notice]")));
		assert.ok(document.body.textContent?.includes("Conversation opening is not available in this view"));
		page.behavior.setLanguage("zh-Hans");
		await waitFor(() =>
			assert.ok(document.querySelector("[data-readonly-notice]")?.textContent?.includes("当前视图不支持打开会话")),
		);
		page.behavior.setLanguage("en");
		await waitFor(() =>
			assert.ok(
				document
					.querySelector("[data-readonly-notice]")
					?.textContent?.includes("Conversation opening is not available"),
			),
		);

		// Loading state panel.
		page.render(<StatePanel kind="loading" />);
		await waitFor(() => assert.ok(document.querySelector('[data-circuit-state="loading"]')));
		assert.ok(document.body.textContent?.includes("Reading circuit telemetry…"));

		// Header button: renders only inside SessionSideProvider and opens CircuitPaneToken.
		page.render(<CircuitHeaderButton session={SESSION} conversation={ROOT_MAIN} />);
		await waitFor(() => assert.equal(document.querySelector("[data-circuit-header-button]"), null));

		const opens: unknown[] = [];
		const side: SessionSide = {
			area: "area-1",
			open: ((...args: unknown[]) => {
				opens.push(args);
			}) as SessionSide["open"],
		};
		page.render(
			<SessionSideProvider value={side}>
				<CircuitHeaderButton session={SESSION} conversation={ROOT_MAIN} />
			</SessionSideProvider>,
		);
		await waitFor(() => assert.ok(document.querySelector("[data-circuit-header-button]")));
		const button = document.querySelector("[data-circuit-header-button]") as HTMLElement;
		await page.user.click(button);
		assert.equal(opens.length, 1);
		assert.deepEqual(opens[0], [CircuitPaneToken]);

		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

test("all-archived hidden state keeps totals and explains empty visible bus", async () => {
	const metrics = standInValue<CircuitSnapshot | null>({
		main: ROOT_MAIN,
		rows: [
			{ conversation: ROOT_MAIN, tokens: 1200, spawnTime: epochOf(1) },
			{ conversation: "2" as ConversationKey, tokens: 800, spawnTime: epochOf(2) },
		],
	});
	const { page } = await openPageWith({
		agent: {
			main: ROOT_MAIN,
			conversations: [info("1")],
			subagents: [],
			archived: [sub("2", "arch-only")],
		},
		metrics,
	});
	try {
		renderPane(page, () => {});
		await waitForSchematic();
		assert.ok(document.querySelector('[data-chip="2"]'));
		await page.user.click(document.querySelector("[data-archived-toggle]")!);
		await waitFor(() => assert.ok(document.querySelector('[data-empty-note="allArchived"]')));
		assert.ok(document.body.textContent?.includes("All subagents are archived and hidden"));
		assert.equal(document.querySelector("[data-total-tokens]")?.getAttribute("data-total-tokens"), "2000");
	} finally {
		await page.close(ctx);
	}
});

test("metrics failure after/with ready agentHold keeps topology and shows banner plus dashes", async () => {
	const metrics = standInValue<CircuitSnapshot | null>({
		main: ROOT_MAIN,
		rows: [{ conversation: ROOT_MAIN, tokens: 50_000, spawnTime: epochOf(1) }],
	});
	const failPage = await openPageWith({
		agent: {
			main: ROOT_MAIN,
			conversations: [info("1")],
			subagents: [sub("2", "worker-two")],
			archived: [],
		},
		metrics,
	});
	try {
		failPage.page.behavior.failHolds(SessionCircuitMetrics, "circuit telemetry exploded");
		renderPane(failPage.page, () => {});
		await waitForSchematic();
		// Both holds settle: agentHold ready -> schematic stays; metricsHold failed -> banner + dashes, never 0.
		await waitFor(() => assert.ok(document.querySelector('[data-metrics-banner="failed"]')));
		assert.equal(document.querySelector("[data-circuit-state]"), null);
		const banner = document.querySelector('[data-metrics-banner="failed"]')!;
		assert.ok(banner.textContent?.includes("Failed to load token metrics"));
		assert.ok(banner.textContent?.includes("circuit telemetry exploded"));
		assert.equal(document.querySelector("[data-total-tokens]")?.textContent, "—");
		assert.equal(document.querySelector("[data-total-tokens]")?.getAttribute("data-total-tokens"), "unknown");
		const mainChip = document.querySelector("[data-main-chip]")!;
		assert.ok(mainChip.textContent?.includes("—"));
		assert.equal(mainChip.getAttribute("data-status"), "ok");
		assert.ok(document.querySelector('[data-chip="2"]'));
	} finally {
		await failPage.page.close(ctx);
	}

	// Unavailable metrics hold renders the localized unavailable banner with the topology still live.
	const unavailMetricsPage = await openPageWith({
		agent: { main: ROOT_MAIN, conversations: [info("1")], subagents: [], archived: [] },
		metrics,
		admitMetricsRead: false,
	});
	try {
		renderPane(unavailMetricsPage.page, () => {});
		await waitForSchematic();
		await waitFor(() => assert.ok(document.querySelector('[data-metrics-banner="unavailable"]')));
		assert.ok(
			document
				.querySelector('[data-metrics-banner="unavailable"]')
				?.textContent?.includes("Token metrics unavailable"),
		);
		assert.equal(document.querySelector("[data-total-tokens]")?.textContent, "—");
	} finally {
		await unavailMetricsPage.page.close(ctx);
	}

	// Revoked ticks on AgentKind -> unavailable state (agent topology genuinely unavailable).
	const unavailPage = await openPageWith({
		agent: { main: ROOT_MAIN, conversations: [info("1")], subagents: [], archived: [] },
		metrics: standInValue<CircuitSnapshot | null>({ main: ROOT_MAIN, rows: [] }),
	});
	try {
		renderPane(unavailPage.page, () => {});
		await waitForSchematic();
		unavailPage.page.behavior.setTicks(AGENT_THING, []);
		await waitFor(() =>
			assert.equal(
				document.querySelector("[data-circuit-state]")?.getAttribute("data-circuit-state"),
				"unavailable",
			),
		);
	} finally {
		await unavailPage.page.close(ctx);
	}
});

test("subagent central die renders pure token values and token-scaled numeral sizes", async () => {
	const metrics = standInValue<CircuitSnapshot | null>({
		main: ROOT_MAIN,
		rows: [
			{ conversation: ROOT_MAIN, tokens: 90_000, spawnTime: epochOf(1) },
			{ conversation: "2" as ConversationKey, tokens: 842, spawnTime: epochOf(2) },
			{ conversation: "3" as ConversationKey, tokens: 4_190_000, spawnTime: epochOf(3) },
			{ conversation: "4" as ConversationKey, tokens: 500_000, spawnTime: epochOf(4) },
			{ conversation: "5" as ConversationKey, tokens: 136_800, spawnTime: epochOf(5) },
			// conversation "6" intentionally has no metrics row -> unknown token count (—).
		],
	});
	const active = [
		sub("2", "tiny-worker"),
		sub("3", "mega-worker"),
		sub("4", "mid-worker-a"),
		sub("5", "mid-worker-b"),
		sub("6", "unknown-worker"),
	];
	const { page } = await openPageWith({
		agent: {
			main: ROOT_MAIN,
			conversations: active.map((s) => info(String(s.conversation))),
			subagents: active,
			archived: [],
		},
		metrics,
	});
	try {
		renderPane(page, () => {});
		await waitForSchematic();
		const dieText = (key: string) => {
			const el = document.querySelector(`[data-chip="${key}"] [data-chip-tokens]`);
			assert.ok(el, `die token element for chip ${key}`);
			return el;
		};
		assert.equal(dieText("2").textContent, "842");
		assert.equal(dieText("3").textContent, "4.19M");
		assert.equal(dieText("4").textContent, "500K");
		assert.equal(dieText("5").textContent, "136.8K");
		assert.equal(dieText("6").textContent, "—");
		const fontOf = (key: string) => Number(dieText(key).getAttribute("font-size"));
		assert.ok(
			fontOf("3") > fontOf("4") && fontOf("4") > fontOf("5") && fontOf("5") > fontOf("2"),
			`die font sizes scale with token usage: 4.19M=${fontOf("3")}, 500K=${fontOf("4")}, 136.8K=${fontOf("5")}, 842=${fontOf("2")}`,
		);
		for (const key of ["2", "3", "4", "5", "6"]) {
			assert.ok(!chip10VisibleText(key).includes("CORE_DIE"));
			assert.ok(!chip10VisibleText(key).includes("TOKENS"));
			assert.ok(dieText(key).closest(`[data-chip="${key}"]`) !== null);
		}
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

test("chip interior and central token die geometry have zero text/die overlap from 84×74 through 228×200", () => {
	const glyphBox = (baseline: number, fontSize: number) => ({
		top: baseline - fontSize,
		bottom: baseline + fontSize * 0.25,
	});
	const boxesOverlap = (a: { top: number; bottom: number }, b: { top: number; bottom: number }) =>
		a.top < b.bottom - 1e-9 && b.top < a.bottom - 1e-9;

	let minChipTraceCount = 0;
	let largeChipTraceCount = 0;
	let minChipDieFont = 0;
	let midChipDieFont = 0;
	let largeChipDieFont = 0;
	for (const width of [84, 88, 100, 120, 130, 140, 164, 189, 200, 228]) {
		let prevDieArea = -1;
		for (let height = 74; height <= 200; height += 1) {
			const rect = { x: 10, y: 20, width, height };
			const interior = chipInterior(rect);
			const { die, traces, vias } = dieGeometry(rect);

			assert.ok(die.height >= 16, `die height ${die.height} at ${width}x${height}`);
			const dieArea = die.width * die.height;
			assert.ok(dieArea >= prevDieArea - 1e-6, `die area shrank at ${width}x${height}`);
			prevDieArea = dieArea;

			const title = glyphBox(interior.titleY, interior.titleFont);
			const name = glyphBox(interior.nameY, interior.nameFont);
			const status = glyphBox(interior.bottomTextY, interior.statusFont);
			const tokenFont = dieTokenFontSize(die, "136.8K");
			const dieToken = glyphBox(dieTokenBaseline(die, tokenFont), tokenFont);

			assert.equal(boxesOverlap(title, name), false, `title/name overlap at ${width}x${height}`);
			assert.equal(boxesOverlap(name, status), false, `name/status overlap at ${width}x${height}`);
			assert.equal(boxesOverlap(name, dieToken), false, `name/dieTokens overlap at ${width}x${height}`);
			assert.equal(boxesOverlap(dieToken, status), false, `dieTokens/status overlap at ${width}x${height}`);

			// Name glyph box fits its clip rect; die token glyph box fits both die bounds and width budget.
			assert.ok(
				name.top >= interior.nameClip.y - 1e-6 &&
					name.bottom <= interior.nameClip.y + interior.nameClip.height + 1e-6,
				"name clip contains glyph",
			);
			assert.ok(interior.nameClip.y >= rect.y + 3);
			assert.ok(
				dieToken.top >= die.y + 1e-6 && dieToken.bottom <= die.y + die.height - 1e-6,
				`die token glyph vertically inside die at ${width}x${height}`,
			);
			assert.ok(tokenFont * 6 * 0.68 <= die.width - 6 + 1e-6, "die token width budget fits inside die");
			// Even a 7–8 char numeral never exceeds die width once the width cap engages.
			for (const sample of ["4.19M", "12.34M", "—", "842"]) {
				const f = dieTokenFontSize(die, sample);
				const b = glyphBox(dieTokenBaseline(die, f), f);
				assert.ok(b.top >= die.y - 1e-6 && b.bottom <= die.y + die.height + 1e-6);
				assert.ok(f * sample.length * 0.68 <= die.width + 1e-6, `width cap holds for ${sample}`);
			}
			assert.ok(status.bottom <= rect.y + height - 2, `status stays above bottom border at ${width}x${height}`);
			// LED halo stays below inner top border and above name glyphs.
			assert.ok(interior.ledY - interior.ledRadius >= rect.y + 3);
			assert.ok(interior.ledY + interior.ledRadius < name.top, `LED clear of name at ${width}x${height}`);

			// Die body sits strictly between name text and status text.
			assert.ok(die.y >= name.bottom, `die top below name at ${width}x${height}`);
			assert.ok(die.y + die.height < status.top, `die bottom above status at ${width}x${height}`);

			// Every micro-trace vertex and via stays inside the chip body and clear of text bands.
			const dieBandTop = name.bottom;
			const dieBandBottom = status.top;
			assert.ok(die.y + die.height <= dieBandBottom - 3);
			for (const trace of traces) {
				const nums = trace.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
				for (let i = 0; i + 1 < nums.length; i += 2) {
					const x = nums[i]!;
					const y = nums[i + 1]!;
					assert.ok(x >= rect.x + 3 && x <= rect.x + rect.width - 3, `trace x inside chip: ${trace}`);
					assert.ok(y > dieBandTop && y < dieBandBottom, `trace y clear of text at ${width}x${height}`);
					if (i >= 2) {
						const dx = Math.abs(x - nums[i - 2]!);
						const dy = Math.abs(y - nums[i - 1]!);
						const ok = (dx === 0 && dy > 0) || (dy === 0 && dx > 0) || Math.abs(dx - dy) < 0.011;
						assert.ok(ok, `trace segment 45/90: ${trace} (${dx},${dy})`);
					}
				}
			}
			for (const via of vias) {
				assert.ok(via.y - 1 > dieBandTop && via.y + 1 < dieBandBottom, `via clear of text at ${width}x${height}`);
			}

			if (width === 84 && height === 74) {
				minChipTraceCount = traces.length;
				minChipDieFont = tokenFont;
			}
			if (width === 130 && height === 120) midChipDieFont = tokenFont;
			if (width === 228 && height === 200) {
				largeChipTraceCount = traces.length;
				largeChipDieFont = tokenFont;
			}
		}
	}
	assert.ok(
		largeChipTraceCount > minChipTraceCount * 1.5,
		`larger die gets richer fanout: ${minChipTraceCount} -> ${largeChipTraceCount}`,
	);
	assert.ok(
		minChipDieFont >= 10 &&
			minChipDieFont < midChipDieFont &&
			midChipDieFont < largeChipDieFont &&
			largeChipDieFont >= 20 &&
			largeChipDieFont <= 24,
		`die token font scales small/medium/large: ${minChipDieFont} / ${midChipDieFont} / ${largeChipDieFont}`,
	);
});

test("die width and token font size are continuous and non-decreasing across chip width 84..228 (129 -> 130)", () => {
	let prevDieW = -1;
	let prevFont = -1;
	for (let width = 84; width <= 228; width++) {
		// Sweep fixed height and proportional chip size (both cross the legacy 129 -> 130 compact boundary).
		const proportionalHeight = 74 + ((width - 84) * (200 - 74)) / (228 - 84);
		for (const height of [120, proportionalHeight]) {
			const { die } = dieGeometry({ x: 10, y: 20, width, height });
			const font = dieTokenFontSize(die, "136.8K");
			if (height === 120) {
				assert.ok(
					die.width >= prevDieW - 1e-9,
					`die.width shrank at width ${width - 1} -> ${width}: ${prevDieW} -> ${die.width}`,
				);
				assert.ok(
					font >= prevFont - 1e-9,
					`dieTokenFontSize shrank at width ${width - 1} -> ${width}: ${prevFont} -> ${font}`,
				);
				prevDieW = die.width;
				prevFont = font;
			}
			if (width === 129 || width === 130) {
				assert.ok(die.width > 0 && font >= 6);
			}
		}
	}
	const at129 = dieGeometry({ x: 0, y: 0, width: 129, height: 120 }).die;
	const at130 = dieGeometry({ x: 0, y: 0, width: 130, height: 120 }).die;
	assert.ok(at130.width >= at129.width, `129 -> 130 die width never drops: ${at129.width} -> ${at130.width}`);
	assert.ok(
		dieTokenFontSize(at130, "136.8K") >= dieTokenFontSize(at129, "136.8K"),
		"129 -> 130 token font size never drops",
	);
});

test("token font size has no length inversion between 100K and 136.8K on a 280px layout", () => {
	const nodes = [100_000, 136_800].map((tokens, i) => ({
		id: `s:${i + 2}`,
		sessionId: SESSION,
		conversation: String(i + 2) as ConversationKey,
		role: "subagent" as const,
		name: `worker-${i + 1}`,
		spawnTime: 1_700_000_000_000 + i,
		tokens,
		status: "ok" as const,
		stopped: false,
		archived: false,
		forked: false,
		model: "test-model",
		ordinal: i + 1,
	}));
	const layout = computeCircuitLayout({ width: 280, subagents: nodes });
	const [p100K, p136K] = layout.placements;
	assert.ok(p100K && p136K);
	const die100K = dieGeometry(p100K.rect).die;
	const die136K = dieGeometry(p136K.rect).die;
	const font100K = dieTokenFontSize(die100K, formatTokens(100_000));
	const font136K = dieTokenFontSize(die136K, formatTokens(136_800));
	assert.equal(formatTokens(100_000), "100K");
	assert.equal(formatTokens(136_800), "136.8K");
	assert.ok(font136K >= font100K, `larger 136.8K chip font ${font136K} >= smaller 100K chip font ${font100K}`);

	// Even on an identical die, 1–6 char strings share one curve and 7+ char strings shrink gracefully.
	const largeDie = dieGeometry({ x: 0, y: 0, width: 228, height: 200 }).die;
	const f100K = dieTokenFontSize(largeDie, "100K");
	assert.equal(dieTokenFontSize(largeDie, "136.8K"), f100K);
	assert.equal(dieTokenFontSize(largeDie, "842"), f100K);
	assert.equal(dieTokenFontSize(largeDie, "99.9K"), f100K);
	const longFont = dieTokenFontSize(largeDie, "123.45M");
	assert.ok(longFont <= f100K);
	assert.ok(longFont * 7 * 0.68 <= largeDie.width - 6 + 1e-6, "7-char value still fits inside die width budget");
	const narrowDie = { x: 0, y: 0, width: 55, height: 80 };
	assert.ok(dieTokenFontSize(narrowDie, "123.45M") < dieTokenFontSize(narrowDie, "100K"));
});

function chip10VisibleText(conversation: string): string {
	const chip = document.querySelector(`[data-chip="${conversation}"]`);
	assert.ok(chip);
	// Exclude <title> tooltip text to assert on-screen SVG <text> labels only.
	const clone = chip.cloneNode(true) as SVGGElement;
	for (const title of clone.querySelectorAll("title")) title.remove();
	return clone.textContent ?? "";
}

function assertMicroTraces45(conversation: string): void {
	const paths = [...document.querySelectorAll(`[data-chip="${conversation}"] path`)];
	assert.ok(paths.length >= 6, "micro-traces rendered inside chip");
	for (const path of paths) {
		const d = path.getAttribute("d") ?? "";
		const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
		for (let i = 2; i + 1 < nums.length; i += 2) {
			const dx = Math.abs(nums[i]! - nums[i - 2]!);
			const dy = Math.abs(nums[i + 1]! - nums[i - 1]!);
			assert.ok(
				(dx === 0 && dy > 0) || (dy === 0 && dx > 0) || Math.abs(dx - dy) < 1e-6,
				`not 45/90: ${d} (${dx},${dy})`,
			);
		}
	}
}
