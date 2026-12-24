import assert from "node:assert/strict";
import test from "node:test";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { moveHistory } from "../history-index.ts";
import {
	authorOf,
	complete,
	highlightRanges,
	messagesOf,
	normalizeWithMap,
	ownPrompts,
	searchMessages,
	snippetOf,
	suggest,
	termsOf,
	turnIndexAt,
	turnsOf,
	vocabulary,
	windowCapacity,
	windowTurns,
} from "../model.ts";

const messages = [
	{ id: 1, role: "user" as const, text: "帮我检查 git-push 只提交 git add 的部分", time: 1, person: "anna" },
	{ id: 2, role: "assistant" as const, text: "提交成功，已完成 git-push", time: 2 },
	{ id: 5, role: "user" as const, text: "导航插件需要 search icon 和自动联想搜索", time: 3, person: "bob" },
];

test("search supports Chinese and multi-term AND; user hits have priority", () => {
	assert.equal(searchMessages(messages, "git")[0]?.message.id, 1);
	assert.equal(searchMessages(messages, "导航 搜索").length, 1);
	assert.equal(searchMessages(messages, "Git ADD")[0]?.message.id, 1);
	assert.equal(searchMessages(messages, "不存在").length, 0);
	assert.equal(searchMessages(messages, "  ").length, 0);
});

test("autocomplete is corpus-derived and Tab replaces only the last token", () => {
	const words = vocabulary(messages);
	assert.ok(suggest(words, "se").some((s) => s.text === "search"));
	assert.equal(complete("导航 se", "search"), "导航 search");
	assert.equal(
		suggest(words, "search").some((s) => s.text === "search"),
		false,
	);
});

test("turn previews collect replies and preserve entry identities", () => {
	const turns = turnsOf(messages);
	assert.equal(turns.length, 2);
	assert.equal(turns[0]?.reply, messages[1]?.text);
	assert.equal(turns[1]?.id, 5);
});

const longTurns = turnsOf(
	Array.from({ length: 1000 }, (_, i) => ({ id: i * 10 + 1, role: "user", text: `轮次${i}`, time: i })),
);

test("dense timelines render only a contiguous local window, with no global sampling", () => {
	const window = windowTurns(longTurns, 7221, 30);
	assert.equal(window.length, 30);
	assert.ok(window.some((t) => t.id === 7221));
	assert.ok(!window.some((t) => t.id === 1 || t.id === 9991));
	for (let i = 1; i < window.length; i++) assert.equal(window[i]!.number, window[i - 1]!.number + 1);
});

test("window moves with scrolling and fills at both boundaries", () => {
	assert.equal(windowTurns(longTurns, 1, 30)[0]?.number, 1);
	assert.equal(windowTurns(longTurns, 9991, 30).at(-1)?.number, 1000);
	const before = windowTurns(longTurns, 5001, 30);
	const after = windowTurns(longTurns, 5101, 30);
	assert.equal(after[0]!.number - before[0]!.number, 10);
	assert.equal(windowTurns([], 1, 30).length, 0);
	assert.equal(windowTurns(longTurns.slice(0, 5), 1, 30).length, 5);
});

test("viewport retains visible turns and pads above and below", () => {
	const window = windowTurns(longTurns, 5001, 30, { first: 4981, last: 5039 });
	assert.ok(window.some((t) => t.id === 4981));
	assert.ok(window.some((t) => t.id === 5031));
	assert.equal(window.length, 30);
	assert.ok(window[0]!.id < 4981 && window.at(-1)!.id > 5031);
	assert.equal(turnIndexAt(longTurns, 5039), 503);
});

test("capacity respects configurable bounds and available height", () => {
	assert.equal(windowCapacity(900, 10, 20), 20);
	assert.equal(windowCapacity(200, 10, 40), 10);
	assert.ok(windowCapacity(480, 10, 40) > 10 && windowCapacity(480, 10, 40) < 40);
	assert.equal(windowCapacity(900, 20, 20), 20);
});

