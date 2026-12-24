import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { SEARCH_QUERY_MAX } from "./contract.ts";

export type Message = {
	id: number;
	role: "user" | "assistant";
	text: string;
	time: number;
	/** The person who wrote a user message, when its entry records one (chat messages always do). */
	person?: string;
	/** The author's name as the entry recorded it, for showing other people's messages by name. */
	personName?: string;
};
export type Turn = { id: number; number: number; text: string; reply: string; time: number };
/** A range of UTF-16 offsets in a text. */
export type Range = { readonly start: number; readonly end: number };
export type Hit = { message: Message; score: number; snippet: string; ranges: Range[] };

type Part = { type: string; text?: string };
function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return (content as Part[])
		.filter((p) => p.type === "text" && typeof p.text === "string")
		.map((p) => p.text)
		.join("\n");
}

/** Index only what the transcript presents as messages, never tool output or hidden thinking. */
export function messagesOf(entries: readonly EntryRecord[]): Message[] {
	const out: Message[] = [];
	for (const entry of entries) {
		if (ChatEntry.is(entry)) {
			out.push({
				id: entry.id,
				role: "user",
				text: textOf(entry.data.said),
				time: entry.data.sentAt,
				person: entry.data.author.person,
				personName: entry.data.author.name,
			});
			continue;
		}
		const author = inputAuthor(entry);
		if (author !== undefined && author.kind !== "person") continue;
		const message = entry.model?.[0];
		if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
		if (author === undefined && entry.kind !== "pi.user" && entry.kind !== "pi.assistant") continue;
		let content: unknown = message.content;
		if (author !== undefined && Array.isArray(content)) content = saidParts(content, entry);
		const text = textOf(content).trim();
		if (text)
			out.push({
				id: entry.id,
				role: message.role,
				text,
				time: message.timestamp ?? 0,
				...(author?.kind === "person" ? { person: author.person, personName: author.name } : {}),
			});
	}
	return out.sort((a, b) => a.id - b.id);
}

/** The current person's own prompts: a message with no recorded person is never assumed to be theirs. */
export function ownPrompts(messages: readonly Message[], person: string | undefined): Message[] {
	if (!person) return [];
	return messages.filter((message) => message.role === "user" && message.person === person);
}

export type AuthorLabel =
	| { readonly kind: "you" }
	| { readonly kind: "assistant" }
	| { readonly kind: "person"; readonly name: string }
	| { readonly kind: "unknown" };

/** Who wrote a message, for results in a conversation shared by several people. */
export function authorOf(message: Message, person: string | undefined): AuthorLabel {
	if (message.role === "assistant") return { kind: "assistant" };
	if (person !== undefined && message.person === person) return { kind: "you" };
	if (message.person !== undefined) return { kind: "person", name: message.personName || message.person };
	return { kind: "unknown" };
}

export function turnsOf(messages: readonly Message[]): Turn[] {
	const turns: Turn[] = [];
	for (const m of messages) {
		if (m.role === "user") turns.push({ id: m.id, number: turns.length + 1, text: m.text, reply: "", time: m.time });
		else if (turns.length) {
			const last = turns[turns.length - 1]!;
			last.reply += `${last.reply ? "\n" : ""}${m.text}`;
		}
	}
	return turns;
}

export function normalized(text: string): string {
	return text.normalize("NFKC").toLocaleLowerCase();
}

/** The cleaned query shared by search matching and search-history writes: trimmed, inner whitespace collapsed. */
export function cleanQuery(query: string): string {
	return query.trim().replace(/\s+/gu, " ");
}

/** The cleaned query capped to the shared 200 code-point search bound. */
export function capQuery(query: string): string {
	const cleaned = cleanQuery(query);
	if (cleaned.length <= SEARCH_QUERY_MAX) return cleaned;
	let out = "";
	let count = 0;
	for (const codePoint of cleaned) {
		if (count >= SEARCH_QUERY_MAX) break;
		out += codePoint;
		count += 1;
	}
	return out;
}

export type NormalizedText = { readonly text: string; readonly starts: number[]; readonly ends: number[] };

