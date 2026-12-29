import type { AgentNode } from "./model.ts";

export type Point = { readonly x: number; readonly y: number };
export type Rect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
export type Segment = { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number };

export const CHIP_ASPECT = 1.26;
/** Reference bounds for `chipAreaForTokens` when called without container-specific bounds. */
export const MIN_CHIP_AREA = 6_216;
export const MAX_CHIP_AREA = 45_600;

/** Package bounds for narrow sidebars through wide panes. */
export const MIN_CHIP_W = 84;
export const MIN_CHIP_H = 74;
export const MAX_CHIP_W = 228;
export const MAX_CHIP_H = 200;

/** Token scale at which a single lone subagent reaches `maxArea` in the absolute fallback. */
const SINGLE_AGENT_FULL_TOKENS = 500_000;

export const MAX_CONTENT_WIDTH = 720;
export const MIN_CONTENT_WIDTH = 248;

function clamp(min: number, value: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export type ChipPlacement = {
	readonly node: AgentNode;
	readonly side: "left" | "right";
	/** Unscaled target area from the session-relative sqrt(tokens) law within container bounds. */
	readonly area: number;
	readonly rect: Rect;
	readonly inputPin: Point;
	readonly outputPin: Point;
	readonly spawnTap: Point;
	readonly returnTap: Point;
	readonly spawnPoints: readonly Point[];
	readonly returnPoints: readonly Point[];
	readonly spawnPath: string;
	readonly returnPath: string;
	readonly spawnSegments: readonly Segment[];
	readonly returnSegments: readonly Segment[];
	readonly tickSide: "left" | "right";
	readonly tickLine: Segment;
	readonly tickText: Point;
	readonly tickTextAnchor: "start" | "end";
	readonly tickLabel: string;
	readonly code: string;
	readonly compact: boolean;
};

export type CircuitLayout = {
	readonly width: number;
	readonly height: number;
	readonly busX: number;
	readonly busStartY: number;
	readonly busEndY: number;
	readonly groundY: number;
	readonly main: { readonly rect: Rect; readonly bottom: Point };
	readonly corridor: number;
	readonly minChipW: number;
	readonly maxChipW: number;
	readonly minChipH: number;
	readonly maxChipH: number;
	readonly placements: readonly ChipPlacement[];
	readonly chevronYs: readonly number[];
	readonly crosshairs: readonly Point[];
	readonly emptyNote?: { readonly x: number; readonly y: number; readonly kind: "empty" | "allArchived" };
};
/**
 * Chip area law (area ∝ sqrt(tokens), clamped to `[minArea, maxArea]`).
 *
 * - When `maxTokens` (the session maximum positive token count) is `> 0`, anchors `sqrt(maxTokens)`
 *   to `maxArea`: `area = clamp(minArea, maxArea * sqrt(tokens) / sqrt(maxTokens), maxArea)`. This keeps
 *   relative sizes crisp at every scale (1K–50K lightweight sessions and 100K–5M+ heavy sessions)
 *   without saturating `maxArea`, and preserves the exact `√Tokens` ratio between unclamped chips.
 * - When `maxTokens === 0` (all tokens are `0` or unknown), returns `minArea`.
 * - When `maxTokens` is omitted (e.g. a single-subagent session), uses a smooth absolute curve so a
 *   lone tiny subagent renders compactly instead of inflating to full `maxArea`.
 */
export function chipAreaForTokens(
	tokens: number | null,
	minArea: number = MIN_CHIP_AREA,
	maxArea: number = MAX_CHIP_AREA,
	maxTokens?: number,
): number {
	const root = Math.sqrt(Math.max(0, tokens ?? 0));
	if (maxTokens !== undefined) {
		if (maxTokens <= 0 || !Number.isFinite(maxTokens)) return minArea;
		return clamp(minArea, (maxArea * root) / Math.sqrt(maxTokens), maxArea);
	}
	const fraction = Math.min(1, root / Math.sqrt(SINGLE_AGENT_FULL_TOKENS));
	return clamp(minArea, minArea + (maxArea - minArea) * fraction, maxArea);
}

export function pointsToPath(points: readonly Point[]): string {
	return points.map((p, index) => `${index === 0 ? "M" : "L"}${round(p.x)} ${round(p.y)}`).join(" ");
}

export function segmentsFromPoints(points: readonly Point[]): Segment[] {
	const out: Segment[] = [];
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1]!;
		const b = points[i]!;
		if (round(a.x) !== round(b.x) || round(a.y) !== round(b.y)) {
			out.push({ x1: round(a.x), y1: round(a.y), x2: round(b.x), y2: round(b.y) });
		}
	}
	return out;
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}

