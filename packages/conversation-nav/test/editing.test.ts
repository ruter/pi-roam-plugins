import assert from "node:assert/strict";
import test from "node:test";
import { StashSegments, StoredSearchTerms, StoredStashSegments } from "../contract.ts";
import {
	hasUpload,
	lineRange,
	offsetText,
	previousWordRange,
	restoreDeletionOnce,
	sameSegments,
	selectionContainsUpload,
	sliceValue,
	stashSegmentsOf,
	valueLength,
} from "../editing-model.ts";

const caret = (at: number) => ({ start: at, end: at });

test("restoring a deletion consumes it exactly once; another deletion rearms it", () => {
	const buffer = { current: ["hello"] };
	let text = "";
	const insert = (content: readonly unknown[]) => {
		text += content.join("");
		return true;
	};
	assert.equal(restoreDeletionOnce(buffer, insert), true);
	assert.equal(restoreDeletionOnce(buffer, insert), false);
	assert.equal(restoreDeletionOnce(buffer, insert), false);
	assert.equal(text, "hello");
	buffer.current = ["world"];
	assert.equal(restoreDeletionOnce(buffer, insert), true);
	assert.equal(text, "helloworld");
});

test("a failed restore does not discard deleted content", () => {
	const buffer = { current: ["hello"] };
	assert.equal(
		restoreDeletionOnce(buffer, () => false),
		false,
	);
	assert.deepEqual(buffer.current, ["hello"]);
	assert.equal(
		restoreDeletionOnce(buffer, () => true),
		true,
	);
	assert.deepEqual(buffer.current, []);
});

test("line deletion removes the logical line and handles both ends", () => {
	assert.deepEqual(lineRange("one\ntwo\nthree", caret(5)), { start: 4, end: 8 });
	assert.deepEqual(lineRange("one\ntwo", caret(7)), { start: 3, end: 7 });
	assert.deepEqual(lineRange("one\ntwo", caret(1)), { start: 0, end: 4 });
	assert.deepEqual(lineRange("\nnext", caret(0)), { start: 0, end: 1 });
	assert.deepEqual(lineRange("", caret(0)), { start: 0, end: 0 });
});

test("word deletion handles English, spaces, punctuation, Chinese and emoji", () => {
	assert.deepEqual(previousWordRange("hello world   ", caret(14)), { start: 6, end: 14 });
	assert.deepEqual(previousWordRange("foo.bar", caret(7)), { start: 4, end: 7 });
	assert.deepEqual(previousWordRange("hello,", caret(6)), { start: 0, end: 6 });
	assert.deepEqual(previousWordRange("你好世界", caret(4)), { start: 2, end: 4 });
	assert.deepEqual(previousWordRange("hello 👋", caret(8)), { start: 6, end: 8 });
	assert.deepEqual(previousWordRange("hello", caret(0)), { start: 0, end: 0 });
});

test("deleting a selection takes exactly that selection", () => {
	assert.deepEqual(previousWordRange("one two three", { start: 2, end: 8 }), { start: 2, end: 8 });
	assert.deepEqual(lineRange("one two three", { start: 2, end: 8 }), { start: 2, end: 8 });
});

test("rich chip offsets, slicing and yank content remain intact", () => {
	const chip = { id: "file-1", label: "report.md", kind: "mention" };
	const value = ["ab", chip, "cd"];
	assert.equal(valueLength(value), 5);
	assert.equal(offsetText(value), "ab\ufffccd");
	assert.deepEqual(sliceValue(value, 1, 4), ["b", chip, "c"]);
	assert.equal(sliceValue(value, 2, 3)[0], chip);
	assert.deepEqual(previousWordRange(offsetText(value), caret(3)), { start: 2, end: 3 });
});