function isAscii(text: string): boolean {
	for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0x7f) return false;
	return true;
}

// Local blocks that must be normalized together so NFKC composition and context-sensitive lowercasing stay local and
// linear. Everything else is its own one-code-point block.
const COMBINING_MARK = /^\p{M}$/u;
const HANGUL_JAMO = /^[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uD7B0-\uD7FF]$/u;
const HALFWIDTH_KATAKANA = /^[\uFF66-\uFF9D]$/u;
const GREEK_LETTER = /^\p{Script=Greek}$/u;
type ChunkKind = "jamo" | "greek" | "kana" | "other";

/**
 * Linear-time Unicode offset mapping: partition `text` into local runs (combining marks with their base, consecutive
 * Hangul jamo, halfwidth katakana with its voiced mark, adjacent Greek letters; every other code point alone),
 * normalize each run once, and map every normalized UTF-16 unit back to its run's original span. If the concatenated
 * runs ever differ from the whole-string normalization, fall back to mapping the whole text as one block. No prefix
 * re-normalization is ever performed, so the worst case stays O(n).
 */
function mapRuns(text: string, target: string): { starts: number[]; ends: number[] } {
	// Fast path: ASCII text normalizes and lowercases 1:1, so every UTF-16 unit maps to itself.
	if (isAscii(text)) {
		const lower = text.toLocaleLowerCase();
		if (lower.length === target.length && lower === target) {
			const starts = new Array<number>(target.length);
			const ends = new Array<number>(target.length);
			for (let at = 0; at < target.length; at++) {
				starts[at] = at;
				ends[at] = at + 1;
			}
			return { starts, ends };
		}
	}
	const chunks: { start: number; end: number; kind: ChunkKind }[] = [];
	let index = 0;
	for (const codePoint of text) {
		const cpStart = index;
		index += codePoint.length;
		const current = chunks.at(-1);
		if (COMBINING_MARK.test(codePoint)) {
			if (current) current.end = index;
			else chunks.push({ start: cpStart, end: index, kind: "other" });
			continue;
		}
		if ((codePoint === "\uFF9E" || codePoint === "\uFF9F") && current?.kind === "kana") {
			current.end = index;
			continue;
		}
		if (HANGUL_JAMO.test(codePoint)) {
			if (current?.kind === "jamo") current.end = index;
			else chunks.push({ start: cpStart, end: index, kind: "jamo" });
			continue;
		}
		if (GREEK_LETTER.test(codePoint)) {
			if (current?.kind === "greek") current.end = index;
			else chunks.push({ start: cpStart, end: index, kind: "greek" });
			continue;
		}
		chunks.push({
			start: cpStart,
			end: index,
			kind: HALFWIDTH_KATAKANA.test(codePoint) ? "kana" : "other",
		});
	}
	const starts: number[] = [];
	const ends: number[] = [];
	let built = "";
	for (const chunk of chunks) {
		const piece = text.slice(chunk.start, chunk.end).normalize("NFKC").toLocaleLowerCase();
		built += piece;
		for (let at = 0; at < piece.length; at++) {
			starts.push(chunk.start);
			ends.push(chunk.end);
		}
	}
	if (built === target) return { starts, ends };
	// Bounded whole-block fallback for a rare cross-run interaction: every normalized unit maps to the whole text.
	return {
		starts: new Array<number>(target.length).fill(0),
		ends: new Array<number>(target.length).fill(text.length),
	};
}

/**
 * NFKC + lowercase normalization of `text` (`text === text.normalize("NFKC").toLocaleLowerCase()` exactly), with
 * the original UTF-16 span each normalized UTF-16 unit came from: `starts[i]`/`ends[i]` cover the original run
 * whose normalization produced normalized unit `i`.
 */
export function normalizeWithMap(text: string): NormalizedText {
	const target = text.normalize("NFKC").toLocaleLowerCase();
	if (!target.length) return { text: target, starts: [], ends: [] };
	const { starts, ends } = mapRuns(text, target);
	return { text: target, starts, ends };
}

