export type Rect = { left: number; right: number; top: number; bottom: number };

/** Align the card's actual center to the actual tick center; only viewport collisions may shift it. */
export function placePreview(
	anchor: Rect,
	width: number,
	height: number,
	viewport: { width: number; height: number; top?: number },
) {
	const margin = 8;
	const viewportTop = viewport.top ?? 0;
	const center = (anchor.top + anchor.bottom) / 2;
	const maximumTop = Math.max(viewportTop + margin, viewportTop + viewport.height - height - margin);
	const top = Math.max(viewportTop + margin, Math.min(maximumTop, center - height / 2));
	const preferredLeft = anchor.right + 8;
	const leftCandidate = preferredLeft + width <= viewport.width - margin ? preferredLeft : anchor.left - width - 8;
	const left = Math.max(margin, Math.min(Math.max(margin, viewport.width - width - margin), leftCandidate));
	return { top, left };
}

/** Clicking an entry centers that exact row, not merely the closest visible row. Tall rows reveal their beginning. */
export function entryScrollTarget(
	scrollTop: number,
	maximum: number,
	reversed: boolean,
	row: Rect,
	viewport: Rect,
): number {
	const height = viewport.bottom - viewport.top;
	const rowHeight = row.bottom - row.top;
	const delta =
		rowHeight > height * 0.7
			? row.top - viewport.top - 24
			: (row.top + row.bottom - viewport.top - viewport.bottom) / 2;
	const range = Math.max(0, maximum);
	return Math.max(reversed ? -range : 0, Math.min(reversed ? 0 : range, scrollTop + delta));
}
