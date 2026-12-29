import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, epochOf } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { UsageDoc } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { CircuitSnapshot } from "../contract.ts";
import { MetricsController, readOwnSpawnTime, SPAWN_SCAN_LIMIT, SPAWN_SCAN_MAX_PAGES } from "../metrics-worker.ts";

const k = (v: string | number): ConversationKey => String(v) as ConversationKey;

type EntryRec = {
	id: number;
	conversationId: number;
	kind: string;
	/** Simulates fork-ancestor or foreign rows surfaced by scanEntries so the ownership guard is exercised. */
	extraVisibleFor?: number[];
	model?: Array<{ role: string; timestamp?: number }>;
};

function usageOf(totalTokens: number) {
	return { models: { "p/m": { input: totalTokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens } }, tools: {} };
}

class FakeDurable {
	readonly usage = new Map<number, unknown>();
	readonly records = new Map<number, { id: number; parent?: { conversationId: number; at: number } }>();
	readonly entries: EntryRec[] = [];
	readonly observers = new Set<{ advance: (p: unknown, c: unknown) => void; end: (e: unknown) => void }>();
	beforeSnapshot: ((cid: number) => Promise<void>) | undefined;
	snapshotCalls = 0;
	commitCalls = 0;
	readonly commitContexts: Array<{ abortSignal?: AbortSignal } | undefined> = [];
	observeAttempts = 0;
	observeFailures = 0;
	beforeObserve?: () => void;
	private seq = 1;

	async snapshot(token: unknown, cid: unknown): Promise<unknown> {
		assert.equal(token, UsageDoc);
		const id = Number(cid);
		await this.beforeSnapshot?.(id);
		this.snapshotCalls++;
		return this.usage.get(id) ?? { models: {}, tools: {} };
	}

	async commit<T>(change: (tx: never) => T | Promise<T>, callCtx?: { abortSignal?: AbortSignal }): Promise<T> {
		this.commitCalls++;
		this.commitContexts.push(callCtx);
		if (callCtx?.abortSignal?.aborted) throw new DOMException("aborted", "AbortError");
		const tx = {
			conversation: async (id: number) => this.records.get(Number(id)),
			scanEntries: async (query: { conversationId: number; minEntryId?: number }, limit: number) => {
				const min = query.minEntryId ?? 1;
				const cid = Number(query.conversationId);
				const items = this.entries
					.filter((e) => (e.conversationId === cid || (e.extraVisibleFor?.includes(cid) ?? false)) && e.id >= min)
					.sort((a, b) => a.id - b.id)
					.slice(0, limit);
				return { items };
			},
		};
		return change(tx as never);
	}

	observeCommits(observer: { advance: (p: unknown, c: unknown) => void; end: (e: unknown) => void }) {
		this.beforeObserve?.();
		this.observeAttempts++;
		if (this.observeFailures > 0) {
			this.observeFailures--;
			throw new Error("synthetic observeCommits failure");
		}
		this.observers.add(observer);
		return {
			detach: () => {
				this.observers.delete(observer);
			},
		};
	}

	emit(changes: unknown[]): void {
		const publication = { seq: this.seq++, changes };
		for (const observer of [...this.observers]) observer.advance(publication, ctx);
	}

	emitEntry(cid: number, entryId = 99): void {
		this.emit([
			{
				type: "entry",
				value: { id: entryId, conversationId: conversationId(k(cid)), kind: "pi.assistant", model: [] },
			},
		]);
	}
}

function fakeOpen(durable: FakeDurable, closing = false): OpenHarness {
	return { durable, closing } as unknown as OpenHarness;
}

function settingsOf(
	main: string,
	entries: Array<[string, { name?: string; archived?: true }]>,
	ended = false,
): SessionSettings {
	return {
		known: true,
		ended,
		main: k(main),
		conversations: new Map(entries.map(([key, value]) => [k(key), value])),
	} as unknown as SessionSettings;
}