test("index excludes tool results, compaction, system prompts and thinking", () => {
	const entries = [
		{ id: 1, kind: "pi.user", model: [{ role: "user", content: "实际用户消息", timestamp: 1 }] },
		{ id: 2, kind: "pi.compaction", model: [{ role: "user", content: "内部摘要" }] },
		{
			id: 3,
			kind: "pi.assistant",
			model: [
				{
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "内部推理" },
						{ type: "text", text: "可见回复" },
					],
					timestamp: 2,
				},
			],
		},
		{ id: 4, kind: "pi.tool-result", model: [{ role: "toolResult", content: [{ type: "text", text: "工具输出" }] }] },
	] as unknown as EntryRecord[];
	const out = messagesOf(entries);
	assert.deepEqual(
		out.map((m) => m.text),
		["实际用户消息", "可见回复"],
	);
});

test("empty corpus and regex-like search terms are literal and safe", () => {
	assert.deepEqual(searchMessages([], "[a-z]+"), []);
	assert.deepEqual(turnsOf([]), []);
	assert.equal(searchMessages([{ id: 1, role: "user", text: "查找 [a-z]+", time: 1 }], "[a-z]+").length, 1);
});

test("prompt history traverses chronological indices and returns to the unsent draft", () => {
	assert.equal(moveHistory(123, null, "up"), 122);
	assert.equal(moveHistory(123, 122, "up"), 121);
	assert.equal(moveHistory(123, 121, "down"), 122);
	assert.equal(moveHistory(123, 122, "down"), null);
	assert.equal(moveHistory(123, 0, "up"), 0);
	assert.equal(moveHistory(0, null, "up"), null);
	assert.equal(moveHistory(123, null, "down"), null);
});

test("own prompts never treat an unauthored user message as the current person's", () => {
	const anna = ids.person("anna");
	const bob = ids.person("bob");
	const all = [
		{ id: 1, role: "user" as const, text: "unauthored", time: 1 },
		{ id: 2, role: "user" as const, text: "anna's", time: 2, person: anna },
		{ id: 3, role: "user" as const, text: "bob's", time: 3, person: bob },
		{ id: 4, role: "assistant" as const, text: "anna-like reply", time: 4, person: anna },
	];
	assert.deepEqual(
		ownPrompts(all, anna).map((m) => m.id),
		[2],
	);
	assert.deepEqual(ownPrompts(all, undefined), []);
});

test("multi-user messages record their author and search labels distinguish you, others and Pi", () => {
	const anna = ids.person("anna");
	const bob = ids.person("bob");
	const entries = [
		{
			id: 1,
			kind: ChatEntry.kind,
			data: {
				author: { kind: "person", person: anna, name: "Anna" },
				said: "chat from anna",
				mentions: [],
				sentAt: 10,
			},
		},
		{
			id: 2,
			kind: INPUT_ENTRY,
			data: { author: { kind: "person", person: bob, name: "Bob" }, mentions: [] },
			model: [
				{
					role: "user",
					content: [
						{ type: "text", text: "sender block" },
						{ type: "text", text: "typed by bob" },
					],
					timestamp: 20,
				},
			],
		},
		{ id: 3, kind: "pi.assistant", model: [{ role: "assistant", content: "answer", timestamp: 30 }] },
	] as unknown as EntryRecord[];
	const out = messagesOf(entries);
	assert.equal(out.length, 3);
	assert.equal(out[0]?.person, anna);
	assert.equal(out[0]?.personName, "Anna");
	assert.equal(out[1]?.text, "typed by bob");
	assert.equal(out[1]?.person, bob);
	assert.deepEqual(authorOf(out[0]!, anna), { kind: "you" });
	assert.deepEqual(authorOf(out[1]!, anna), { kind: "person", name: "Bob" });
	assert.deepEqual(authorOf(out[2]!, anna), { kind: "assistant" });
	assert.deepEqual(authorOf(out[0]!, undefined), { kind: "person", name: "Anna" });
	assert.deepEqual(authorOf({ id: 9, role: "user", text: "anon", time: 1 }, anna), { kind: "unknown" });
});

test("window capacity never exceeds the rail height even when minimum and maximum are both 120", () => {
	const height = 600;
	const capacity = windowCapacity(height, 120, 120);
	const available = Math.min(560, height - 48) - 64;
	assert.equal(capacity, Math.floor(available / 5));
	assert.ok(capacity * 5 <= available);
	assert.ok(capacity < 120);
});