function r0(value: number): number {
	return Math.round(value);
}

/**
 * Lays out the vertical double-rail main bus, centered `MAIN` package, alternating subagent IC packages on left and
 * right, their 45°/90° spawn and return traces, and the `[Tn]` bus junction ticks on the opposite side.
 * For 2+ subagents, chip area is session-relative (`sqrt(tokens)` normalized to the largest visible subagent's
 * tokens and clamped to container bounds); a lone subagent uses a smooth absolute curve.
 */
export function computeCircuitLayout(options: {
	readonly width: number;
	readonly subagents: readonly AgentNode[];
	readonly emptyKind?: "empty" | "allArchived";
}): CircuitLayout {
	const rawWidth = Number.isFinite(options.width) && options.width > 0 ? options.width : 480;
	// The board's horizontal padding is 10px per side, so rawWidth - 20 is the drawable width.
	const width = r0(clamp(MIN_CONTENT_WIDTH, rawWidth - 20, MAX_CONTENT_WIDTH));
	const busX = r0(width / 2);

	const mainW = r0(Math.min(236, Math.max(148, width * 0.48)));
	const mainH = 76;
	const mainX = r0(busX - mainW / 2);
	const mainY = 24;
	const mainRect: Rect = { x: mainX, y: mainY, width: mainW, height: mainH };
	const busStartY = mainY + mainH;

	// A compact corridor leaves >= 104px of side room even at a 280px pane.
	const corridor = r0(clamp(20, width * 0.075, 44));
	const marginX = 6;
	const sideRoom = busX - corridor - marginX;
	const maxW = Math.floor(Math.min(sideRoom, MAX_CHIP_W));
	const minW = Math.min(maxW, MIN_CHIP_W);
	const minH = MIN_CHIP_H;
	const maxH = MAX_CHIP_H;
	const minArea = minW * minH;
	const maxArea = maxW * maxH;

	const rowGap = 38;

	let maxTokens = 0;
	for (const node of options.subagents) {
		if (node.tokens !== null && Number.isFinite(node.tokens) && node.tokens > maxTokens) {
			maxTokens = node.tokens;
		}
	}
	const sessionMaxTokens = options.subagents.length === 1 ? undefined : maxTokens;

	const placements: ChipPlacement[] = [];
	let previousBottom = 0;

	options.subagents.forEach((node, index) => {
		const side: "left" | "right" = index % 2 === 0 ? "left" : "right";
		const dir = side === "right" ? 1 : -1;
		const area = chipAreaForTokens(node.tokens, minArea, maxArea, sessionMaxTokens);
		// Keep both width and height within [minW..maxW] x [minH..maxH] while area stays exact.
		// Round width and height independently from the unrounded rawW: rawW and area/rawW both grow
		// monotonically with area, so rounded chipW * chipH never inverts at a chipW rounding step.
		const lowerW = Math.max(minW, area / maxH);
		const upperW = Math.min(maxW, area / minH);
		const rawW = clamp(lowerW, Math.sqrt(area * CHIP_ASPECT), Math.max(lowerW, upperW));
		const chipW = round(clamp(minW, rawW, maxW));
		const chipH = round(clamp(minH, area / rawW, maxH));

		const top = index === 0 ? busStartY + 54 : previousBottom + rowGap;
		const chipX = side === "right" ? busX + corridor : busX - corridor - chipW;
		const rect: Rect = { x: chipX, y: top, width: chipW, height: chipH };
		previousBottom = top + chipH;

		// Chip bus-facing edge is at `busX + dir * corridor`.
		const pinEdgeX = busX + dir * corridor;
		const inPinY = r0(top + chipH * 0.3);
		const outPinY = r0(top + chipH * 0.68);

		// Spawn: bus tap -> horizontal -> 45° -> horizontal into input pin.
		const rise = Math.max(4, Math.min(8, r0(corridor * 0.25)));
		const spawnStub = 5;
		const spawnTap: Point = { x: busX, y: inPinY - rise };
		const spawnPoints: Point[] = [
			spawnTap,
			{ x: pinEdgeX - dir * (spawnStub + rise), y: spawnTap.y },
			{ x: pinEdgeX - dir * spawnStub, y: inPinY },
			{ x: pinEdgeX, y: inPinY },
		];

		// Return: output pin -> horizontal -> 45° -> horizontal down into bus below the spawn junction.
		const retDrop = 7;
		const retStub = 5;
		const returnTap: Point = { x: busX, y: outPinY + retDrop };
		const returnPoints: Point[] = [
			{ x: pinEdgeX, y: outPinY },
			{ x: pinEdgeX - dir * retStub, y: outPinY },
			{ x: pinEdgeX - dir * (retStub + retDrop), y: outPinY + retDrop },
			{ x: busX, y: returnTap.y },
		];

		// `[Tn]` junction tick on the opposite side of the bus from this chip.
		const tickDir = -dir;
		const tickSide: "left" | "right" = tickDir > 0 ? "right" : "left";
		const tickLine: Segment = {
			x1: busX + tickDir * 4,
			y1: spawnTap.y,
			x2: busX + tickDir * 9,
			y2: spawnTap.y,
		};
		const ordinalCode = String(node.ordinal).padStart(2, "0");

		placements.push({
			node,
			side,
			area,
			rect,
			inputPin: { x: pinEdgeX, y: inPinY },
			outputPin: { x: pinEdgeX, y: outPinY },
			spawnTap,
			returnTap,
			spawnPoints,
			returnPoints,
			spawnPath: pointsToPath(spawnPoints),
			returnPath: pointsToPath(returnPoints),
			spawnSegments: segmentsFromPoints(spawnPoints),
			returnSegments: segmentsFromPoints(returnPoints),
			tickSide,
			tickLine,
			tickText: { x: busX + tickDir * 12, y: spawnTap.y + 3 },
			tickTextAnchor: tickDir > 0 ? "start" : "end",
			tickLabel: `[T${node.ordinal}]`,
			code: ordinalCode,
			compact: chipW < 130,
		});
	});

	const hasRows = placements.length > 0;
	const busEndY = hasRows ? r0(previousBottom + 48) : busStartY + 88;
	const groundY = busEndY;
	const height = hasRows ? busEndY + 32 : busEndY + 64;

	const chevronYs: number[] = [];
	for (let y = busStartY + 18; y <= busEndY - 22; y += 30) chevronYs.push(y);

	const crosshairs: Point[] = [
		{ x: 15, y: 15 },
		{ x: width - 15, y: 15 },
		{ x: 15, y: height - 15 },
		{ x: width - 15, y: height - 15 },
	];

	return {
		width,
		height,
		busX,
		busStartY,
		busEndY,
		groundY,
		main: { rect: mainRect, bottom: { x: busX, y: busStartY } },
		corridor,
		minChipW: minW,
		maxChipW: maxW,
		minChipH: minH,
		maxChipH: maxH,
		placements,
		chevronYs,
		crosshairs,
		...(hasRows ? {} : { emptyNote: { x: busX, y: busEndY + 34, kind: options.emptyKind ?? "empty" } }),
	};
}