async function waitFor(pred: () => boolean, timeoutMs = 4000, label = "condition"): Promise<void> {
	const start = Date.now();
	while (!pred()) {
		if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
		await new Promise((resolve) => setTimeout(resolve, 8));
	}
}

test("tracks main plus named conversations (including archived), sums ledgers and estimates spawn times", async () => {
	const durable = new FakeDurable();
	durable.usage.set(1, usageOf(1000));
	durable.usage.set(2, usageOf(2000));
	durable.usage.set(3, usageOf(3000));
	durable.usage.set(4, usageOf(4000));
	durable.entries.push(
		{ id: 1, conversationId: 1, kind: "input", model: [{ role: "user", timestamp: 1_700_000_000_000 }] },
		{ id: 5, conversationId: 2, kind: "input", model: [{ role: "user", timestamp: 1_700_000_000_050 }] },
	);
	durable.records.set(2, { id: 2 });
	const settings = settingsOf("1", [
		["1", {}],
		["2", { name: "active-sub" }],
		["3", { name: "archived-sub", archived: true }],
		["4", {}], // Unnamed top-level branch is not a registered subagent.
	]);

	const frames: Array<CircuitSnapshot | null> = [];
	const controller = new MetricsController({ coalesceMs: 1, onChange: (s) => frames.push(s) });
	try {
		controller.update(fakeOpen(durable), settings);
		await waitFor(
			() => controller.snapshot !== null && controller.snapshot.rows.length === 3,
			4000,
			"initial snapshot",
		);
		const snap = controller.snapshot!;
		assert.equal(snap.main, k("1"));
		assert.deepEqual(
			snap.rows.map((r) => [String(r.conversation), r.tokens]),
			[
				["1", 1000],
				["2", 2000],
				["3", 3000],
			],
		);
		const row1 = snap.rows.find((r) => r.conversation === k("1"))!;
		assert.equal(row1.spawnTime, epochOf(1_700_000_000_000));
		const row2 = snap.rows.find((r) => r.conversation === k("2"))!;
		assert.equal(row2.spawnTime, epochOf(1_700_000_000_050));
		assert.equal(snap.rows.find((r) => r.conversation === k("3"))!.spawnTime, null);
		assert.equal(durable.observers.size, 1);
		assert.ok(frames.length >= 1);
	} finally {
		controller.stop();
	}
});

test("observer never reads Durable synchronously; commit-driven refreshes coalesce and reuse unchanged rows", async () => {
	const durable = new FakeDurable();
	durable.usage.set(1, usageOf(100));
	durable.usage.set(2, usageOf(200));
	durable.entries.push({
		id: 1,
		conversationId: 2,
		kind: "input",
		model: [{ role: "user", timestamp: 1_700_000_000_100 }],
	});
	const settings = settingsOf("1", [
		["1", {}],
		["2", { name: "worker" }],
	]);
	const frames: Array<CircuitSnapshot | null> = [];
	const controller = new MetricsController({ coalesceMs: 5, onChange: (s) => frames.push(s) });
	try {
		controller.update(fakeOpen(durable), settings);
		await waitFor(() => controller.snapshot !== null, 4000, "initial");
		const first = controller.snapshot!;
		const snapCallsBefore = durable.snapshotCalls;
		const commitCallsBefore = durable.commitCalls;

		// Fire a burst of 10 commits synchronously; observer must do zero Durable calls inside the synchronous window.
		durable.usage.set(2, usageOf(250));
		for (let i = 0; i < 10; i++) durable.emitEntry(2, 100 + i);
		assert.equal(durable.snapshotCalls, snapCallsBefore);
		assert.equal(durable.commitCalls, commitCallsBefore);
		assert.equal(controller.snapshot, first);

		await waitFor(
			() => controller.snapshot?.rows.find((r) => r.conversation === k("2"))?.tokens === 250,
			4000,
			"token update",
		);
		const updated = controller.snapshot!;
		assert.equal(updated.rows.find((r) => r.conversation === k("2"))!.tokens, 250);
		// Row 1 unchanged -> exact same object reused; row 2 replaced.
		assert.equal(
			updated.rows.find((r) => r.conversation === k("1")),
			first.rows.find((r) => r.conversation === k("1")),
		);
		assert.notEqual(
			updated.rows.find((r) => r.conversation === k("2")),
			first.rows.find((r) => r.conversation === k("2")),
		);

		// Commit touching an untracked conversation is ignored (no publish).
		const beforeUntracked = frames.length;
		durable.emitEntry(99, 500);
		await new Promise((resolve) => setTimeout(resolve, 40));
		assert.equal(frames.length, beforeUntracked);

		// Document-only commit for tracked conversation with unchanged values reuses row and suppresses snapshot publish.
		durable.emit([{ type: "document", kind: "update", conversationId: 2 }]);
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(frames.length, beforeUntracked, "unchanged data must not publish a new snapshot");
	} finally {
		controller.stop();
	}
});

