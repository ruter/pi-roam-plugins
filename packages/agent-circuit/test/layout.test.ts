import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { CircuitLayout, Rect, Segment } from "../layout.ts";
import {
	CHIP_ASPECT,
	chipAreaForTokens,
	computeCircuitLayout,
	MAX_CHIP_AREA,
	MAX_CHIP_H,
	MAX_CHIP_W,
	MAX_CONTENT_WIDTH,
	MIN_CHIP_AREA,
	MIN_CHIP_H,
	MIN_CHIP_W,
} from "../layout.ts";
import type { AgentNode } from "../model.ts";

function agent(index: number, tokens: number | null): AgentNode {
	const ordinal = index + 1;
	return {
		id: `s:${index + 2}`,
		sessionId: "s" as SessionId,
		conversation: String(index + 2) as ConversationKey,
		role: "subagent",
		name: `worker-${ordinal}`,
		spawnTime: 1_700_000_000_000 + index,
		tokens,
		status: index % 3 === 0 ? "running" : "ok",
		stopped: false,
		archived: index % 5 === 4,
		forked: index % 2 === 1,
		model: "test-model",
		ordinal,
	};
}

function overlaps(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function assertGoodSegment(segment: Segment, label: string): void {
	const dx = Math.abs(segment.x2 - segment.x1);
	const dy = Math.abs(segment.y2 - segment.y1);
	assert.ok(dx > 0 || dy > 0, `${label}: zero-length segment`);
	const orthogonal = dx === 0 || dy === 0;
	const diagonal45 = Math.abs(dx - dy) < 1e-6;
	assert.ok(orthogonal || diagonal45, `${label}: not 90°/45° -> ${JSON.stringify(segment)} (dx=${dx}, dy=${dy})`);
}

function assertLayoutInvariants(containerWidth: number, subagents: readonly AgentNode[]): CircuitLayout {
	const layout = computeCircuitLayout({ width: containerWidth, subagents });
	assert.ok(layout.width <= MAX_CONTENT_WIDTH);
	assert.ok(layout.height > layout.busEndY);
	assert.ok(layout.busX > 0 && layout.busX < layout.width);

	const rects: Rect[] = [layout.main.rect, ...layout.placements.map((p) => p.rect)];
	for (const rect of rects) {
		assert.ok(rect.x >= 0, `rect left out of bounds at width ${containerWidth}`);
		assert.ok(
			rect.x + rect.width <= layout.width + 0.001,
			`rect right out of bounds: ${JSON.stringify(rect)} of ${layout.width}`,
		);
		assert.ok(rect.width > 0 && rect.height > 0);
		assert.ok(rect.y - 5 >= 0, "top package pins stay inside the canvas");
		assert.ok(rect.y + rect.height + 5 <= layout.height, "bottom package pins stay inside the canvas");
	}
	for (let i = 0; i < rects.length; i++) {
		for (let j = i + 1; j < rects.length; j++) {
			assert.equal(
				overlaps(rects[i]!, rects[j]!),
				false,
				`overlap ${i}/${j} count=${subagents.length} width=${containerWidth}`,
			);
		}
	}

	layout.placements.forEach((p, i) => {
		const expectedSide = i % 2 === 0 ? "left" : "right";
		assert.equal(p.side, expectedSide);
		if (expectedSide === "left") {
			assert.ok(p.rect.x + p.rect.width <= layout.busX, "left chip crosses bus");
			assert.equal(p.tickSide, "right");
			assert.ok(p.tickText.x > layout.busX);
		} else {
			assert.ok(p.rect.x >= layout.busX, "right chip crosses bus");
			assert.equal(p.tickSide, "left");
			assert.ok(p.tickText.x < layout.busX);
		}
		// Tick labels (approx <= 34px wide at 8px monospace) stay within the drawing bounds.
		assert.ok(p.tickText.x >= 36 && p.tickText.x <= layout.width - 36, `tick label out of bounds: ${p.tickText.x}`);
		assert.equal(p.tickLabel, `[T${p.node.ordinal}]`);

		assert.ok(p.returnTap.y > p.spawnTap.y, "return junction must be below spawn junction");
		assert.equal(p.returnTap.x, layout.busX);
		assert.equal(p.spawnTap.x, layout.busX);
		assert.equal(p.inputPin.x, p.rect.x + (p.side === "right" ? 0 : p.rect.width));
		assert.equal(p.outputPin.x, p.inputPin.x);
		for (const point of [...p.spawnPoints, ...p.returnPoints]) {
			assert.ok(point.x >= 0 && point.x <= layout.width && point.y >= 0 && point.y <= layout.height);
		}
		if (i + 1 < layout.placements.length) {
			assert.ok(p.returnTap.y < layout.placements[i + 1]!.rect.y);
		}

		for (const [index, seg] of p.spawnSegments.entries()) assertGoodSegment(seg, `spawn[${index}]`);
		for (const [index, seg] of p.returnSegments.entries()) assertGoodSegment(seg, `return[${index}]`);
		assert.ok(p.spawnSegments.length >= 3);
		assert.ok(p.returnSegments.length >= 3);
	});

	for (const crosshair of layout.crosshairs) {
		assert.ok(crosshair.x >= 0 && crosshair.x <= layout.width && crosshair.y >= 0 && crosshair.y <= layout.height);
	}
	return layout;
}

test("chipAreaForTokens: session-relative sqrt(tokens) law, zero/null floor, and single-agent absolute fallback", () => {
	const minArea = MIN_CHIP_AREA;
	const maxArea = MAX_CHIP_AREA;
	const maxTokens = 1_000_000;

	assert.equal(chipAreaForTokens(null, minArea, maxArea, maxTokens), minArea);
	assert.equal(chipAreaForTokens(0, minArea, maxArea, maxTokens), minArea);
	assert.equal(chipAreaForTokens(-50, minArea, maxArea, maxTokens), minArea);
	assert.equal(chipAreaForTokens(maxTokens, minArea, maxArea, maxTokens), maxArea);
	assert.equal(chipAreaForTokens(maxTokens * 100, minArea, maxArea, maxTokens), maxArea);
	// Exact sqrt ratio for interior chips: 4x tokens -> 2x area.
	const t1 = 250_000; // area ratio sqrt(250K / 1M) = 0.5 -> 0.5 * maxArea
	const t2 = 1_000_000;
	assert.ok(chipAreaForTokens(t1, minArea, maxArea, maxTokens) > minArea);
	assert.equal(chipAreaForTokens(t1, minArea, maxArea, maxTokens), maxArea * 0.5);
	assert.equal(chipAreaForTokens(t2, minArea, maxArea, maxTokens), maxArea);
	assert.equal(chipAreaForTokens(62_500, minArea, maxArea, maxTokens), maxArea * 0.25);

	// All zero/null (maxTokens = 0) collapses to minArea.
	assert.equal(chipAreaForTokens(0, minArea, maxArea, 0), minArea);
	assert.equal(chipAreaForTokens(null, minArea, maxArea, 0), minArea);

	// Standalone single-subagent absolute curve does not blow up a tiny 1K subagent.
	const loneTiny = chipAreaForTokens(1_000);
	assert.ok(loneTiny > MIN_CHIP_AREA && loneTiny < MIN_CHIP_AREA + (MAX_CHIP_AREA - MIN_CHIP_AREA) * 0.1);
	assert.equal(chipAreaForTokens(0), MIN_CHIP_AREA);
	assert.equal(chipAreaForTokens(null), MIN_CHIP_AREA);
	assert.equal(chipAreaForTokens(10_000_000), MAX_CHIP_AREA);
	assert.equal(MIN_CHIP_AREA, MIN_CHIP_W * MIN_CHIP_H);
	assert.equal(MAX_CHIP_AREA, MAX_CHIP_W * MAX_CHIP_H);
	void CHIP_ASPECT;
});

test("heavy real-world token scales produce distinct monotonic chip sizes at 280..720px and obey sqrt law", () => {
	for (const scale of [
		[120_000, 480_000, 1_920_000],
		[300_000, 1_200_000, 4_800_000],
	]) {
		for (const containerWidth of [280, 320, 360, 420, 480, 720]) {
			const layout = assertLayoutInvariants(
				containerWidth,
				scale.map((tokens, i) => agent(i, tokens)),
			);
			assert.equal(layout.minChipH, MIN_CHIP_H);
			assert.equal(layout.maxChipH, MAX_CHIP_H);
			assert.equal(layout.minChipW, MIN_CHIP_W);
			assert.equal(layout.minChipW, 84);
			assert.equal(layout.minChipH, 74);

			const [small, mid, large] = layout.placements;
			assert.ok(small && mid && large);
			const renderedAreas = layout.placements.map((p) => p.rect.width * p.rect.height);
			assert.ok(small.area < mid.area && mid.area < large.area);
			assert.ok(
				renderedAreas[0]! < renderedAreas[1]! && renderedAreas[1]! < renderedAreas[2]!,
				`heavy rendered areas ${renderedAreas} at ${containerWidth}`,
			);
			// Unmistakable size contrast (never saturates all chips to maxArea).
			assert.ok(
				renderedAreas[2]! / renderedAreas[0]! >= 2.5,
				`heavy max/min rendered ratio ${renderedAreas[2]! / renderedAreas[0]!} at ${containerWidth}`,
			);
			// The 4x-token middle agent has exactly 2x target area of... here scale is 4x per step and small is floor-
			// clamped only on very narrow panes; mid and large are 0.5 and 1.0 of maxArea (both unclamped interiors).
			assert.ok(Math.abs(large.area / mid.area - 2) < 1e-9, `large/mid = ${large.area / mid.area}`);
			assert.ok(mid.area > layout.minChipW * layout.minChipH, "mid chip is above the minArea floor");
		}
	}

	// Direct unclamped 4x pair across all widths and bounds: both strictly inside [minArea, maxArea].
	for (const containerWidth of [280, 320, 360, 420, 480, 720]) {
		const layout = computeCircuitLayout({
			width: containerWidth,
			subagents: [agent(0, 1), agent(1, 2)],
		});
		const { minChipW, minChipH, maxChipW, maxChipH } = layout;
		const minArea = minChipW * minChipH;
		const maxArea = maxChipW * maxChipH;
		const maxT = 10_000_000;
		// Choose T so sqrt(T/maxT) = 0.4 -> area(T) = 0.4*maxArea and area(4T) = 0.8*maxArea (both unclamped).
		const t = maxT * 0.16;
		const areaT = chipAreaForTokens(t, minArea, maxArea, maxT);
		const area4T = chipAreaForTokens(4 * t, minArea, maxArea, maxT);
		assert.ok(areaT > minArea && area4T < maxArea);
		assert.ok(Math.abs(area4T / areaT - 2) < 1e-9, `area(4T)/area(T) = ${area4T / areaT}`);
	}
});

test("lightweight token scales (500 / 2K / 8K and 800 / 3.2K / 12.8K) are distinct and never all floor-clamped", () => {
	for (const scale of [
		[500, 2_000, 8_000],
		[800, 3_200, 12_800],
	]) {
		for (const containerWidth of [280, 320, 360, 420, 480, 720]) {
			const layout = assertLayoutInvariants(
				containerWidth,
				scale.map((tokens, i) => agent(i, tokens)),
			);
			const minArea = layout.minChipW * layout.minChipH;
			const [a, b, c] = layout.placements;
			assert.ok(a && b && c);
			assert.ok(a.area < b.area && b.area < c.area, `target areas at ${containerWidth}`);
			const rendered = layout.placements.map((p) => p.rect.width * p.rect.height);
			assert.ok(rendered[0]! < rendered[1]! && rendered[1]! < rendered[2]!, `rendered ${rendered}`);
			assert.ok(b.area > minArea && c.area === layout.maxChipW * layout.maxChipH);
			assert.ok(rendered[2]! / rendered[0]! >= 2.5);
		}
	}
});

test("reference schematic scale [14.2K, 48.5K, 136.8K, 84.2K, 31.6K] matches token order and has clear ratio", () => {
	const tokens = [14_200, 48_500, 136_800, 84_200, 31_600];
	const rankOrder = [0, 4, 1, 3, 2]; // ascending token indices: 14.2K, 31.6K, 48.5K, 84.2K, 136.8K
	for (const containerWidth of [280, 320, 360, 420, 480, 720]) {
		const layout = assertLayoutInvariants(
			containerWidth,
			tokens.map((t, i) => agent(i, t)),
		);
		for (let i = 1; i < rankOrder.length; i++) {
			const prev = layout.placements[rankOrder[i - 1]!]!;
			const curr = layout.placements[rankOrder[i]!]!;
			assert.ok(prev.area < curr.area, `area order at ${containerWidth}`);
			assert.ok(
				prev.rect.width * prev.rect.height < curr.rect.width * curr.rect.height,
				`rendered order at ${containerWidth}: ${prev.rect.width}x${prev.rect.height} vs ${curr.rect.width}x${curr.rect.height}`,
			);
		}
		const maxArea = Math.max(...layout.placements.map((p) => p.rect.width * p.rect.height));
		const minArea = Math.min(...layout.placements.map((p) => p.rect.width * p.rect.height));
		const ratio = maxArea / minArea;
		const minRequired = containerWidth <= 360 ? 2.2 : 3.0;
		assert.ok(
			ratio >= minRequired,
			`reference max/min ratio ${ratio.toFixed(2)} >= ${minRequired} at ${containerWidth}`,
		);
	}
});

test("nearly equal tokens [1.0M, 1.05M] render nearly equal areas without exaggeration", () => {
	for (const containerWidth of [320, 420, 600]) {
		const layout = assertLayoutInvariants(containerWidth, [agent(0, 1_000_000), agent(1, 1_050_000)]);
		const [a, b] = layout.placements;
		assert.ok(a && b);
		const ra = a.rect.width * a.rect.height;
		const rb = b.rect.width * b.rect.height;
		assert.ok(Math.abs(ra - rb) / Math.max(ra, rb) < 0.06, `rendered areas ${ra}, ${rb} at ${containerWidth}`);
		assert.ok(b.area / a.area - 1 < 0.03);
	}
});

test("single subagent uses gentle absolute curve and all-zero/null sessions render uniformly at minArea", () => {
	for (const containerWidth of [320, 420, 600]) {
		const tiny = computeCircuitLayout({ width: containerWidth, subagents: [agent(0, 1_000)] });
		const t = tiny.placements[0]!;
		assert.ok(t.area < tiny.minChipW * tiny.minChipH * 1.3, "1K single subagent stays compact");
		assert.ok(t.rect.height <= tiny.minChipH * 1.15 && t.rect.width <= tiny.minChipW * 1.25);

		const huge = computeCircuitLayout({ width: containerWidth, subagents: [agent(0, 2_000_000)] });
		assert.equal(huge.placements[0]!.area, huge.maxChipW * huge.maxChipH);
		assert.ok(huge.placements[0]!.rect.width > t.rect.width || huge.placements[0]!.rect.height > t.rect.height);

		const zeros = assertLayoutInvariants(containerWidth, [agent(0, 0), agent(1, null), agent(2, 0), agent(3, null)]);
		const firstRect = zeros.placements[0]!.rect;
		for (const p of zeros.placements) {
			assert.equal(p.area, zeros.minChipW * zeros.minChipH);
			assert.equal(p.rect.width, firstRect.width);
			assert.equal(p.rect.height, firstRect.height);
		}
	}
});

test("rendered chip area is monotonically non-decreasing with tokens (no rounding inversion)", () => {
	for (const width of [280, 320, 400, 480, 720]) {
		// Hold session maxTokens fixed via a 1M anchor chip and sweep an unclamped interval (never floor-clamped).
		let previousArea = -1;
		const distinctRenderedAreas = new Set<number>();
		for (let tokens = 400_000; tokens <= 406_000; tokens += 1) {
			const layout = computeCircuitLayout({ width, subagents: [agent(0, tokens), agent(1, 1_000_000)] });
			const placement = layout.placements[0]!;
			const minArea = layout.minChipW * layout.minChipH;
			const maxArea = layout.maxChipW * layout.maxChipH;
			const { width: chipW, height: chipH } = placement.rect;
			assert.ok(
				placement.area > minArea && placement.area < maxArea,
				`target area clamped at width ${width}, tokens ${tokens}: ${placement.area} not in (${minArea}, ${maxArea})`,
			);
			const renderedArea = chipW * chipH;
			assert.ok(renderedArea > minArea, `rendered area above floor at ${width}/${tokens}`);
			assert.ok(
				renderedArea >= previousArea - 1e-9,
				`rendered area inverted at width ${width}, tokens ${tokens}: ${renderedArea} < ${previousArea}`,
			);
			previousArea = renderedArea;
			distinctRenderedAreas.add(renderedArea);
		}
		assert.ok(
			distinctRenderedAreas.size > 1,
			`dense sweep exercised multiple distinct rendered areas at width ${width}: ${[...distinctRenderedAreas].join(", ")}`,
		);
		// Broad sweep from tiny to millions.
		let prevBroad = -1;
		for (let tokens = 500; tokens <= 10_000_000; tokens = Math.ceil(tokens * 1.003)) {
			const layout = computeCircuitLayout({ width, subagents: [agent(0, tokens), agent(1, 10_000_000)] });
			const rect = layout.placements[0]!.rect;
			assert.ok(
				rect.width * rect.height >= prevBroad - 1e-9,
				`broad area inversion at width ${width}, tokens ${tokens}`,
			);
			prevBroad = rect.width * rect.height;
		}
	}
});

test("layout across 0/1/2/10/50 agents and narrow/normal/wide widths is non-overlapping with valid traces and sides", () => {
	const tokenSamples = [0, 842, 14_200, 136_800, 55_000, null, 2_000_000, 900_000, 3_000, 18_000];
	for (const count of [0, 1, 2, 10, 50]) {
		const nodes = Array.from({ length: count }, (_, i) => agent(i, tokenSamples[i % tokenSamples.length]!));
		for (const containerWidth of [280, 320, 360, 420, 480, 720, 1280]) {
			const layout = assertLayoutInvariants(containerWidth, nodes);
			if (count === 0) {
				assert.ok(layout.emptyNote);
				assert.ok(layout.busEndY - layout.busStartY < 120, "empty session bus is short and terminated");
			}
		}
	}
});

test("on wide layouts unclamped chip areas match session-relative targets and grow in width and height", () => {
	const tokens = [40_000, 90_000, 160_000, 360_000, 1_440_000];
	const layout = computeCircuitLayout({
		width: 1600,
		subagents: tokens.map((t, i) => agent(i, t)),
	});
	const minArea = layout.minChipW * layout.minChipH;
	const maxArea = layout.maxChipW * layout.maxChipH;
	assert.equal(layout.maxChipW, MAX_CHIP_W);
	for (let i = 0; i < tokens.length; i++) {
		const placement = layout.placements[i]!;
		assert.equal(placement.area, chipAreaForTokens(tokens[i]!, minArea, maxArea, tokens.at(-1)!));
		const actualArea = placement.rect.width * placement.rect.height;
		assert.ok(Math.abs(actualArea - placement.area) / placement.area < 0.005, `${actualArea} vs ${placement.area}`);
	}
	for (let i = 1; i < tokens.length; i++) {
		assert.ok(layout.placements[i]!.area > layout.placements[i - 1]!.area);
		assert.ok(layout.placements[i]!.rect.width > layout.placements[i - 1]!.rect.width);
		assert.ok(layout.placements[i]!.rect.height > layout.placements[i - 1]!.rect.height);
	}
});

test("chip areas are session-relative (normalizing to session max) and layout is deterministic", () => {
	const base = [agent(0, 100_000), agent(1, 200_000), agent(2, 400_000)];
	const a = computeCircuitLayout({ width: 1000, subagents: base });
	const b = computeCircuitLayout({ width: 1000, subagents: base });
	assert.deepEqual(a, b);

	// Uniformly scaling every agent's tokens by 4 preserves the exact same relative chip geometry.
	const scaled = computeCircuitLayout({
		width: 1000,
		subagents: base.map((node, i) => ({ ...node, tokens: (node.tokens ?? 0) * 4, id: `s:${i}` })),
	});
	for (let i = 0; i < base.length; i++) {
		assert.equal(scaled.placements[i]!.area, a.placements[i]!.area);
		assert.deepEqual(scaled.placements[i]!.rect, a.placements[i]!.rect);
	}

	// Raising the session maximum increases maxTokens anchor and shrinks relative chips below max.
	const changed = computeCircuitLayout({
		width: 1000,
		subagents: [base[0]!, { ...base[1]!, tokens: 4_000_000 }, base[2]!],
	});
	assert.ok(changed.placements[0]!.area < a.placements[0]!.area);
	assert.equal(changed.placements[1]!.area, changed.maxChipW * changed.maxChipH);
});
