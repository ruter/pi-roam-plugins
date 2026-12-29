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
import { truncateLabel } from "../chip.tsx";
import { CircuitCommands, CircuitHeaderButton, CircuitPane, OpenCircuit, StatePanel } from "../circuit-pane.tsx";
import type { CircuitSnapshot } from "../contract.ts";
import { SessionCircuitMetrics } from "../contract.ts";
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

		// Formatted tokens, statuses and CORE_DIE geometry.
		assert.ok(document.body.textContent?.includes("136.8K"));
		assert.ok(document.body.textContent?.includes("14.2K"));
		assert.ok(document.body.textContent?.includes("50K"));
		assert.ok(document.body.textContent?.includes("CORE_DIE"));

		// Visible chip labels (not just <title> tooltips) and true 45° / 90° micro-traces inside chips.
		const chip10Text = chip10VisibleText("10");
		assert.ok(chip10Text.includes("deep-research-agent"), chip10Text);
		assert.ok(chip10Text.includes("136.8K"), chip10Text);
		assert.ok(chip10Text.includes("RUNNING"), chip10Text);
		assert.ok(chip10Text.includes("CORE_DIE"), chip10Text);
		assertMicroTraces45("10");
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
		await waitFor(() => assert.ok(document.body.textContent?.includes("1.25M")));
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