function queryTokens(query: string): string[] {
	return normalized(capQuery(query)).trim().split(/\s+/u).filter(Boolean);
}

export function termsOf(query: string): string[] {
	// Every unique term takes part in the AND match; duplicates are removed, and the cleaned query is capped to 200
	// code points.
	return [...new Set(queryTokens(query))];
}

/** The original-text ranges matched by `query`'s terms in `text` (NFKC/case-insensitive), merged and ordered. */
export function highlightRanges(text: string, query: string): Range[] {
	const terms = termsOf(query);
	if (!terms.length || !text) return [];
	const { text: body, starts, ends } = normalizeWithMap(text);
	const raw: Range[] = [];
	for (const term of terms) {
		let from = 0;
		for (;;) {
			const at = body.indexOf(term, from);
			if (at < 0) break;
			const last = at + term.length - 1;
			raw.push({ start: starts[at]!, end: ends[last]! });
			from = at + term.length;
		}
	}
	if (!raw.length) return [];
	raw.sort((a, b) => a.start - b.start || a.end - b.end);
	const merged: Range[] = [];
	for (const range of raw) {
		const last = merged.at(-1);
		if (last && range.start <= last.end)
			merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
		else merged.push(range);
	}
	return merged;
}

/**
 * A snippet of `text` around its first match, with highlight ranges computed only inside the snippet's 180-character
 * window. `at` is the normalized first-match index reported by `searchMessages`; phase two maps it to the original
 * text with the linear local-run map only for rendered results.
 */
export function snippetOf(
	text: string,
	query: string,
	at?: number,
	width = 180,
	lead = 42,
): { snippet: string; ranges: Range[] } {
	const terms = termsOf(query);
	let anchor = 0;
	if (terms.length && text) {
		const { text: body, starts } = normalizeWithMap(text);
		let index = at;
		if (index === undefined) {
			let first = Infinity;
			for (const term of terms) {
				const found = body.indexOf(term);
				if (found >= 0 && found < first) first = found;
			}
			index = first === Infinity ? undefined : first;
		}
		if (index !== undefined && index >= 0 && index < starts.length) anchor = starts[index]!;
	}
	const start = Math.max(0, Math.min(Math.max(0, text.length - width), anchor - lead));
	const end = Math.min(text.length, start + width);
	const prefix = start > 0 ? "…" : "";
	const suffix = end < text.length ? "…" : "";
	const windowText = text.slice(start, end);
	const ranges = highlightRanges(windowText, query).map((range) => ({
		start: range.start + prefix.length,
		end: range.end + prefix.length,
	}));
	return { snippet: `${prefix}${windowText}${suffix}`, ranges };
}

/** `at` is the normalized UTF-16 index of the earliest matched term in the whole-string normalized message. */
export type MessageHit = { message: Message; score: number; at: number };

/**
 * Phase one of search: match and rank messages only. Each message is normalized exactly once with whole-string
 * NFKC/lowercasing (strictly linear per message); no offset map, snippet or highlight range is built here. Snippets
 * and ranges are built in phase two with `snippetOf` only for the rendered page of results.
 */
export function searchMessages(messages: readonly Message[], query: string): MessageHit[] {
	const cleaned = capQuery(query);
	if (!cleaned) return [];
	const terms = termsOf(cleaned);
	if (!terms.length) return [];
	const whole = normalized(cleaned).trim();
	const hits: MessageHit[] = [];
	for (const message of messages) {
		const body = normalized(message.text);
		if (!body) continue;
		let first = Infinity;
		let matchedAll = true;
		for (const term of terms) {
			const found = body.indexOf(term);
			if (found < 0) {
				matchedAll = false;
				break;
			}
			if (found < first) first = found;
		}
		if (!matchedAll) continue;
		const at = first === Infinity ? 0 : first;
		const score = (message.role === "user" ? 20 : 0) + (at < 80 ? 15 : 0) + (body.includes(whole) ? 30 : 0);
		hits.push({ message, score, at });
	}
	return hits.sort((a, b) => b.score - a.score || a.message.id - b.message.id);
}