test("excludes fork parent entries and retries null spawnTime on later entry commits", async () => {
	const durable = new FakeDurable();
	durable.usage.set(5, usageOf(50));
	durable.records.set(5, { id: 5, parent: { conversationId: 1, at: 10 } });
	durable.entries.push(
		// Inherited parent history below the fork boundary: must be ignored even if returned by a fork-aware scan.
		{ id: 10, conversationId: 5, kind: "input", model: [{ role: "user", timestamp: 111 }] },
		{ id: 11, conversationId: 5, kind: "bookkeeping" },
	);
	const settings = settingsOf("1", [
		["1", {}],
		["5", { name: "forked-sub" }],
	]);
	const controller = new MetricsController({ coalesceMs: 1, onChange: () => {} });
	try {
		controller.update(fakeOpen(durable), settings);
		await waitFor(() => controller.snapshot !== null, 4000, "initial");
		assert.equal(controller.snapshot!.rows.find((r) => r.conversation === k("5"))!.spawnTime, null);

		// Append first real own entry carrying a positive model timestamp; commit observer wakes spawn scan.
		durable.entries.push({
			id: 12,
			conversationId: 5,
			kind: "pi.assistant",
			model: [{ role: "assistant", timestamp: 1_700_000_123_456.6 }],
		});
		durable.emitEntry(5, 12);
		await waitFor(
			() => controller.snapshot!.rows.find((r) => r.conversation === k("5"))!.spawnTime !== null,
			4000,
			"spawn time retry",
		);
		assert.equal(
			controller.snapshot!.rows.find((r) => r.conversation === k("5"))!.spawnTime,
			epochOf(1_700_000_123_456.6),
		);
	} finally {
		controller.stop();
	}
});

test("readOwnSpawnTime pages past a full timestamp-less scan window and ignores other conversations' entries", async () => {
	const durable = new FakeDurable();
	for (let i = 1; i <= SPAWN_SCAN_LIMIT; i++) {
		durable.entries.push({ id: i, conversationId: 7, kind: "meta" });
	}
	durable.entries.push({
		id: 99,
		conversationId: 99,
		kind: "foreign",
		model: [{ role: "assistant", timestamp: 111 }],
	});
	durable.entries.push({
		id: SPAWN_SCAN_LIMIT + 1,
		conversationId: 7,
		kind: "input",
		model: [{ role: "user", timestamp: 9_999 }],
	});

	const first = await readOwnSpawnTime(durable, k(7), undefined, ctx);
	assert.equal(first.spawnTime, null);
	assert.equal(first.hasMore, true);
	assert.ok(first.nextFloor >= SPAWN_SCAN_LIMIT + 1);

	const second = await readOwnSpawnTime(durable, k(7), first.nextFloor, ctx);
	assert.equal(second.spawnTime, epochOf(9_999));
	assert.equal(second.hasMore, false);
});

