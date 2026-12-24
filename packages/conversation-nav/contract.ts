// The plugin's public contracts (`./contract`): the two server remotes and the schemas their
// state and methods carry. Data only: every host and other plugins may import this file.

import {
	arr,
	bool,
	int,
	type JsonValue,
	lit,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	recursive,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { conversationNavPlugin } from "./plugin.ts";

/** The most search terms kept for one person in one conversation. */
export const SEARCH_HISTORY_LIMIT = 40;
/** The longest search query kept, in Unicode code points. */
export const SEARCH_QUERY_MAX = 200;
/** The most bookmarks kept for one person in one conversation. */
export const BOOKMARK_LIMIT = 500;
/** The largest entry id or baseline accepted on the wire (a safe 32-bit integer). */
export const MAX_ENTRY_ID = 2_147_483_647;
/** The most segments one stashed draft may hold. */
export const MAX_STASH_SEGMENTS = 512;
/** The largest serialized JSON size of one stashed draft, in UTF-8 bytes. */
export const MAX_STASH_BYTES = 1_000_000;
export const STASH_TEXT_MAX = 1_000_000;
export const STASH_LABEL_MAX = 4_096;
export const STASH_ID_MAX = 200;
export const STASH_TYPE_MAX = 200;
/** How long a stash claim holds before another tab or device may claim it. */
export const CLAIM_LEASE_MS = 15_000;
export const CLAIM_LEASE_MIN_MS = 100;
export const CLAIM_LEASE_MAX_MS = 60_000;
export const STASH_SEGMENTS_VERSION = 1;
export const SEARCH_TERMS_VERSION = 1;

/** Any JSON value, for a mention chip's subject (recursive, closed to JSON only). */
const JsonValueSchema = recursive<JsonValue>(conversationNavPlugin.id("json"), (self) =>
	union([str(), num(), bool(), nul(), arr(self), map(self)]),
);

// Stored JSON column schemas: pure structure at version 1 with no business bounds (item counts, label/text lengths,
// query length). Business limits belong to the wire schemas and the transaction checks below, so changing a limit
// later never changes a stored column's fingerprint.

/** A search term as stored in `search-history.terms` (structure only). */
export const StoredSearchTerm = obj({ query: str(), at: int() });
export const StoredSearchTerms = arr(StoredSearchTerm);

/** A stash chip as stored in `stashes.segments` (structure only). */
export const StoredMentionChip = obj({
	kind: lit("mention"),
	id: str(),
	label: str(),
	type: str(),
	subject: JsonValueSchema,
});
export const StoredPasteOrQuoteChip = obj({ kind: oneOf("paste", "quote"), id: str(), label: str(), text: str() });
export const StoredStashChip = union([StoredMentionChip, StoredPasteOrQuoteChip]);
export const StoredStashSegments = arr(union([str(), StoredStashChip]));

/** One remembered search term on the wire: the cleaned query and when it was last chosen. */
export const SearchTerm = obj({ query: str({ min: 1, max: SEARCH_QUERY_MAX }), at: int({ min: 0 }) });
export type SearchTerm = Static<typeof SearchTerm>;
export const SearchTerms = arr(SearchTerm, { max: SEARCH_HISTORY_LIMIT });

/** A pasted long text or quoted answer, as the composer's chip holds it (wire bounds). */
const PasteOrQuoteChip = obj({
	kind: oneOf("paste", "quote"),
	id: str({ min: 1, max: STASH_ID_MAX }),
	label: str({ min: 1, max: STASH_LABEL_MAX }),
	text: str({ max: STASH_TEXT_MAX }),
});
/** A mention chip on the wire, as the composer holds it (its subject is the mention type's JSON). */
const MentionChip = obj({
	kind: lit("mention"),
	id: str({ min: 1, max: STASH_ID_MAX }),
	label: str({ min: 1, max: STASH_LABEL_MAX }),
	type: str({ min: 1, max: STASH_TYPE_MAX }),
	subject: JsonValueSchema,
});
export const StashChip = union([MentionChip, PasteOrQuoteChip]);
export type StashChip = Static<typeof StashChip>;
/** A stashed draft on the wire: words and chips in order, never an in-flight upload. */
export const StashSegments = arr(union([str({ max: STASH_TEXT_MAX }), StashChip]), { max: MAX_STASH_SEGMENTS });
export type StashSegments = Static<typeof StashSegments>;

/** The effective length of a draft: words' UTF-16 length plus one per chip (the editor's own measure). */
export function segmentsLength(segments: readonly (string | StashChip)[]): number {
	return segments.reduce((size, part) => size + (typeof part === "string" ? part.length : 1), 0);
}

/** The UTF-8 byte size of a value's JSON serialization. */
export function jsonBytes(value: unknown): number {
	return new TextEncoder().encode(JSON.stringify(value)).length;
}

export type StashProblem = "empty" | "tooMany" | "tooLarge";

/** Why `segments` may not be stashed, or `undefined` when it may. Shared by the client and the server. */
export function stashProblem(segments: readonly (string | StashChip)[]): StashProblem | undefined {
	if (segments.length > MAX_STASH_SEGMENTS) return "tooMany";
	if (segmentsLength(segments) === 0) return "empty";
	if (jsonBytes(segments) > MAX_STASH_BYTES) return "tooLarge";
	return undefined;
}

/** The baseline entry id: a number (0 for a confirmed empty conversation), or null when unknown (manual restore only). */
export const StashBaseline = union([int({ min: 0, max: MAX_ENTRY_ID }), nul()]);
export type StashBaseline = Static<typeof StashBaseline>;

/** The metadata of a person's stash: never its text. */
export const StashMeta = obj({
	stashId: str({ min: 1, max: STASH_ID_MAX }),
	revision: int({ min: 1, max: MAX_ENTRY_ID }),
	baseline: StashBaseline,
	createdAt: int({ min: 0 }),
	ready: bool(),
});
export type StashMeta = Static<typeof StashMeta>;

/** A claimed stash: its metadata and the draft it holds. */
export const ClaimedStash = obj({
	stashId: str({ min: 1, max: STASH_ID_MAX }),
	revision: int({ min: 1, max: MAX_ENTRY_ID }),
	baseline: StashBaseline,
	createdAt: int({ min: 0 }),
	ready: bool(),
	segments: StashSegments,
});
export type ClaimedStash = Static<typeof ClaimedStash>;

/** What claiming a stash answers; `stale` when the stash id or revision no longer matches. */
export const ClaimResult = union([
	obj({ kind: lit("empty") }),
	obj({ kind: lit("stale") }),
	obj({ kind: lit("busy"), current: StashMeta }),
	obj({
		kind: lit("claimed"),
		claimId: str({ min: 1, max: 100 }),
		leaseUntil: int({ min: 0 }),
		/** The granted lease duration in milliseconds (relative), for a client clock-independent deadline. */
		leaseMs: int({ min: 0 }),
		stash: ClaimedStash,
	}),
]);
export type ClaimResult = Static<typeof ClaimResult>;

/** What saving a stash answers: saved (with its metadata), occupied by an earlier stash, or refused. */
export const SaveResult = union([
	obj({ kind: lit("saved"), stash: StashMeta }),
	obj({ kind: lit("occupied"), current: StashMeta }),
]);
export type SaveResult = Static<typeof SaveResult>;
export const MarkReadyResult = oneOf("ready", "stale", "busy");
export type MarkReadyResult = Static<typeof MarkReadyResult>;
export const RestoreResult = oneOf("restored", "stale");
export type RestoreResult = Static<typeof RestoreResult>;
export const DiscardResult = oneOf("discarded", "stale", "busy");
export type DiscardResult = Static<typeof DiscardResult>;
/** What setting a bookmark answers; `limit` when the person already has `BOOKMARK_LIMIT` bookmarks here. */
export const BookmarkResult = oneOf("ok", "limit");
export type BookmarkResult = Static<typeof BookmarkResult>;

const StashId = str({ min: 1, max: STASH_ID_MAX });
const StashRevision = int({ min: 1, max: MAX_ENTRY_ID });
const ClaimId = str({ min: 1, max: 100 });

/**
 * One person's library of one conversation: their bookmarks and their search history. The person comes from the
 * server's admission (never params); the server requires Read on the session.
 *
 * `conversation` is checked as a `ConversationKey` on the wire. Confirming that the key names a live conversation
 * would require reaching the session's worker (or the sessions plugin's internal store), which would wake a worker on
 * every search or bookmark write; instead each row is scoped by session, person and conversation and access is gated
 * by the session's live `SessionAccess` answer, so an unknown key is harmless and still access-checked.
 */
export const ConversationLibrary = conversationNavPlugin.remote("library", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		bookmarks: arr(int(), { max: BOOKMARK_LIMIT }),
		searchHistory: SearchTerms,
	},
	methods: {
		setBookmark: method(obj({ entry: int({ min: 1, max: MAX_ENTRY_ID }), saved: bool() }), BookmarkResult),
		// The wire bound admits raw queries whose cleaned form fits SEARCH_QUERY_MAX code points (an astral code point
		// takes two UTF-16 units); the store checks the cleaned code-point bound in its transaction.
		rememberSearch: method(obj({ query: str({ min: 1, max: SEARCH_QUERY_MAX * 2 }) }), nul()),
		clearSearchHistory: method(),
	},
});

/**
 * One person's explicit prompt stash of one conversation. The person comes from the server's admission (never
 * params); the server requires Send on the session. State carries metadata only: the draft is returned by `claim`.
 * Every mutation that acts on an existing stash carries its expected `stashId` (and `revision` where the content is
 * being consumed), and the server refuses mismatches with `stale` so a stale tab or device can never consume another
 * stash.
 */
export const PromptStash = conversationNavPlugin.remote("prompt-stash", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		current: union([nul(), StashMeta]),
	},
	methods: {
		save: method(obj({ baseline: StashBaseline, segments: StashSegments }), SaveResult),
		markReady: method(obj({ stashId: StashId, revision: StashRevision }), MarkReadyResult),
		claim: method(
			obj({
				stashId: StashId,
				revision: StashRevision,
				leaseMs: opt(int({ min: CLAIM_LEASE_MIN_MS, max: CLAIM_LEASE_MAX_MS })),
			}),
			ClaimResult,
		),
		releaseClaim: method(obj({ stashId: StashId, claimId: ClaimId }), nul()),
		finishRestore: method(obj({ stashId: StashId, claimId: ClaimId }), RestoreResult),
		discard: method(obj({ stashId: StashId, revision: StashRevision }), DiscardResult),
	},
});
