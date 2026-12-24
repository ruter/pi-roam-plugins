// The plugin's server store: its three SQLite tables, their named queries and every write, in transactions.
// The store itself checks no caller: the remotes in `server.ts` admit people by SessionAccess and pass the
// server-derived person here.

import {
	and,
	bool,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	BOOKMARK_LIMIT,
	BookmarkResult,
	CLAIM_LEASE_MAX_MS,
	CLAIM_LEASE_MIN_MS,
	CLAIM_LEASE_MS,
	ClaimResult,
	type ClaimResult as ClaimResultType,
	DiscardResult,
	MAX_ENTRY_ID,
	MarkReadyResult,
	RestoreResult,
	SaveResult,
	SEARCH_QUERY_MAX,
	SEARCH_TERMS_VERSION,
	STASH_ID_MAX,
	STASH_SEGMENTS_VERSION,
	StashBaseline,
	StashMeta,
	StashSegments,
	StoredSearchTerms,
	StoredStashSegments,
	stashProblem,
} from "./contract.ts";
import { conversationNavPlugin } from "./plugin.ts";
import { cleanQuery, queryLength, rememberSearch } from "./search-history.ts";

const keyFields = { session: SessionId, person: PersonId, conversation: ConversationKey };
const Key = obj(keyFields);
type Scope = Static<typeof Key>;
const StashId = str({ min: 1, max: STASH_ID_MAX });
const StashRevision = int({ min: 1, max: MAX_ENTRY_ID });
const ClaimId = str({ min: 1, max: 100 });

const BookmarkRow = obj({ entry: int(), createdAt: int() });
const SearchTermsRow = obj({ terms: StoredSearchTerms });

/** Every bookmark of a person in a conversation. */
export const Bookmarks = conversationNavPlugin.table("bookmarks", {
	version: 1,
	columns: {
		session: SessionId,
		person: PersonId,
		conversation: str<ConversationKey>(),
		entry: int(),
		createdAt: int(),
	},
	key: ["session", "person", "conversation", "entry"],
});

/** One explicit prompt stash per person, session and conversation. */
export const Stashes = conversationNavPlugin.table("stashes", {
	version: 1,
	columns: {
		session: SessionId,
		person: PersonId,
		conversation: str<ConversationKey>(),
		stashId: str(),
		revision: int(),
		baseline: opt(int()),
		createdAt: int(),
		ready: bool(),
		segments: json(StoredStashSegments, { version: STASH_SEGMENTS_VERSION }),
		claimId: str(),
		claimUntil: int(),
	},
	key: ["session", "person", "conversation"],
});

/** One remembered search-term list per person, session and conversation. */
export const SearchHistories = conversationNavPlugin.table("search-history", {
	version: 1,
	columns: {
		session: SessionId,
		person: PersonId,
		conversation: str<ConversationKey>(),
		terms: json(StoredSearchTerms, { version: SEARCH_TERMS_VERSION }),
	},
	key: ["session", "person", "conversation"],
});

/** The server's own store: named queries and transactional writes over the three tables. */
export const LibraryStore = conversationNavPlugin.local("library-store", {
	version: 1,
	params: {},
	members: {
		bookmarks: queries(BookmarkRow, { of: Key }),
		searchTerms: queries(SearchTermsRow, { one: Key }),
		stash: queries(StashMeta, { one: Key }),
		setBookmark: method(
			obj({ ...keyFields, entry: int({ min: 1, max: MAX_ENTRY_ID }), saved: bool() }),
			BookmarkResult,
		),
		rememberSearch: method(obj({ ...keyFields, query: str({ min: 1, max: SEARCH_QUERY_MAX * 2 }) })),
		clearSearchHistory: method(Key),
		saveStash: method(obj({ ...keyFields, baseline: StashBaseline, segments: StashSegments }), SaveResult),
		markStashReady: method(obj({ ...keyFields, stashId: StashId, revision: StashRevision }), MarkReadyResult),
		claimStash: method(
			obj({
				...keyFields,
				stashId: StashId,
				revision: StashRevision,
				leaseMs: opt(int({ min: CLAIM_LEASE_MIN_MS, max: CLAIM_LEASE_MAX_MS })),
			}),
			ClaimResult,
		),
		releaseStashClaim: method(obj({ ...keyFields, stashId: StashId, claimId: ClaimId })),
		finishStashRestore: method(obj({ ...keyFields, stashId: StashId, claimId: ClaimId }), RestoreResult),
		discardStash: method(obj({ ...keyFields, stashId: StashId, revision: StashRevision }), DiscardResult),
		/** Deletes every row of `session` in all three tables in one transaction (permanent session removal). */
		clearSession: method(obj({ session: SessionId })),
	},
});

