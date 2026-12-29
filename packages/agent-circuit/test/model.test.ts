import assert from "node:assert/strict";
import { test } from "node:test";
import { epochOf, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationInfo, SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { CircuitSnapshot } from "../contract.ts";
import {
	buildCircuitModel,
	compareConversationKeys,
	compareSubagentNodes,
	formatTokens,
	mapRunStatus,
	resolveActiveKey,
	rowsOf,
} from "../model.ts";

const SESSION = ids.session("s-circuit");
const k = (value: string) => value as ConversationKey;

function conv(key: string, overrides: Partial<ConversationInfo> = {}): ConversationInfo {
	return {
		conversation: k(key),
		name: `c-${key}`,
		model: null,
		location: null,
		run: { kind: "idle" },
		lastActivityAt: epochOf(1_700_000_000_000),
		...overrides,
	};
}

function sub(key: string, name: string, overrides: Partial<SubagentRow> = {}): SubagentRow {
	return {
		conversation: k(key),
		name,
		model: null,
		location: null,
		run: { kind: "idle" },
		lastActivityAt: epochOf(1_700_000_000_100),
		forked: false,
		...overrides,
	};
}

test("mapRunStatus maps busy, starting idle, settled idle, failed and stopped distinctly", () => {
	assert.deepEqual(mapRunStatus({ kind: "busy" }, 123), { status: "running", stopped: false });
	assert.deepEqual(mapRunStatus({ kind: "idle" }, NO_TIME), { status: "running", stopped: false });
	assert.deepEqual(mapRunStatus({ kind: "idle" }, NO_TIME, { idleWithoutActivity: "ok" }), {
		status: "ok",
		stopped: false,
	});
	assert.deepEqual(mapRunStatus({ kind: "idle" }, 5_000), { status: "ok", stopped: false });
	assert.deepEqual(mapRunStatus({ kind: "failed" }, 5_000), { status: "failed", stopped: false });
	assert.deepEqual(mapRunStatus({ kind: "stopped" }, 5_000), { status: "failed", stopped: true });
});

test("formatTokens formats engineering counts and unknown dash", () => {
	assert.equal(formatTokens(null), "—");
	assert.equal(formatTokens(undefined), "—");
	assert.equal(formatTokens(0), "0");
	assert.equal(formatTokens(842), "842");
	assert.equal(formatTokens(14_200), "14.2K");
	assert.equal(formatTokens(136_800), "136.8K");
	assert.equal(formatTokens(1_250_000), "1.25M");
	assert.equal(formatTokens(10_000), "10K");
	assert.equal(formatTokens(-20), "0");
});

test("sorts known spawnTime entries first and null-spawnTime entries last by numeric key", () => {
	const model = buildCircuitModel({
		sessionId: SESSION,
		main: k("1"),
		subagents: [sub("100", "a"), sub("2", "b"), sub("10", "c")],
		metrics: {
			main: k("1"),
			rows: [
				{ conversation: k("2"), tokens: 10, spawnTime: null },
				{ conversation: k("10"), tokens: 20, spawnTime: epochOf(5000) },
				{ conversation: k("100"), tokens: 30, spawnTime: epochOf(1000) },
			],
		},
	});
	// Known timestamps: 100 (1000), 10 (5000); unknown last: 2 (null).
	assert.deepEqual(
		model.subagents.map((n) => n.conversation),
		[k("100"), k("10"), k("2")],
	);
	assert.deepEqual(
		model.subagents.map((n) => n.ordinal),
		[1, 2, 3],
	);
	assert.equal(compareConversationKeys("2", "10") < 0, true);
	assert.equal(compareConversationKeys("10", "100") < 0, true);
});

test("orders subagents by spawnTime when every one has a valid spawnTime, breaking ties by key", () => {
	const model = buildCircuitModel({
		sessionId: SESSION,
		subagents: [sub("2", "a"), sub("10", "b"), sub("3", "c")],
		metrics: {
			main: k("1"),
			rows: [
				{ conversation: k("2"), tokens: 1, spawnTime: epochOf(2000) },
				{ conversation: k("10"), tokens: 1, spawnTime: epochOf(1000) },
				{ conversation: k("3"), tokens: 1, spawnTime: epochOf(1000) },
			],
		},
	});
	// Spawn times: 10 (1000) and 3 (1000) tie -> numeric key 3 < 10; then 2 (2000).
	assert.deepEqual(
		model.subagents.map((n) => n.conversation),
		[k("3"), k("10"), k("2")],
	);
});

test("strict weak ordering: new spawnTime:null arrival never flips timestamp-ordered agents, and is transitive", () => {
	const keys = ["2", "3", "4", "10", "20", "100"];
	const timestamps: Array<number | null> = [null, 1000, 2000, 500, 1000, null];
	const items = keys.map((key, i) => ({
		conversation: k(key),
		spawnTime: timestamps[i]!,
	}));
	for (const a of items) {
		for (const b of items) {
			assert.ok(Math.sign(compareSubagentNodes(b, a)) === Math.sign(-compareSubagentNodes(a, b)));
			for (const c of items) {
				const ab = compareSubagentNodes(a, b);
				const bc = compareSubagentNodes(b, c);
				const ac = compareSubagentNodes(a, c);
				if (ab <= 0 && bc <= 0) assert.ok(ac <= 0, "transitivity of <=");
				if (ab === 0 && bc === 0) assert.equal(ac, 0, "transitivity of equivalence");
			}
		}
	}

	const baseInput = {
		sessionId: SESSION,
		main: k("1"),
		subagents: [sub("20", "a"), sub("10", "b"), sub("100", "c")],
		metrics: {
			main: k("1"),
			rows: [
				{ conversation: k("20"), tokens: 0, spawnTime: epochOf(500) },
				{ conversation: k("10"), tokens: 0, spawnTime: epochOf(100) },
				{ conversation: k("100"), tokens: 0, spawnTime: epochOf(300) },
			],
		},
	};
	const before = buildCircuitModel(baseInput);
	assert.deepEqual(
		before.subagents.map((n) => n.conversation),
		[k("10"), k("100"), k("20")],
	);

	// Brand-new subagent "4" has unknown spawnTime: existing order is preserved and "4" appends after them.
	const after = buildCircuitModel({
		...baseInput,
		subagents: [...baseInput.subagents, sub("4", "new")],
		metrics: {
			main: k("1"),
			rows: [...baseInput.metrics.rows, { conversation: k("4"), tokens: null, spawnTime: null }],
		},
	});
	assert.deepEqual(
		after.subagents.map((n) => n.conversation),
		[k("10"), k("100"), k("20"), k("4")],
	);
	assert.equal(after.subagents.at(-1)!.ordinal, 4);
});

test("assigns ordinals before archived filtering and preserves ordinals and full token totals", () => {
	const archived = sub("2", "archived-one");
	const input = {
		sessionId: SESSION,
		main: k("1"),
		conversations: { rows: [conv("1")], moreAfter: false },
		subagents: [sub("10", "ten"), sub("3", "three")],
		archivedSubagents: [archived],
		metrics: {
			main: k("1"),
			rows: [
				{ conversation: k("1"), tokens: 1000, spawnTime: epochOf(100) },
				{ conversation: k("2"), tokens: 2000, spawnTime: epochOf(200) },
				{ conversation: k("3"), tokens: 4000, spawnTime: null },
				{ conversation: k("10"), tokens: 8000, spawnTime: epochOf(400) },
			],
		} satisfies CircuitSnapshot,
	};

	const shown = buildCircuitModel({ ...input, showArchived: true });
	// Spawn order: known 2 (200), known 10 (400), then unknown 3 (null).
	assert.deepEqual(
		shown.subagents.map((n) => [n.conversation, n.ordinal, n.archived]),
		[
			[k("2"), 1, true],
			[k("10"), 2, false],
			[k("3"), 3, false],
		],
	);
	assert.equal(shown.hasArchived, true);
	assert.equal(shown.archivedCount, 1);
	assert.equal(shown.totalTokens, 15_000);

	const hidden = buildCircuitModel({ ...input, showArchived: false });
	assert.deepEqual(
		hidden.visible.map((n) => [n.conversation, n.ordinal]),
		[
			[k("10"), 2],
			[k("3"), 3],
		],
	);
	assert.equal(hidden.subagents.length, 3);
	assert.equal(hidden.subagentCount, 3);
	assert.equal(hidden.totalTokens, 15_000);
});

test("supports dynamic MAIN, deduplicates rows and joins status/model/metrics per conversation", () => {
	const dynMain = sub("9", "branch-nine", {
		run: { kind: "busy" },
		model: { provider: ids.thing("prov"), model: "claude-test", thinking: "high" } as never,
	});
	const model = buildCircuitModel({
		sessionId: SESSION,
		main: k("9"),
		conversations: [
			conv("1"),
			conv("9", { run: { kind: "busy" } }),
			conv("9", { run: { kind: "failed", reason: "boom" } }),
		],
		subagents: [dynMain, sub("5", "dup-active")],
		archivedSubagents: [sub("5", "dup-archived")],
		metrics: {
			main: k("9"),
			rows: [
				{ conversation: k("9"), tokens: 55_000, spawnTime: epochOf(50) },
				{ conversation: k("5"), tokens: 12_000, spawnTime: epochOf(60) },
			],
		},
	});
	assert.equal(model.main.conversation, k("9"));
	assert.equal(model.main.role, "main");
	assert.equal(model.main.tokens, 55_000);
	assert.equal(model.main.status, "running");
	assert.equal(
		model.subagents.some((n) => n.conversation === k("9")),
		false,
	);
	assert.equal(model.subagents.filter((n) => n.conversation === k("5")).length, 1);
	assert.equal(model.subagents[0]!.name, "dup-active");
	assert.equal(model.subagents[0]!.archived, false);
	assert.equal(model.subagents[0]!.tokens, 12_000);

	// Falls back to snapshot's main when AgentKind main is null.
	const fallbackMain = buildCircuitModel({
		sessionId: SESSION,
		main: null,
		metrics: { main: k("4"), rows: [{ conversation: k("4"), tokens: 7, spawnTime: null }] },
	});
	assert.equal(fallbackMain.main.conversation, k("4"));
});

test("MAIN idle with NO_TIME maps to ok (never running), fallbackMain prop is used, and unknown tokens yield null total", () => {
	const idleMain = buildCircuitModel({
		sessionId: SESSION,
		fallbackMain: k("7"),
		conversations: [conv("7", { run: { kind: "idle" }, lastActivityAt: NO_TIME })],
		subagents: [sub("2", "two"), sub("3", "three")],
	});
	assert.equal(idleMain.main.conversation, k("7"), "fallbackMain prop replaces hardcoded 1");
	assert.equal(idleMain.main.status, "ok");
	assert.equal(idleMain.main.stopped, false);
	assert.equal(idleMain.totalTokens, null, "unknown metrics never fake a 0 total");

	const partial = buildCircuitModel({
		sessionId: SESSION,
		fallbackMain: k("7"),
		metrics: {
			main: k("7"),
			rows: [
				{ conversation: k("7"), tokens: 100, spawnTime: null },
				{ conversation: k("2"), tokens: 200, spawnTime: null },
				{ conversation: k("3"), tokens: null, spawnTime: null },
			],
		},
		subagents: [sub("2", "two"), sub("3", "three")],
	});
	assert.equal(partial.totalTokens, null, "one unknown subagent token count makes total unknown");

	const complete = buildCircuitModel({
		sessionId: SESSION,
		fallbackMain: k("7"),
		metrics: {
			main: k("7"),
			rows: [
				{ conversation: k("7"), tokens: 100, spawnTime: null },
				{ conversation: k("2"), tokens: 200, spawnTime: null },
				{ conversation: k("3"), tokens: 300, spawnTime: null },
			],
		},
		subagents: [sub("2", "two")],
		archivedSubagents: [sub("3", "three")],
	});
	assert.equal(complete.totalTokens, 600, "main + active + archived subagents counted");
});

test("rowsOf unwraps listOf state or accepts plain arrays", () => {
	const arr = [conv("1")];
	assert.deepEqual(rowsOf(arr), arr);
	assert.deepEqual(rowsOf({ rows: arr }), arr);
	assert.deepEqual(rowsOf(undefined), []);
});

test("node ids are stable sessionId:conversation keys", () => {
	const model = buildCircuitModel({
		sessionId: SESSION,
		main: k("1"),
		subagents: [sub("2", "two")],
	});
	assert.equal(model.main.id, `${SESSION}:1`);
	assert.equal(model.subagents[0]!.id, `${SESSION}:2`);
	assert.equal(typeof model.subagents[0]!.sessionId, "string");
	void (SESSION satisfies SessionId);
});

test("resolveActiveKey prefers valid hover over focus and falls back to focus when hover is stale", () => {
	const visible = new Set(["2", "3"]);
	assert.equal(resolveActiveKey("2", "3", "1", visible), "2");
	assert.equal(resolveActiveKey(null, "3", "1", visible), "3");
	assert.equal(resolveActiveKey("archived-hidden", "3", "1", visible), "3");
	assert.equal(resolveActiveKey("archived-hidden", "1", "1", visible), "1");
	assert.equal(resolveActiveKey("archived-hidden", "99", "1", visible), null);
	assert.equal(resolveActiveKey("99", null, "1", visible), null);
	assert.equal(resolveActiveKey("1", null, "1", visible), "1");
});
