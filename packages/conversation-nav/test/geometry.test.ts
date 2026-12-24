import assert from "node:assert/strict";
import test from "node:test";
import { entryScrollTarget, placePreview } from "../geometry.ts";

test("a clicked visible entry is still explicitly centered by its own geometry", () => {
	const viewport = { left: 0, right: 800, top: 0, bottom: 600 };
	const target = { left: 0, right: 800, top: 80, bottom: 160 };
	const other = { left: 0, right: 800, top: 300, bottom: 380 };
	assert.equal(entryScrollTarget(1200, 2000, false, target, viewport), 1020);
	assert.notEqual(
		entryScrollTarget(1200, 2000, false, target, viewport),
		entryScrollTarget(1200, 2000, false, other, viewport),
	);
});

test("entry placement handles reversed scrolling and tall entries", () => {
	const viewport = { left: 0, right: 800, top: 0, bottom: 600 };
	assert.equal(entryScrollTarget(-200, 1500, true, { left: 0, right: 800, top: 50, bottom: 150 }, viewport), -400);
	assert.equal(entryScrollTarget(800, 2000, false, { left: 0, right: 800, top: -30, bottom: 870 }, viewport), 746);
});

test("preview center stays on hovered tick for different card heights", () => {
	const anchor = { left: 20, right: 68, top: 480, bottom: 492 };
	for (const height of [80, 140, 220]) {
		const position = placePreview(anchor, 400, height, { width: 1440, height: 1000 });
		assert.equal(position.top + height / 2, (anchor.top + anchor.bottom) / 2);
		assert.equal(position.left, anchor.right + 8);
	}
});

test("preview follows actual tick movement instead of turn index estimates", () => {
	const first = placePreview({ left: 20, right: 68, top: 480, bottom: 492 }, 400, 140, { width: 1440, height: 1000 });
	const second = placePreview({ left: 20, right: 68, top: 504, bottom: 516 }, 400, 140, { width: 1440, height: 1000 });
	assert.equal(second.top - first.top, 24);
});

test("preview only shifts away from the tick center to avoid viewport clipping", () => {
	assert.equal(
		placePreview({ left: 20, right: 68, top: 0, bottom: 12 }, 400, 140, { width: 1440, height: 1000 }).top,
		8,
	);
	assert.equal(
		placePreview({ left: 20, right: 68, top: 980, bottom: 992 }, 400, 140, { width: 1440, height: 1000 }).top,
		852,
	);
});