test("search matches every term without dropping past twelve", () => {
	const words = Array.from({ length: 14 }, (_, i) => `word${i}`);
	const message = { id: 1, role: "user" as const, text: words.join(" "), time: 1 };
	assert.equal(searchMessages([message], words.join(" ")).length, 1);
	assert.equal(searchMessages([message], [...words.slice(0, 13), "missing"].join(" ")).length, 0);
});

test("NFKC full-width and ligature matches map highlight ranges back to the original text", () => {
	const full = { id: 1, role: "user" as const, text: "ＡＢＣ 全角匹配", time: 1 };
	const hits = searchMessages([full], "abc");
	assert.equal(hits.length, 1);
	const fullSnippet = snippetOf(full.text, "abc", hits[0]!.at);
	assert.ok(fullSnippet.snippet.includes("ＡＢＣ"));
	assert.deepEqual(fullSnippet.ranges, [{ start: 0, end: 3 }]);
	const ligature = { id: 2, role: "user" as const, text: "ﬁle check", time: 1 };
	const ligHits = searchMessages([ligature], "file");
	assert.equal(ligHits.length, 1);
	const ligSnippet = snippetOf(ligature.text, "file", ligHits[0]!.at);
	assert.equal(ligSnippet.snippet, "ﬁle check");
	// `ﬁ` normalizes to two units (`fi`), both mapping back to the original one-unit ligature.
	assert.deepEqual(ligSnippet.ranges, [{ start: 0, end: 3 }]);
	assert.deepEqual(highlightRanges("ＡＢＣ", "abc"), [{ start: 0, end: 3 }]);
	const mapped = normalizeWithMap("Ａﬁ");
	assert.equal(mapped.text, "Ａﬁ".normalize("NFKC").toLocaleLowerCase());
	assert.deepEqual(mapped.starts, [0, 1, 1]);
	assert.deepEqual(mapped.ends, [1, 2, 2]);
	// Snippet offsets are relative to the snippet (including its leading ellipsis).
	const long = `${"x".repeat(100)} ＡＢＣ ${"y".repeat(100)}`;
	const snippet = snippetOf(long, "abc");
	const mark = snippet.snippet.slice(snippet.ranges[0]!.start, snippet.ranges[0]!.end);
	assert.equal(mark, "ＡＢＣ");
});

test("normalizeWithMap matches whole-string NFKC lowercasing for combining marks, halfwidth kana and Greek sigma", () => {
	const samples = ["cafe\u0301", "か\u3099", "ｶﾞ", "ΟΣ", "ＡＢＣ", "ﬁle", "Straße"];
	for (const sample of samples) {
		const mapped = normalizeWithMap(sample);
		assert.equal(mapped.text, sample.normalize("NFKC").toLocaleLowerCase(), JSON.stringify(sample));
		assert.equal(mapped.starts.length, mapped.text.length);
		assert.equal(mapped.ends.length, mapped.text.length);
		// Copying the original text into the search box always finds it and highlights the whole original text.
		const message = { id: 1, role: "user" as const, text: sample, time: 1 };
		const hits = searchMessages([message], sample);
		assert.equal(hits.length, 1, `query ${JSON.stringify(sample)} must match`);
		const found = snippetOf(sample, sample, hits[0]!.at);
		assert.equal(found.snippet, sample);
		assert.deepEqual(found.ranges, [{ start: 0, end: sample.length }], JSON.stringify(sample));
	}
	// Composed and decomposed forms both match the same query.
	const decomposed = { id: 2, role: "user" as const, text: "cafe\u0301", time: 1 };
	assert.equal(searchMessages([decomposed], "café").length, 1);
	const halfwidth = { id: 3, role: "user" as const, text: "ｶﾞ", time: 1 };
	assert.equal(searchMessages([halfwidth], "ガ").length, 1);
	const hiragana = { id: 4, role: "user" as const, text: "か\u3099", time: 1 };
	assert.equal(searchMessages([hiragana], "が").length, 1);
	assert.equal(searchMessages([{ id: 5, role: "user" as const, text: "ΟΣ", time: 1 }], "ος").length, 1);
});