test("stash validates text, mention, paste and quote chips without losing their payload", () => {
	const quote = { kind: "quote", id: "q", label: "Quoted answer", text: "Complete quoted content" };
	const paste = { kind: "paste", id: "p", label: "12 lines", text: "line1\nline2" };
	const mention = {
		kind: "mention",
		id: "m",
		label: "README.md",
		type: "pi.files.file",
		subject: { path: "/README.md" },
	};
	const draft = ["draft ", mention, paste, quote];
	const segments = stashSegmentsOf(draft);
	assert.ok(segments);
	assert.deepEqual(segments, draft);
	// Uploading or failed upload chips are refused, and unknown chip kinds are refused.
	const upload = { id: "upload-1", label: "video.mov", kind: "upload" };
	assert.equal(hasUpload(["text", upload]), true);
	assert.equal(stashSegmentsOf([upload]), undefined);
	assert.equal(stashSegmentsOf(["ok", { kind: "custom", id: "x", label: "x" }]), undefined);
	assert.equal(hasUpload(["normal text"]), false);
});

test("sameSegments compares words and chip contents deeply, not only chip ids", () => {
	const chip = { kind: "mention", id: "m1", label: "a", type: "t", subject: { path: "/a" } };
	const sameChip = { kind: "mention", id: "m1", label: "a", type: "t", subject: { path: "/a" } };
	const changedSubject = { kind: "mention", id: "m1", label: "a", type: "t", subject: { path: "/b" } };
	const changedLabel = { ...chip, label: "b" };
	assert.equal(sameSegments(["hi", chip], ["hi", sameChip]), true);
	assert.equal(sameSegments(["hi", chip], ["hi", changedSubject]), false);
	assert.equal(sameSegments(["hi", chip], ["hi", changedLabel]), false);
	assert.equal(sameSegments(["hi", chip], ["hi!", chip]), false);
	assert.equal(sameSegments(["hi", chip], []), false);
});

test("empty and oversized drafts are rejected by the shared stash contract", () => {
	assert.equal(stashSegmentsOf([]), undefined);
	assert.equal(stashSegmentsOf(["", ""]), undefined);
	assert.equal(stashSegmentsOf(Array.from({ length: 513 }, () => "a")), undefined);
	assert.equal(stashSegmentsOf(["x".repeat(1_000_001)]), undefined);
	assert.equal(stashSegmentsOf(Array.from({ length: 300 }, () => "y".repeat(4_000))), undefined);
	assert.equal(
		stashSegmentsOf([{ kind: "mention", id: "m", label: "x".repeat(5_000), type: "t", subject: null }]),
		undefined,
	);
	assert.equal(
		stashSegmentsOf([{ kind: "mention", id: "m", label: "ok", type: "t", subject: (() => undefined) as never }]),
		undefined,
	);
	assert.ok(stashSegmentsOf(["ok", { kind: "mention", id: "m", label: "ok", type: "t", subject: [1, { a: true }] }]));
});

test("yank replacing a selection protects in-flight uploads", () => {
	const upload = { id: "upload-1", label: "video.mov", kind: "upload" };
	const value = ["before ", upload, " after"];
	assert.equal(selectionContainsUpload(value, { start: 0, end: 6 }), false);
	assert.equal(selectionContainsUpload(value, { start: 7, end: 10 }), true);
	assert.equal(selectionContainsUpload(value, { start: 3, end: 3 }), false);
	assert.equal(selectionContainsUpload(["plain text"], { start: 0, end: 5 }), false);
});

test("stored JSON column schemas keep only structure (no business limits) while wire schemas carry the bounds", () => {
	const storedSegments = JSON.stringify(StoredStashSegments);
	const storedTerms = JSON.stringify(StoredSearchTerms);
	assert.ok(!storedSegments.includes("maxItems"));
	assert.ok(!storedSegments.includes("maxLength"));
	assert.ok(!storedTerms.includes("maxItems"));
	assert.ok(!storedTerms.includes("maxLength"));
	// The wire schema does encode the business bounds.
	assert.ok(JSON.stringify(StashSegments).includes("maxItems"));
});
