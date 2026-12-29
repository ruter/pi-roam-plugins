import type { UsageState } from "@earendil-works/pi-roam/v1/worker";

function nonNegative(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Tokens one usage bucket reports: its valid nonnegative `totalTokens` when present, else
 * `input + output + cacheRead + cacheWrite`. Sub-counters (`reasoning`, `imageOutput`, `cacheWrite1h`) are never
 * added on top, so no token is counted twice.
 */
export function bucketTokens(bucket: unknown): number {
	if (bucket === null || typeof bucket !== "object" || Array.isArray(bucket)) return 0;
	const record = bucket as Record<string, unknown>;
	const total = record.totalTokens;
	if (typeof total === "number" && Number.isFinite(total) && total >= 0) return total;
	return (
		nonNegative(record.input) +
		nonNegative(record.output) +
		nonNegative(record.cacheRead) +
		nonNegative(record.cacheWrite)
	);
}

function bucketGroupTokens(group: unknown): number {
	if (group === null || typeof group !== "object" || Array.isArray(group)) return 0;
	let sum = 0;
	for (const value of Object.values(group)) sum += bucketTokens(value);
	return sum;
}

/**
 * Total tokens of a conversation's Durable `UsageState` ledger (`{ models, tools }`). An empty or missing ledger
 * sums to `0`; the answer is a nonnegative integer.
 */
export function sumUsageTokens(state: UsageState | unknown): number {
	if (state === null || typeof state !== "object" || Array.isArray(state)) return 0;
	const record = state as Record<string, unknown>;
	const sum = bucketGroupTokens(record.models) + bucketGroupTokens(record.tools);
	return Math.max(0, Math.trunc(sum));
}
