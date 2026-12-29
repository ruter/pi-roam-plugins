import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { CircuitLayout, Rect, Segment } from "../layout.ts";
import {
	CHIP_AREA_FACTOR,
	CHIP_ASPECT,
	chipAreaForTokens,
	computeCircuitLayout,
	MAX_CHIP_AREA,
	MAX_CHIP_H,
	MAX_CONTENT_WIDTH,
	MIN_CHIP_AREA,
	MIN_CHIP_H,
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

test("chipAreaForTokens follows the fixed sqrt(tokens) law and clamps to its bounds", () => {
	assert.equal(chipAreaForTokens(null), MIN_CHIP_AREA);
	assert.equal(chipAreaForTokens(0), MIN_CHIP_AREA);
	assert.equal(chipAreaForTokens(-50), MIN_CHIP_AREA);
	assert.equal(chipAreaForTokens(1_000_000), MAX_CHIP_AREA);
	assert.equal(chipAreaForTokens(100_000_000), MAX_CHIP_AREA);

	const midTokens = 10_000;
	const area = chipAreaForTokens(midTokens);
	assert.ok(area > MIN_CHIP_AREA && area < MAX_CHIP_AREA);
	assert.equal(area, CHIP_AREA_FACTOR * Math.sqrt(midTokens));
});

test("chip areas are strictly monotonic at 280..720px, keep readable heights, and scale as sqrt(tokens)", () => {
	for (const containerWidth of [280, 320, 360, 420, 480, 720]) {
		const layout = assertLayoutInvariants(containerWidth, [agent(0, 0), agent(1, 15_000), agent(2, 140_000)]);
		assert.equal(layout.minChipH, MIN_CHIP_H);
		assert.equal(layout.maxChipH, MAX_CHIP_H);
		assert.ok(layout.minChipH >= 96 && layout.minChipH <= 118, `minH ${layout.minChipH}`);
		assert.ok(layout.maxChipH >= 156 && layout.maxChipH <= 190, `maxH ${layout.maxChipH}`);

		const [a0, a15k, a140k] = layout.placements;
		assert.ok(a0 && a15k && a140k);
		const renderedAreas = layout.placements.map((p) => p.rect.width * p.rect.height);
		assert.ok(a0.area < a15k.area && a15k.area < a140k.area, `areas ${layout.placements.map((p) => p.area)}`);
		assert.ok(
			renderedAreas[0]! < renderedAreas[1]! && renderedAreas[1]! < renderedAreas[2]!,
			`rendered areas ${renderedAreas} at ${containerWidth}`,
		);
		for (const p of layout.placements) {
			assert.ok(Math.abs(p.rect.width * p.rect.height - p.area) / p.area < 0.005, "area preserved by rect");
			assert.ok(p.rect.width >= layout.minChipW - 0.01 && p.rect.width <= layout.maxChipW + 0.01);
			assert.ok(p.rect.height >= layout.minChipH - 0.05 && p.rect.height <= layout.maxChipH + 0.05);
		}

		// Unclamped sqrt(tokens) law: quadrupling tokens doubles area at every width.
		const lawLayout = computeCircuitLayout({
			width: containerWidth,
			subagents: [agent(0, 9_500), agent(1, 38_000)],
		});
		const [small, large] = lawLayout.placements;
		assert.ok(small && large);
		assert.ok(small.area > lawLayout.minChipW * lawLayout.minChipH, "T is above the min area clamp");
		assert.ok(large.area < lawLayout.maxChipW * lawLayout.maxChipH, "4T is below the max area clamp");
		assert.ok(Math.abs(large.area / small.area - 2) < 1e-9, `area(4T)/area(T) = ${large.area / small.area}`);

		void CHIP_ASPECT;
	}
});

test("rendered chip area is monotonically non-decreasing with tokens around rounding boundaries", () => {
	for (const width of [320, 400, 480, 720]) {
		let previousArea = -1;
		for (let tokens = 20_000; tokens <= 26_000; tokens += 1) {
			const layout = computeCircuitLayout({ width, subagents: [agent(0, tokens)] });
			const { width: chipW, height: chipH } = layout.placements[0]!.rect;
			const renderedArea = chipW * chipH;
			assert.ok(
				renderedArea >= previousArea - 1e-9,
				`rendered area inverted at width ${width}, tokens ${tokens}: ${renderedArea} < ${previousArea}`,
			);
			previousArea = renderedArea;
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

test("on wide layouts unclamped chip areas match target areas and chip width grows with tokens", () => {
	const tokens = [10_000, 16_000, 25_000, 40_000, 64_000];
	const layout = computeCircuitLayout({
		width: 1600,
		subagents: tokens.map((t, i) => agent(i, t)),
	});
	for (let i = 0; i < tokens.length; i++) {
		const placement = layout.placements[i]!;
		assert.equal(placement.area, chipAreaForTokens(tokens[i]!));
		const actualArea = placement.rect.width * placement.rect.height;
		assert.ok(Math.abs(actualArea - placement.area) / placement.area < 0.005, `${actualArea} vs ${placement.area}`);
	}
	for (let i = 1; i < tokens.length; i++) {
		assert.ok(layout.placements[i]!.area > layout.placements[i - 1]!.area);
		assert.ok(layout.placements[i]!.rect.width > layout.placements[i - 1]!.rect.width);
	}

	// Clamped extremes share the exact wide bounds area even on wide panes.
	const clamped = computeCircuitLayout({ width: 1600, subagents: [agent(0, 0), agent(1, 999_999_999)] });
	assert.equal(clamped.placements[0]!.area, MIN_CHIP_AREA);
	assert.equal(clamped.placements[1]!.area, MAX_CHIP_AREA);
});

test("a chip's size depends only on its own tokens (no cross-chip renormalization) and layout is deterministic", () => {
	const base = [agent(0, 10_000), agent(1, 20_000), agent(2, 30_000)];
	const a = computeCircuitLayout({ width: 1000, subagents: base });
	const b = computeCircuitLayout({ width: 1000, subagents: base });
	assert.deepEqual(a, b);

	const changed = computeCircuitLayout({
		width: 1000,
		subagents: [base[0]!, { ...base[1]!, tokens: 500_000 }, base[2]!],
	});
	assert.equal(changed.placements[0]!.rect.width, a.placements[0]!.rect.width);
	assert.equal(changed.placements[0]!.rect.height, a.placements[0]!.rect.height);
	assert.equal(changed.placements[2]!.rect.width, a.placements[2]!.rect.width);
	assert.equal(changed.placements[2]!.rect.height, a.placements[2]!.rect.height);
	assert.equal(changed.placements[1]!.area, MAX_CHIP_AREA);
});
