import { type EpochMs, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationInfo, RunState, SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import type { CircuitSnapshot } from "./contract.ts";

export type AgentStatus = "ok" | "running" | "failed";

export type AgentNode = {
	readonly id: string;
	readonly sessionId: SessionId;
	readonly conversation: ConversationKey;
	readonly role: "main" | "subagent";
	readonly name: string;
	readonly spawnTime: number | null;
	readonly tokens: number | null;
	readonly status: AgentStatus;
	readonly stopped: boolean;
	readonly archived: boolean;
	readonly forked: boolean;
	readonly model: string | null;
	/** 1-based spawn order (`[T1]`, `[T2]`…); `0` for MAIN. Assigned before archived filtering. */
	readonly ordinal: number;
};

export type CircuitModel = {
	readonly main: AgentNode;
	/** Every known subagent in canonical order with its permanent ordinal. */
	readonly subagents: readonly AgentNode[];
	/** The subagents shown after the archived filter. */
	readonly visible: readonly AgentNode[];
	/** Exact sum of MAIN plus all active & archived subagents, or `null` when any counted token total is unknown. */
	readonly totalTokens: number | null;
	readonly subagentCount: number;
	readonly archivedCount: number;
	readonly hasArchived: boolean;
};

/** `listOf` members reach a page as `{ rows, moreAfter }`; pure callers may pass plain arrays. */
export type RowsInput<T> = readonly T[] | { readonly rows: readonly T[] } | null | undefined;

export function rowsOf<T>(input: RowsInput<T>): readonly T[] {
	if (input === null || input === undefined) return [];
	if (Array.isArray(input)) return input;
	return (input as { readonly rows: readonly T[] }).rows;
}

/**
 * Numeric conversation key allocation order (`"2" < "10" < "100"`): decimal length first, then lexicographic.
 */
export function compareConversationKeys(a: string, b: string): number {
	if (a === b) return 0;
	if (a.length !== b.length) return a.length - b.length;
	return a < b ? -1 : 1;
}

/**
 * Strict weak ordering for subagent spawn order: known timestamps ascending (ties by numeric key), then unknown
 * timestamps ordered by numeric key. Never mixes key-only comparison with timestamp comparison on the same pair type.
 */
export function compareSubagentNodes(
	a: Pick<AgentNode, "spawnTime" | "conversation">,
	b: Pick<AgentNode, "spawnTime" | "conversation">,
): number {
	const aKnown = a.spawnTime !== null;
	const bKnown = b.spawnTime !== null;
	if (aKnown && bKnown) {
		if (a.spawnTime !== b.spawnTime) return a.spawnTime! - b.spawnTime!;
		return compareConversationKeys(a.conversation, b.conversation);
	}
	if (aKnown !== bKnown) return aKnown ? -1 : 1;
	return compareConversationKeys(a.conversation, b.conversation);
}

/** Maps a session run state and its last activity time to a chip's LED state. */
export function mapRunStatus(
	run: Pick<RunState, "kind"> | { readonly kind: string } | undefined,
	lastActivityAt: number | EpochMs,
	options?: { readonly idleWithoutActivity?: "ok" | "running" },
): { status: AgentStatus; stopped: boolean } {
	switch (run?.kind) {
		case "busy":
			return { status: "running", stopped: false };
		case "idle":
			if (lastActivityAt === NO_TIME && (options?.idleWithoutActivity ?? "running") === "running") {
				return { status: "running", stopped: false };
			}
			return { status: "ok", stopped: false };
		case "failed":
			return { status: "failed", stopped: false };
		case "stopped":
			return { status: "failed", stopped: true };
		default:
			return { status: "ok", stopped: false };
	}
}

function trimmedFixed(value: number, digits: number): string {
	return value.toFixed(digits).replace(/\.?0+$/, "");
}

/** Engineering-format token count: `0`, `842`, `14.2K`, `136.8K`, `1.25M`, or `—` when unknown. */
export function formatTokens(tokens: number | null | undefined): string {
	if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) return "—";
	const value = Math.trunc(Math.max(0, tokens));
	if (value < 1_000) return String(value);
	if (value < 1_000_000) return `${trimmedFixed(value / 1_000, 1)}K`;
	return `${trimmedFixed(value / 1_000_000, 2)}M`;
}

function modelName(choice: ModelChoice | null | undefined): string | null {
	return choice?.model ?? null;
}

