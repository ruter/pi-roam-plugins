import assert from "node:assert/strict";
import test from "node:test";
import { type HistorySnapshot, historyIndex, historyIndexCount, historyKey } from "../history-index.ts";

const msg = (id: number, text: string) => ({ id, role: "user" as const, text, time: id });
const snapshot = (ids: readonly number[], latestEntryId: number, ready = true): HistorySnapshot => ({
	messages: ids.map((id) => msg(id, `m${id}`)),
	latestEntryId,
	ready,
});

test("history index is isolated per person and released from the map when unheld", () => {
	const start = historyIndexCount();
	const a = historyKey("anna", "s1", "1");
	const b = historyKey("bob", "s1", "1");
	assert.ok(a && b);
	assert.notEqual(a, b);
	assert.equal(historyKey(undefined, "s1", "1"), undefined);
	const indexA = historyIndex(a);
	const indexB = historyIndex(b);
	const tokenA = Symbol("a");
	const releaseA = indexA.retain();
	indexA.addPublisher(tokenA);
	const tokenB = Symbol("b");
	const releaseB = indexB.retain();
	indexB.addPublisher(tokenB);
	indexA.publish(snapshot([1], 1), tokenA);
	indexB.publish(snapshot([2], 2), tokenB);
	assert.equal(indexA.read()[0]?.text, "m1");
	assert.equal(indexB.read()[0]?.text, "m2");
	let seen = 0;
	const unsubscribe = indexA.subscribe(() => {
		seen += 1;
	});
	indexA.publish(snapshot([1, 3], 3), tokenA);
	assert.equal(seen, 1);
	unsubscribe();
	indexA.removePublisher(tokenA);
	releaseA();
	// b still holds; a is gone from the map and reads empty without re-registering.
	assert.equal(historyIndexCount(), start + 1);
	assert.equal(historyIndex(a).read().length, 0);
	indexB.removePublisher(tokenB);
	releaseB();
	assert.equal(historyIndexCount(), start);
});

test("several publishers share the most complete snapshot; one leaving does not clear the others", () => {
	const key = historyKey("anna", "s1", "multi")!;
	const index = historyIndex(key);
	const tokenA = Symbol("pane-a");
	const tokenB = Symbol("pane-b");
	const release = index.retain();
	index.addPublisher(tokenA);
	index.addPublisher(tokenB);
	// Pane A has loaded messages; a newly mounted empty pane B must not overwrite them.
	index.publish(snapshot([1, 2, 3], 30, true), tokenA);
	index.publish(snapshot([], 0, false), tokenB);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[1, 2, 3],
	);
	assert.equal(index.readSnapshot().latestEntryId, 30);
	assert.equal(index.readSnapshot().ready, true);

	// Pane B publishes a more complete snapshot: it becomes the shown one.
	index.publish(snapshot([1, 2, 3, 4], 40, true), tokenB);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[1, 2, 3, 4],
	);
	assert.equal(index.readSnapshot().latestEntryId, 40);

	// Pane B unmounts: only its publisher leaves; pane A's complete snapshot remains (not cleared).
	index.removePublisher(tokenB);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[1, 2, 3],
	);
	assert.equal(index.readSnapshot().latestEntryId, 30);

	// A new empty pane C does not clear pane A either.
	const tokenC = Symbol("pane-c");
	index.addPublisher(tokenC);
	index.publish(snapshot([], 0, false), tokenC);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[1, 2, 3],
	);
	// Pane A unmounts while C remains: the remaining publisher's (empty) snapshot is shown, index still alive.
	index.removePublisher(tokenA);
	assert.deepEqual(index.read(), []);
	assert.equal(index.readSnapshot().ready, false);
	// The last publisher leaving clears the shared snapshot; the slot itself goes when no holder remains.
	index.removePublisher(tokenC);
	assert.deepEqual(index.read(), []);
	release();
	assert.equal(historyIndexCount(), 0);
});

test("publishers merge by entry id (interleaved windows), and late publishes from removed tokens are ignored", () => {
	const key = historyKey("anna", "s1", "interleaved")!;
	const index = historyIndex(key);
	const tokenA = Symbol("pane-a");
	const tokenB = Symbol("pane-b");
	const release = index.retain();
	index.addPublisher(tokenA);
	index.addPublisher(tokenB);
	index.publish(snapshot([1, 2, 3], 3, true), tokenA);
	index.publish(snapshot([3, 4], 4, false), tokenB);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[1, 2, 3, 4],
		"interleaved snapshots merge by id and keep the newest message",
	);
	assert.equal(index.readSnapshot().latestEntryId, 4);
	assert.equal(index.readSnapshot().ready, true);

	// Removing pane A keeps pane B's snapshot; a late publish from the removed token is ignored.
	index.removePublisher(tokenA);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[3, 4],
	);
	index.publish(snapshot([1, 2, 3, 4, 5], 5, true), tokenA);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[3, 4],
		"late publish from a removed publisher does nothing",
	);
	assert.equal(index.readSnapshot().latestEntryId, 4);
	// A token that was never added is ignored too.
	const unknown = Symbol("never-added");
	index.publish(snapshot([9], 9, true), unknown);
	assert.deepEqual(
		index.read().map((m) => m.id),
		[3, 4],
	);
	index.removePublisher(tokenB);
	assert.deepEqual(index.read(), []);
	release();
	assert.equal(historyIndexCount(), 0);
});