export type Suggestion = { text: string; count: number };
export function vocabulary(messages: readonly Message[]): Suggestion[] {
	const counts = new Map<string, { text: string; count: number }>();
	const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
	for (const m of messages) {
		const words = new Set<string>();
		const candidates = [...m.text.matchAll(/[a-zA-Z][a-zA-Z\d_./-]{1,47}/g)].map((match) => match[0]);
		for (const p of segmenter.segment(m.text))
			if (p.isWordLike && p.segment.length >= 2 && p.segment.length <= 24) candidates.push(p.segment);
		for (const word of candidates) {
			const key = normalized(word);
			if (words.has(key) || STOP.has(key)) continue;
			words.add(key);
			const old = counts.get(key);
			counts.set(key, { text: old?.text ?? word, count: (old?.count ?? 0) + 1 });
		}
	}
	return [...counts.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}
const STOP = new Set([
	"the",
	"this",
	"that",
	"with",
	"from",
	"have",
	"will",
	"and",
	"for",
	"you",
	"your",
	"are",
	"not",
	"可以",
	"一个",
	"这个",
	"我们",
	"需要",
	"然后",
	"进行",
	"已经",
	"如果",
	"没有",
	"使用",
	"是否",
	"什么",
	"这样",
	"就是",
	"还有",
]);

export function suggest(words: readonly Suggestion[], query: string): Suggestion[] {
	// Completion targets the last typed token, so repeated earlier tokens must not remove it from the token list.
	const prefix = queryTokens(query).at(-1);
	if (!prefix) return words.slice(0, 5);
	return words.filter((w) => normalized(w.text).startsWith(prefix) && normalized(w.text) !== prefix).slice(0, 5);
}

export function complete(query: string, suggestion: string): string {
	return query.replace(/\S*$/u, suggestion);
}

/** Last turn at or before an entry, using sorted identities rather than DOM position. */
export function turnIndexAt(turns: readonly Turn[], entry: number): number {
	let lo = 0,
		hi = turns.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (turns[mid]!.id <= entry) lo = mid + 1;
		else hi = mid;
	}
	return Math.max(0, lo - 1);
}

/** The smallest tick height CSS gives a tick; a window may never exceed what the rail's height can hold. */
export const TICK_MIN_HEIGHT = 5;
/** The rail's fixed chrome around the ticks: search trigger, divider and settings button. */
export const NAV_CHROME_HEIGHT = 64;

export function windowCapacity(height: number, minimum: number, maximum: number): number {
	const min = Math.max(3, Math.min(120, Math.trunc(minimum)));
	const max = Math.max(min, Math.min(120, Math.trunc(maximum)));
	const rail = Math.min(560, height - 48);
	const available = Math.max(0, rail - NAV_CHROME_HEIGHT);
	// The rail cannot hold more ticks than its available height allows at their minimum size.
	const fit = Math.max(1, Math.floor(available / TICK_MIN_HEIGHT));
	const upper = Math.min(max, fit);
	const lower = Math.min(min, upper);
	const preferred = Math.floor(available / 12);
	return Math.max(lower, Math.min(upper, preferred));
}

/** A contiguous, viewport-aware window. No sampling; no off-window node is rendered. */
export function windowTurns(
	turns: readonly Turn[],
	active: number,
	capacity: number,
	viewport?: { first: number; last: number },
): Turn[] {
	if (!turns.length) return [];
	const count = Math.max(1, Math.min(turns.length, Math.trunc(capacity)));
	const current = active ? turnIndexAt(turns, active) : turns.length - 1;
	let left = viewport ? turnIndexAt(turns, viewport.first) : current;
	let right = viewport ? turnIndexAt(turns, viewport.last) : current;
	if (current < left || current > right || right < left) left = right = current;
	const span = right - left + 1;
	const proposed = span > count ? current - Math.floor((count - 1) / 2) : left - Math.floor((count - span) / 2);
	const start = Math.max(0, Math.min(turns.length - count, proposed));
	return turns.slice(start, start + count);
}