export type CircuitModelInput = {
	readonly sessionId: SessionId;
	readonly main?: ConversationKey | null;
	/** Fallback main conversation (the view's `conversation` prop) when neither AgentKind nor metrics report `main`. */
	readonly fallbackMain?: ConversationKey;
	readonly conversations?: RowsInput<ConversationInfo>;
	readonly subagents?: RowsInput<SubagentRow>;
	readonly archivedSubagents?: RowsInput<SubagentRow>;
	readonly metrics?: CircuitSnapshot | null;
	readonly showArchived?: boolean;
};

/** Joins `AgentKind` state and the worker's `SessionCircuitMetrics` snapshot into schematic nodes. */
export function buildCircuitModel(input: CircuitModelInput): CircuitModel {
	const sessionId = input.sessionId;
	const conversations = rowsOf(input.conversations);
	const activeRows = rowsOf(input.subagents);
	const archivedRows = rowsOf(input.archivedSubagents);
	const mainKey = input.main ?? input.metrics?.main ?? input.fallbackMain ?? ("1" as ConversationKey);

	const conversationByKey = new Map<string, ConversationInfo>();
	for (const row of conversations)
		if (!conversationByKey.has(row.conversation)) conversationByKey.set(row.conversation, row);

	const metricsByKey = new Map<string, { tokens: number | null; spawnTime: number | null }>();
	for (const row of input.metrics?.rows ?? []) metricsByKey.set(row.conversation, row);

	// Deduplicate by conversation key: active membership wins over archived if the two lists momentarily overlap.
	const byConversation = new Map<string, { row: SubagentRow; archived: boolean }>();
	for (const row of archivedRows) {
		if (row.conversation !== mainKey) byConversation.set(row.conversation, { row, archived: true });
	}
	for (const row of activeRows) {
		if (row.conversation !== mainKey) byConversation.set(row.conversation, { row, archived: false });
	}

	const mainInfo = conversationByKey.get(mainKey) ?? activeRows.find((r) => r.conversation === mainKey);
	const mainStatus = mapRunStatus(mainInfo?.run, mainInfo?.lastActivityAt ?? NO_TIME, { idleWithoutActivity: "ok" });
	const mainMetric = metricsByKey.get(mainKey);
	const main: AgentNode = {
		id: `${sessionId}:${mainKey}`,
		sessionId,
		conversation: mainKey,
		role: "main",
		name: "MAIN",
		spawnTime: mainMetric?.spawnTime ?? null,
		tokens: mainMetric?.tokens ?? null,
		status: mainStatus.status,
		stopped: mainStatus.stopped,
		archived: false,
		forked: false,
		model: modelName(mainInfo?.model),
		ordinal: 0,
	};

	const all = [...byConversation.values()].map(({ row, archived }): AgentNode => {
		const info = conversationByKey.get(row.conversation);
		const metric = metricsByKey.get(row.conversation);
		const status = mapRunStatus(row.run, row.lastActivityAt);
		return {
			id: `${sessionId}:${row.conversation}`,
			sessionId,
			conversation: row.conversation,
			role: "subagent",
			name: row.name || info?.name || row.conversation,
			spawnTime: metric?.spawnTime ?? null,
			tokens: metric?.tokens ?? null,
			status: status.status,
			stopped: status.stopped,
			archived,
			forked: row.forked,
			model: modelName(row.model) ?? modelName(info?.model),
			ordinal: 0,
		};
	});

	const sorted = [...all].sort(compareSubagentNodes);
	const numbered = sorted.map((node, index) => ({ ...node, ordinal: index + 1 }));

	const showArchived = input.showArchived ?? true;
	const visible = showArchived ? numbered : numbered.filter((node) => !node.archived);
	const archivedCount = numbered.filter((node) => node.archived).length;
	const countedTokens = [main.tokens, ...numbered.map((node) => node.tokens)];
	const totalTokens = countedTokens.every((value): value is number => value !== null)
		? countedTokens.reduce((sum, value) => sum + value, 0)
		: null;

	return {
		main,
		subagents: numbered,
		visible,
		totalTokens,
		subagentCount: numbered.length,
		archivedCount,
		hasArchived: archivedCount > 0,
	};
}

/**
 * Active highlight key: a visible hovered key wins over focus; a stale/invisible hovered key falls back to a
 * visible focused key, else `null`.
 */
export function resolveActiveKey(
	hoveredKey: string | null,
	focusedKey: string | null,
	mainKey: string,
	visibleSubagentKeys: ReadonlySet<string>,
): string | null {
	const isVisible = (key: string | null): key is string =>
		key !== null && (key === mainKey || visibleSubagentKeys.has(key));
	if (isVisible(hoveredKey)) return hoveredKey;
	if (isVisible(focusedKey)) return focusedKey;
	return null;
}