test("updates dynamic main and membership, publishes null when ended/closed, and detaches observation", async () => {
	const durable = new FakeDurable();
	durable.usage.set(1, usageOf(10));
	durable.usage.set(6, usageOf(60));
	const open = fakeOpen(durable);
	const controller = new MetricsController({ coalesceMs: 1, onChange: () => {} });
	try {
		controller.update(open, settingsOf("1", [["1", {}]]));
		await waitFor(() => controller.snapshot?.rows.length === 1, 4000, "first");

		controller.update(
			open,
			settingsOf("6", [
				["1", { name: "branch-one" }],
				["6", { name: "six" }],
			]),
		);
		await waitFor(
			() => controller.snapshot?.main === k("6") && controller.snapshot.rows.length === 2,
			4000,
			"main switch",
		);
		assert.deepEqual(
			controller.snapshot!.rows.map((r) => String(r.conversation)),
			["1", "6"],
		);

		controller.update(
			open,
			settingsOf(
				"6",
				[
					["1", {}],
					["6", { name: "six" }],
				],
				true,
			),
		);
		assert.equal(controller.snapshot, null);
		assert.equal(durable.observers.size, 0, "ended session detaches commit observer");

		controller.update(open, undefined);
		assert.equal(controller.snapshot, null);

		controller.update(undefined, undefined);
		assert.equal(controller.snapshot, null);
	} finally {
		controller.stop();
	}
});

test("harness replacement detaches old observer and ignores an in-flight pass from the old harness", async () => {
	const oldDurable = new FakeDurable();
	oldDurable.usage.set(1, usageOf(111));
	let releaseOld!: () => void;
	const gate = new Promise<void>((resolve) => {
		releaseOld = resolve;
	});
	oldDurable.beforeSnapshot = async () => {
		await gate;
	};

	const newDurable = new FakeDurable();
	newDurable.usage.set(1, usageOf(222));
	const settings = settingsOf("1", [["1", {}]]);
	const frames: Array<CircuitSnapshot | null> = [];
	const controller = new MetricsController({ coalesceMs: 1, onChange: (s) => frames.push(s) });
	try {
		controller.update(fakeOpen(oldDurable), settings);
		await waitFor(() => oldDurable.observers.size === 1, 1000, "old observer");
		// Allow old drain pass to enter its blocked snapshot read before replacing the harness.
		await new Promise((resolve) => setTimeout(resolve, 25));

		controller.update(fakeOpen(newDurable), settings);
		assert.equal(oldDurable.observers.size, 0, "old durable observation detached on harness replacement");
		await waitFor(() => controller.snapshot?.rows[0]?.tokens === 222, 4000, "new harness tokens");

		releaseOld();
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(controller.snapshot!.rows[0]!.tokens, 222);
		assert.ok(
			frames.every((f) => f === null || f.rows[0]?.tokens !== 111),
			"stale old-harness pass never published",
		);
	} finally {
		controller.stop();
	}
});

test("stop detaches observation and prevents further publishes or updates", async () => {
	const durable = new FakeDurable();
	durable.usage.set(1, usageOf(5));
	const frames: Array<CircuitSnapshot | null> = [];
	const controller = new MetricsController({ coalesceMs: 1, onChange: (s) => frames.push(s) });
	controller.update(fakeOpen(durable), settingsOf("1", [["1", {}]]));
	await waitFor(() => frames.length > 0, 4000, "initial frame");
	controller.stop();
	assert.equal(durable.observers.size, 0);
	const count = frames.length;
	const snapCalls = durable.snapshotCalls;
	durable.emitEntry(1, 7);
	controller.update(fakeOpen(durable), settingsOf("1", [["1", {}]]));
	await new Promise((resolve) => setTimeout(resolve, 30));
	assert.equal(frames.length, count);
	assert.equal(durable.snapshotCalls, snapCalls);
});