function metaOf(row: {
	readonly stashId: string;
	readonly revision: number;
	readonly baseline?: number | undefined;
	readonly createdAt: number;
	readonly ready: boolean;
}) {
	return {
		stashId: row.stashId,
		revision: row.revision,
		baseline: row.baseline ?? null,
		createdAt: row.createdAt,
		ready: row.ready,
	};
}

function badArgs(why: string): never {
	throw invalid("args", `conversation-nav: ${why}`);
}

/** Serves `LibraryStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LibraryStore, (_params, self) => {
		const bookmarks = self.table(Bookmarks);
		const stashes = self.table(Stashes);
		const search = self.table(SearchHistories);
		const bookmarkQuery = ({ session, person, conversation }: Scope) =>
			query(Bookmarks)
				.where((row) => and(eq(row.session, session), eq(row.person, person), eq(row.conversation, conversation)))
				.orderBy((row) => row.entry, "asc");
		return {
			bookmarks: self.queries(
				bookmarks,
				{ map: ({ entry, createdAt }) => ({ entry, createdAt }), reads: ["entry", "createdAt"] },
				{
					// The key's prefix (session, person, conversation), in the key's entry order.
					of: bookmarkQuery,
				},
			),
			searchTerms: self.queries(
				search,
				{ map: ({ terms }) => ({ terms }), reads: ["terms"] },
				{
					// The whole key.
					one: ({ session, person, conversation }: Scope) =>
						query(SearchHistories).where((row) =>
							and(eq(row.session, session), eq(row.person, person), eq(row.conversation, conversation)),
						),
				},
			),
			stash: self.queries(
				stashes,
				{
					map: ({ stashId, revision, baseline, createdAt, ready }) =>
						metaOf({ stashId, revision, baseline, createdAt, ready }),
					reads: ["stashId", "revision", "baseline", "createdAt", "ready"],
				},
				{
					// The whole key; the body column is never read here, so `current` carries metadata only.
					one: ({ session, person, conversation }: Scope) =>
						query(Stashes).where((row) =>
							and(eq(row.session, session), eq(row.person, person), eq(row.conversation, conversation)),
						),
				},
			),
			setBookmark: ({ session, person, conversation, entry, saved }, ctx) =>
				self.tx(async (tx): Promise<Static<typeof BookmarkResult>> => {
					const key = { session, person, conversation, entry };
					if (saved) {
						const existing = await tx.get(bookmarks, key);
						if (existing !== undefined) return "ok";
						// Enforce the per-person, per-conversation limit inside the transaction before writing.
						let count = 0;
						for await (const _row of tx.rows(bookmarks, bookmarkQuery({ session, person, conversation }))) {
							count += 1;
							if (count >= BOOKMARK_LIMIT) return "limit";
						}
						tx.put(bookmarks, { ...key, createdAt: epochNow() });
						return "ok";
					}
					tx.delete(bookmarks, key);
					return "ok";
				}, ctx),
			rememberSearch: ({ session, person, conversation, query: text }, ctx) =>
				self.tx(async (tx) => {
					const cleaned = cleanQuery(text);
					if (!cleaned) return null;
					if (queryLength(cleaned) > SEARCH_QUERY_MAX) badArgs("search query is too long");
					const key = { session, person, conversation };
					const row = await tx.get(search, key);
					const before = row?.terms;
					const terms = rememberSearch(before ?? [], text, true, epochNow());
					if (terms !== before) tx.put(search, { ...key, terms: [...terms] });
					return null;
				}, ctx),
			clearSearchHistory: ({ session, person, conversation }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(search, { session, person, conversation });
					return null;
				}, ctx),
			saveStash: ({ session, person, conversation, baseline, segments }, ctx) =>
				self.tx(async (tx) => {
					const problem = stashProblem(segments);
					if (problem !== undefined) badArgs(`invalid stash draft (${problem})`);
					const key = { session, person, conversation };
					const existing = await tx.get(stashes, key);
					// A second stash never silently replaces the first, claimed or not.
					if (existing !== undefined) return { kind: "occupied" as const, current: metaOf(existing) };
					const row = {
						...key,
						stashId: uuidv7(),
						revision: 1,
						...(baseline === null ? {} : { baseline }),
						createdAt: epochNow(),
						ready: false,
						segments,
						claimId: "",
						claimUntil: 0,
					};
					tx.put(stashes, row);
					return { kind: "saved" as const, stash: metaOf(row) };
				}, ctx),
			markStashReady: ({ session, person, conversation, stashId, revision }, ctx) =>
				self.tx(async (tx) => {
					const key = { session, person, conversation };
					const row = await tx.get(stashes, key);
					if (row === undefined || row.stashId !== stashId || row.revision !== revision) return "stale" as const;
					const now = epochNow();
					// An active restore claim owns the stash: do not bump its revision while it is being consumed.
					if (row.claimId !== "" && row.claimUntil > now) return "busy" as const;
					if (row.ready) return "ready" as const;
					tx.update(stashes, key, { ready: true, revision: row.revision + 1 });
					return "ready" as const;
				}, ctx),
			claimStash: ({ session, person, conversation, stashId, revision, leaseMs }, ctx) =>
				self.tx(async (tx): Promise<ClaimResultType> => {
					const key = { session, person, conversation };
					const row = await tx.get(stashes, key);
					if (row === undefined) return { kind: "empty" };
					if (row.stashId !== stashId || row.revision !== revision) return { kind: "stale" };
					const now = epochNow();
					// A claim is active while its lease has not expired; at claimUntil <= now it is expired.
					if (row.claimId !== "" && row.claimUntil > now) {
						return { kind: "busy", current: metaOf(row) };
					}
					const claimId = uuidv7();
					const granted = leaseMs ?? CLAIM_LEASE_MS;
					const leaseUntil = now + granted;
					tx.update(stashes, key, { claimId, claimUntil: leaseUntil });
					return {
						kind: "claimed",
						claimId,
						leaseUntil,
						leaseMs: granted,
						stash: { ...metaOf(row), segments: row.segments },
					};
				}, ctx),
			releaseStashClaim: ({ session, person, conversation, stashId, claimId }, ctx) =>
				self.tx(async (tx) => {
					const key = { session, person, conversation };
					const row = await tx.get(stashes, key);
					if (row !== undefined && row.stashId === stashId && row.claimId === claimId) {
						tx.update(stashes, key, { claimId: "", claimUntil: 0 });
					}
					return null;
				}, ctx),
			finishStashRestore: ({ session, person, conversation, stashId, claimId }, ctx) =>
				self.tx(async (tx) => {
					const key = { session, person, conversation };
					const row = await tx.get(stashes, key);
					// A claim whose lease has already expired (or belongs to another stash) can no longer retire it.
					// Expired at claimUntil <= now, the same boundary claim and discard use.
					if (
						row === undefined ||
						row.stashId !== stashId ||
						row.claimId !== claimId ||
						row.claimUntil <= epochNow()
					)
						return "stale" as const;
					tx.delete(stashes, key);
					return "restored" as const;
				}, ctx),
			discardStash: ({ session, person, conversation, stashId, revision }, ctx) =>
				self.tx(async (tx) => {
					const key = { session, person, conversation };
					const row = await tx.get(stashes, key);
					if (row === undefined || row.stashId !== stashId || row.revision !== revision) return "stale" as const;
					const now = epochNow();
					// Active claim: claimUntil > now; at claimUntil <= now it is expired and discard may proceed.
					if (row.claimId !== "" && row.claimUntil > now) return "busy" as const;
					tx.delete(stashes, key);
					return "discarded" as const;
				}, ctx),
			clearSession: ({ session }, ctx) =>
				self.tx(async (tx: Tx) => {
					// `session` leads each primary key, so each statement is one key-prefix range.
					tx.deleteWhere(bookmarks, (row) => eq(row.session, session));
					tx.deleteWhere(stashes, (row) => eq(row.session, session));
					tx.deleteWhere(search, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
}