test("termsOf deduplicates repeated query terms and search/highlight stay fast on a 100,000-character message", () => {
	const repeated = Array.from({ length: 100 }, () => "a").join(" ");
	assert.deepEqual(termsOf(repeated), ["a"]);
	const huge = { id: 1, role: "user" as const, text: "a".repeat(100_000), time: 1 };
	const started = performance.now();
	const hits = searchMessages([huge], repeated);
	assert.equal(hits.length, 1);
	const { snippet, ranges } = snippetOf(huge.text, repeated, hits[0]!.at);
	const elapsed = performance.now() - started;
	assert.ok(elapsed < 250, `search and snippet took ${elapsed.toFixed(1)}ms`);
	assert.ok(snippet.length <= 182, `snippet stays within the 180-char window (${snippet.length})`);
	assert.ok(ranges.length >= 1);
	assert.ok(
		ranges.every((range) => range.start >= 0 && range.end <= snippet.length),
		"ranges stay inside the snippet",
	);
});

test("suggest uses the last typed token even when an earlier token repeats", () => {
	const words = [
		{ text: "alpha", count: 3 },
		{ text: "alphabet", count: 2 },
		{ text: "beta", count: 1 },
	];
	assert.deepEqual(
		suggest(words, "alpha be alpha").map((s) => s.text),
		["alphabet"],
		"last token is alpha, not the deduplicated earlier be",
	);
	assert.deepEqual(
		suggest(words, "alpha be be").map((s) => s.text),
		["beta"],
	);
});

test("linear local-run Unicode mapping highlights Hangul jamo, combining marks, halfwidth kana, Greek and fullwidth", () => {
	const cases: readonly [string, string, string][] = [
		["ㄱㅏ", "가", "ㄱㅏ"],
		["X가", "가", "가"],
		["cafe\u0301", "café", "cafe\u0301"],
		["か\u3099", "が", "か\u3099"],
		["ｶﾞ", "ガ", "ｶﾞ"],
		["ΟΣ", "ος", "ΟΣ"],
		["ＡＢＣ", "abc", "ＡＢＣ"],
	];
	for (const [text, query, expected] of cases) {
		const mapped = normalizeWithMap(text);
		assert.equal(mapped.text, text.normalize("NFKC").toLocaleLowerCase(), JSON.stringify(text));
		assert.equal(mapped.starts.length, mapped.text.length);
		assert.equal(mapped.ends.length, mapped.text.length);
		const ranges = highlightRanges(text, query);
		assert.equal(ranges.length, 1, `${JSON.stringify(text)} / ${JSON.stringify(query)}`);
		assert.equal(
			text.slice(ranges[0]!.start, ranges[0]!.end),
			expected,
			`highlight slice for ${JSON.stringify(text)} / ${JSON.stringify(query)}`,
		);
		const message = { id: 1, role: "user" as const, text, time: 1 };
		const hits = searchMessages([message], query);
		assert.equal(hits.length, 1);
		const found = snippetOf(text, query, hits[0]!.at);
		assert.equal(found.snippet.slice(found.ranges[0]!.start, found.ranges[0]!.end), expected);
	}
	// Exact offsets required for the tricky Hangul jamo cases.
	assert.deepEqual(highlightRanges("ㄱㅏ", "가"), [{ start: 0, end: 2 }]);
	assert.deepEqual(highlightRanges("X가", "가"), [{ start: 1, end: 3 }]);
});

test("a long non-ASCII message with Hangul jamo searches fast both unmatched and matched", () => {
	const long = `ㄱㅏ${"x".repeat(100_000)}`;
	const message = { id: 1, role: "user" as const, text: long, time: 1 };
	const unmatchedStart = performance.now();
	assert.equal(searchMessages([message], "missing-token").length, 0);
	const unmatched = performance.now() - unmatchedStart;
	assert.ok(unmatched < 250, `unmatched long non-ASCII search took ${unmatched.toFixed(1)}ms`);

	const matchedStart = performance.now();
	const hits = searchMessages([message], "가");
	assert.equal(hits.length, 1);
	const { snippet, ranges } = snippetOf(long, "가", hits[0]!.at);
	const matched = performance.now() - matchedStart;
	assert.ok(matched < 250, `matched long non-ASCII search and snippet took ${matched.toFixed(1)}ms`);
	assert.ok(snippet.length <= 182, `snippet stays within the 180-char window (${snippet.length})`);
	assert.equal(snippet.slice(ranges[0]!.start, ranges[0]!.end), "ㄱㅏ");
});
