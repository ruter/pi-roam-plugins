import type { ComposerValue } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { type StashSegments, StashSegments as StashSegmentsSchema, stashProblem } from "./contract.ts";

export type TextRange = { start: number; end: number };

/** A deletion may be restored once. Failed editor writes leave it available to retry. */
export function restoreDeletionOnce(
	buffer: { current: ComposerValue },
	insert: (value: ComposerValue) => boolean,
): boolean {
	if (!buffer.current.length) return false;
	if (!insert(buffer.current)) return false;
	buffer.current = [];
	return true;
}

export function valueLength(value: ComposerValue): number {
	return value.reduce((size, part) => size + (typeof part === "string" ? part.length : 1), 0);
}

export function offsetText(value: ComposerValue): string {
	return value.map((part) => (typeof part === "string" ? part : "\ufffc")).join("");
}

/** Preserve complete chips and cut text at editor UTF-16 offsets. */
export function sliceValue(value: ComposerValue, start: number, end: number): ComposerValue {
	const out: ComposerValue[number][] = [];
	let offset = 0;
	for (const part of value) {
		const size = typeof part === "string" ? part.length : 1;
		if (end > offset && start < offset + size) {
			if (typeof part === "string") {
				const text = part.slice(Math.max(0, start - offset), Math.min(size, end - offset));
				if (text) out.push(text);
			} else out.push(part);
		}
		offset += size;
		if (offset >= end) break;
	}
	return out;
}

export function lineRange(text: string, selection: TextRange): TextRange {
	if (selection.start !== selection.end) return selection;
	const caret = Math.max(0, Math.min(text.length, selection.start));
	let start = caret === 0 ? 0 : text.lastIndexOf("\n", caret - 1) + 1;
	const next = text.indexOf("\n", caret);
	const end = next < 0 ? text.length : next + 1;
	if (next < 0 && start > 0) start--;
	return { start, end };
}

export function previousWordRange(text: string, selection: TextRange): TextRange {
	if (selection.start !== selection.end) return selection;
	const end = Math.max(0, Math.min(text.length, selection.start));
	const before = text.slice(0, end);
	const trimmed = before.replace(/\s+$/u, "");
	if (!trimmed) return { start: 0, end };
	// Treat code identifiers on either side of punctuation as separate words.
	const identifier = trimmed.match(/[a-zA-Z0-9_$]+$/u);
	if (identifier) return { start: trimmed.length - identifier[0].length, end };
	const segments = [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(trimmed)];
	const last = segments.at(-1);
	if (last && (last.segment.includes("\ufffc") || /\p{Extended_Pictographic}/u.test(last.segment)))
		return { start: last.index, end };
	const word = segments.findLast((segment) => segment.isWordLike);
	return { start: word?.index ?? last?.index ?? 0, end };
}

export function hasUpload(value: ComposerValue): boolean {
	return value.some((part) => typeof part !== "string" && "kind" in part && part.kind === "upload");
}

/** Whether replacing `selection` would remove an in-flight or failed upload chip. */
export function selectionContainsUpload(value: ComposerValue, selection: TextRange): boolean {
	if (selection.start === selection.end) return false;
	return hasUpload(sliceValue(value, selection.start, selection.end));
}

function sameValue(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (typeof left !== typeof right || left === null || right === null || typeof left !== "object") return false;
	if (Array.isArray(left) || Array.isArray(right)) {
		if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
		return left.every((item, at) => sameValue(item, right[at]));
	}
	const a = left as Record<string, unknown>;
	const b = right as Record<string, unknown>;
	const keys = Object.keys(a);
	if (keys.length !== Object.keys(b).length) return false;
	return keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

/** Whether two composer values hold the same words and the same chip contents (a deep value comparison). */
export function sameSegments(a: ComposerValue, b: ComposerValue): boolean {
	if (a.length !== b.length) return false;
	return a.every((part, at) => sameValue(part, b[at]));
}

/** The draft as the stash stores it (plain JSON: words, mentions, pastes and quotes; never uploads), or `undefined`. */
export function stashSegmentsOf(value: readonly unknown[]): StashSegments | undefined {
	const candidate: unknown = value;
	if (checkValue(StashSegmentsSchema, candidate) !== undefined) return undefined;
	const segments = candidate as StashSegments;
	if (stashProblem(segments) !== undefined) return undefined;
	return JSON.parse(JSON.stringify(segments)) as StashSegments;
}

/** Read, never rewrite, the host editor's text/chip DOM. Chips count as one offset and sentinels count as zero. */
export function promptSelection(prompt: HTMLElement): TextRange | undefined {
	const selection = window.getSelection();
	if (!selection?.rangeCount) return;
	const range = selection.getRangeAt(0);
	if (!prompt.contains(range.startContainer) || !prompt.contains(range.endContainer)) return;
	const offset = (node: Node, at: number): number => {
		const before = document.createRange();
		before.selectNodeContents(prompt);
		before.setEnd(node, at);
		const fragment = before.cloneContents();
		for (const chip of fragment.querySelectorAll("[data-chip-id]"))
			chip.replaceWith(document.createTextNode("\ufffc"));
		for (const sentinel of fragment.querySelectorAll("[data-sentinel]")) sentinel.remove();
		return (fragment.textContent ?? "").replace(/\u200b/g, "").length;
	};
	return { start: offset(range.startContainer, range.startOffset), end: offset(range.endContainer, range.endOffset) };
}