test("ownership guard ignores foreign rows returned in the page and nextFloor still advances past them", async () => {
	const durable = new FakeDurable();
	// Eight foreign entries fill the entire first page of conversation 8's scan results.
	for (let i = 1; i <= SPAWN_SCAN_LIMIT; i++) {
		durable.entries.push({
			id: i,
			conversationId: 88,
			extraVisibleFor: [8],
			kind: "foreign",
			model: [{ role: "assistant", timestamp: 111 }],
		});
	}
	durable.entries.push({
		id: 9,
		conversationId: 8,
		kind: "input",
		model: [{ role: "user", timestamp: 77_777 }],
	});

	const page1 = await readOwnSpawnTime(durable, k(8), undefined, ctx);
	assert.equal(page1.spawnTime, null, "foreign timestamps are never adopted");
	assert.equal(page1.hasMore, true);
	assert.ok(page1.nextFloor >= 9, "nextFloor advances past foreign entries too");

	const page2 = await readOwnSpawnTime(durable, k(8), page1.nextFloor, ctx);
	assert.equal(page2.spawnTime, epochOf(77_777));
});

test("controller automatically paginates past >8 and >80 bookkeeping entries without a second trigger", async () => {
	const durable = new FakeDurable();
	const firstCount = SPAWN_SCAN_LIMIT * 3 + 2; // 26 entries (3+ pages)
	for (let id = 1; id <= firstCount; id++) {
		durable.entries.push({
			id,
			conversationId: 2,
			kind: id === firstCount ? "input" : "bookkeeping",
			...(id === firstCount ? { model: [{ role: "user", timestamp: 1_700_000_999_999 }] } : {}),
		});
	}
	const deepCount = SPAWN_SCAN_LIMIT * SPAWN_SCAN_MAX_PAGES + 12; // > 80 entries: spans multiple bounded batches
	for (let id = 1; id <= deepCount; id++) {
		durable.entries.push({
			id,
			conversationId: 3,
			kind: id === deepCount ? "input" : "bookkeeping",
			...(id === deepCount ? { model: [{ role: "user", timestamp: 1_700_000_888_888 }] } : {}),
		});
	}
	const controller = new MetricsController({ coalesceMs: 1, onChange: () => {} });
	try {
		controller.update(
			fakeOpen(durable),
			settingsOf("1", [
				["1", {}],
				["2", { name: "two" }],
				["3", { name: "three" }],
			]),
		);
		// No manual readOwnSpawnTime call and no further emit: the controller pages by itself.
		await waitFor(
			() =>
				controller.snapshot?.rows.find((r) => r.conversation === k("2"))?.spawnTime ===
					epochOf(1_700_000_999_999) &&
				controller.snapshot?.rows.find((r) => r.conversation === k("3"))?.spawnTime === epochOf(1_700_000_888_888),
			6000,
			"automatic multi-page spawn scan",
		);
		assert.ok(durable.commitContexts.length >= SPAWN_SCAN_MAX_PAGES);
		assert.ok(
			durable.commitContexts.every((c) => c?.abortSignal !== undefined),
			"Durable commit reads receive an abortable live context rather than bare BACKGROUND_CONTEXT",
		);
	} finally {
		controller.stop();
	}
});

test("observer registration distinguishes unexpected failure (bounded retry) from expected closing shutdown", async () => {
	const durable = new FakeDurable();
	durable.observeFailures = 2;
	const reported: unknown[] = [];
	const controller = new MetricsController({
		coalesceMs: 1,
		onChange: () => {},
		onError: (e) => reported.push(e),
	});
	try {
		controller.update(fakeOpen(durable), settingsOf("1", [["1", {}]]));
		await waitFor(() => durable.observers.size === 1, 4000, "observer attached after bounded retries");
		assert.equal(reported.length, 2, "both unexpected failures reported");
	} finally {
		controller.stop();
	}

	const closingDurable = new FakeDurable();
	closingDurable.observeFailures = 10;
	const closingErrors: unknown[] = [];
	const closingController = new MetricsController({
		coalesceMs: 1,
		onChange: () => {},
		onError: (e) => closingErrors.push(e),
	});
	closingController.update(fakeOpen(closingDurable, true), settingsOf("1", [["1", {}]]));
	// settings say active but harness is closing -> never attaches, or if closing flips after attach, silent.
	closingController.stop();

	const alwaysFail = new FakeDurable();
	alwaysFail.observeFailures = 100;
	const persistentErrors: unknown[] = [];
	const persistent = new MetricsController({
		coalesceMs: 1,
		onChange: () => {},
		onError: (e) => persistentErrors.push(e),
	});
	persistent.update(fakeOpen(alwaysFail), settingsOf("1", [["1", {}]]));
	await new Promise((resolve) => setTimeout(resolve, 600));
	const attempts = alwaysFail.observeAttempts;
	assert.ok(attempts > 1 && attempts <= MetricsController.MAX_OBSERVE_RETRIES + 1, `bounded attempts: ${attempts}`);
	persistent.stop();
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.equal(alwaysFail.observeAttempts, attempts, "no retries after stop");
	assert.equal(closingErrors.length, 0);
});

