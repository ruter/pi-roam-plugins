import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketTokens, sumUsageTokens } from "../usage.ts";

test("sums models and tools buckets using valid nonnegative totalTokens first", () => {
	const total = sumUsageTokens({
		models: {
			"prov/a": { input: 100, output: 50, cacheRead: 20, cacheWrite: 5, totalTokens: 175 },
			"prov/b": { input: 30, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 40 },
		},
		tools: {
			read: { input: 0, output: 12, totalTokens: 12 },
		},
	});
	assert.equal(total, 227);
});

test("falls back to input + output + cacheRead + cacheWrite when totalTokens is absent or invalid", () => {
	for (const bad of [undefined, -5, Number.NaN, Number.POSITIVE_INFINITY, "100", null]) {
		const usage = {
			input: 100,
			output: 20,
			cacheRead: 30,
			cacheWrite: 10,
			...(bad === undefined ? {} : { totalTokens: bad }),
			reasoning: 999,
			imageOutput: 888,
			cacheWrite1h: 777,
		};
		assert.equal(bucketTokens(usage), 160, `bad totalTokens ${String(bad)}`);
	}
	// A valid totalTokens wins even when its components sum differently.
	assert.equal(
		bucketTokens({ input: 100, output: 100, totalTokens: 50, reasoning: 40, imageOutput: 10, cacheWrite1h: 5 }),
		50,
	);
});

test("never double-counts reasoning, imageOutput or cacheWrite1h", () => {
	const usage = {
		models: {
			m: {
				input: 100,
				output: 200,
				reasoning: 150,
				imageOutput: 80,
				cacheWrite: 50,
				cacheWrite1h: 40,
				cacheRead: 30,
			},
		},
		tools: {},
	};
	// Fallback path: 100 + 200 + 30 + 50 = 380, excluding reasoning, imageOutput and cacheWrite1h.
	assert.equal(sumUsageTokens(usage), 380);
	// totalTokens path uses reported total only.
	usage.models.m = { ...usage.models.m, totalTokens: 380 } as never;
	assert.equal(sumUsageTokens(usage), 380);
});

test("handles empty, missing or malformed ledgers and buckets safely", () => {
	assert.equal(sumUsageTokens(undefined), 0);
	assert.equal(sumUsageTokens(null), 0);
	assert.equal(sumUsageTokens({}), 0);
	assert.equal(sumUsageTokens({ models: {}, tools: {} }), 0);
	assert.equal(sumUsageTokens({ models: [], tools: "bad" } as never), 0);
	assert.equal(
		sumUsageTokens({
			models: {
				empty: {},
				nullish: null,
				arr: [1, 2, 3],
				badNumbers: { input: -10, output: Number.NaN, cacheRead: -2, cacheWrite: Number.NEGATIVE_INFINITY },
			},
			tools: { broken: undefined },
		}),
		0,
	);
});

test("clamps to nonnegative integers after summing fractional components", () => {
	const sum = sumUsageTokens({
		models: {
			a: { input: 10.6, output: 2.2 },
			b: { totalTokens: 4.9 },
		},
	});
	// Fractions summed then truncated: 12.8 + 4.9 = 17.7 -> 17.
	assert.equal(sum, 17);
	assert.ok(Number.isInteger(sum));
	assert.equal(sumUsageTokens({ models: { a: { totalTokens: 0 } } }), 0);
});
