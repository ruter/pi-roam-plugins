import assert from "node:assert/strict";
import test from "node:test";
import { searchMessages, termsOf } from "../model.ts";
import { cleanQuery, queryLength, rememberSearch, validQuery } from "../search-history.ts";

test("search history never records typing, unsuccessful searches or empty queries", () => {
	const original = [{ query: "saved", at: 1 }];
	assert.equal(rememberSearch(original, "typed only", false, 2), original);
	assert.equal(rememberSearch(original, "   ", true, 2), original);
	assert.equal(rememberSearch(original, "x".repeat(201), true, 2), original);
});

test("explicit successful result selection records a cleaned query", () => {
	assert.deepEqual(rememberSearch([], "  code   search  ", true, 5), [{ query: "code search", at: 5 }]);
});

test("successful history is deduplicated case-insensitively and newest first, trimmed to 40", () => {
	const history = [
		{ query: "alpha", at: 1 },
		{ query: "Beta", at: 2 },
	];
	assert.deepEqual(rememberSearch(history, "BETA", true, 3), [
		{ query: "BETA", at: 3 },
		{ query: "alpha", at: 1 },
	]);
	const trimmed = rememberSearch(
		Array.from({ length: 40 }, (_, i) => ({ query: `term ${i}`, at: i })),
		"new",
		true,
		50,
	);
	assert.equal(trimmed.length, 40);
	assert.equal(trimmed[0]?.query, "new");
});

test("query cleaning and the 200 code-point bound are shared by client and server", () => {
	assert.equal(cleanQuery("  a   b  "), "a b");
	assert.equal(validQuery("   "), undefined);
	assert.equal(validQuery("  a   b  "), "a b");
	const astral = "😀".repeat(200);
	assert.equal(queryLength(astral), 200);
	assert.equal(validQuery(astral), astral);
	assert.equal(validQuery("😀".repeat(201)), undefined);
	assert.equal(validQuery(`a${" ".repeat(300)}b`), "a b");
	assert.equal(rememberSearch([], "😀".repeat(201), true, 1).length, 0);
	assert.equal(rememberSearch([], "😀".repeat(200), true, 1).length, 1);
});

test("width-insensitive duplicates collapse after cleaning", () => {
	const first = rememberSearch([], "ＡＢＣ", true, 1);
	const second = rememberSearch(first, "  abc  ", true, 2);
	assert.equal(second.length, 1);
	assert.equal(second[0]?.query, "abc");
});

test("whitespace-heavy queries clean identically for search matching and search history", () => {
	const raw = `alpha${" ".repeat(196)}beta`;
	assert.equal(cleanQuery(raw), "alpha beta");
	const cleaned = validQuery(raw);
	assert.equal(cleaned, "alpha beta");
	assert.deepEqual(termsOf(raw), ["alpha", "beta"]);
	assert.deepEqual(termsOf(cleaned!), termsOf(raw));
	const saved = rememberSearch([], raw, true, 1);
	assert.equal(saved.length, 1);
	assert.equal(saved[0]?.query, cleaned);
	assert.deepEqual(termsOf(saved[0]!.query), termsOf(raw));
	const message = { id: 1, role: "user" as const, text: "alpha beta gamma", time: 1 };
	assert.equal(searchMessages([message], raw).length, 1);
	assert.equal(searchMessages([message], saved[0]!.query).length, 1);
});