test("observer reattachment after initial failure refreshes usage changed while detached without a commit", async () => {
	const durable = new FakeDurable();
	durable.usage.set(1, usageOf(100));
	durable.observeFailures = 1;
	let allowReattach = false;
	durable.beforeObserve = () => {
		// Hold retries until the test has observed the initial snapshot and mutated usage while detached.
		if (!allowReattach && durable.observeAttempts >= 1) throw new Error("holding retry");
	};
	const controller = new MetricsController({ coalesceMs: 1, onChange: () => {} });
	try {
		controller.update(fakeOpen(durable), settingsOf("1", [["1", {}]]));
		await waitFor(
			() => controller.snapshot?.rows[0]?.tokens === 100 && durable.observers.size === 0,
			4000,
			"initial snapshot while observer detached",
		);

		// Usage changes with NO commit while the commit observer is still detached.
		durable.usage.set(1, usageOf(250));
		await new Promise((resolve) => setTimeout(resolve, 30));
		assert.equal(controller.snapshot?.rows[0]?.tokens, 100, "no commit means no push update yet");

		allowReattach = true;
		await waitFor(
			() => durable.observers.size === 1 && controller.snapshot?.rows[0]?.tokens === 250,
			4000,
			"reattachment refreshes missed usage change",
		);
		assert.equal(controller.snapshot!.rows[0]!.tokens, 250);
	} finally {
		controller.stop();
	}
});

test("repeated update() during backoff and after retry exhaustion never bypasses the retry cap", async () => {
	const durable = new FakeDurable();
	durable.observeFailures = 100;
	const open = fakeOpen(durable);
	const settings = settingsOf("1", [["1", {}]]);
	const controller = new MetricsController({ coalesceMs: 1, onChange: () => {} });
	let pumping = true;
	try {
		controller.update(open, settings);
		assert.equal(durable.observeAttempts, 1);
		// A synchronous burst of update() calls while the first retry timer is pending must not attach early.
		for (let i = 0; i < 20; i++) controller.update(open, settings);
		assert.equal(durable.observeAttempts, 1, "pending retry timer not bypassed by update()");

		// Keep notifying across all backoff windows (25+50+100+200ms) and well past exhaustion.
		const interval = setInterval(() => {
			if (pumping) controller.update(open, settings);
		}, 3);
		await new Promise((resolve) => setTimeout(resolve, 700));
		clearInterval(interval);
		pumping = false;

		const attemptsAtExhaustion = durable.observeAttempts;
		assert.equal(
			attemptsAtExhaustion,
			MetricsController.MAX_OBSERVE_RETRIES + 1,
			"exact bounded attempt budget (initial try plus capped retries)",
		);
		for (let i = 0; i < 20; i++) controller.update(open, settings);
		await new Promise((resolve) => setTimeout(resolve, 120));
		assert.equal(durable.observeAttempts, attemptsAtExhaustion, "exhausted retries are not restarted by update()");
	} finally {
		pumping = false;
		controller.stop();
	}
});
