// The server facet: serves the store, the two person-only remotes admitted live through `SessionAccess`,
// cleans a removed session's rows, and declares the account preferences.

import { type Admit, allow, constant, defineFacet, deny, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { BOOKMARK_LIMIT, ConversationLibrary, PromptStash } from "./contract.ts";
import { EditingBindingsPreference, NavigationPreference, PromptHistoryPreference } from "./preferences.ts";
import { LibraryStore, serveStore } from "./store.ts";

const admitLibrary: Admit<typeof ConversationLibrary, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind !== "person") return constant(deny("conversation-nav: a library belongs to a person"));
	const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
	return self.derive([answer], ([given]) =>
		given?.ticks.includes("read")
			? allow({ person: principal.person })
			: deny("conversation-nav: no read access to this session"),
	);
};

const admitStash: Admit<typeof PromptStash, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind !== "person") return constant(deny("conversation-nav: a prompt stash belongs to a person"));
	const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
	return self.derive([answer], ([given]) =>
		given?.ticks.includes("send")
			? allow({ person: principal.person })
			: deny("conversation-nav: no send access to this session"),
	);
};

export default defineFacet((host, self) => {
	serveStore(host);
	self.contribute(Preferences, [NavigationPreference, PromptHistoryPreference, EditingBindingsPreference]);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(LibraryStore, {})).clearSession({ session }, ctx);
	});

	host.serve(
		ConversationLibrary,
		({ session, conversation }, _principal, { person }, own) => {
			const store = own.get(LibraryStore, {});
			const scope = { session, person, conversation };
			const bookmarks = own.liveQuery(store.bookmarks.of, scope, { first: BOOKMARK_LIMIT });
			const search = own.liveQuery(store.searchTerms.one, scope, { first: 1 });
			return {
				bookmarks: own.derive([bookmarks], ([{ rows }]) => rows.map((row) => row.entry)),
				searchHistory: own.derive([search], ([{ rows }]) => rows[0]?.terms ?? []),
				setBookmark: ({ entry, saved }, ctx) => store.setBookmark({ ...scope, entry, saved }, ctx),
				rememberSearch: ({ query }, ctx) => store.rememberSearch({ ...scope, query }, ctx),
				clearSearchHistory: (ctx) => store.clearSearchHistory(scope, ctx),
			};
		},
		{ admit: admitLibrary },
	);

	host.serve(
		PromptStash,
		({ session, conversation }, _principal, { person }, own) => {
			const store = own.get(LibraryStore, {});
			const scope = { session, person, conversation };
			const row = own.liveQuery(store.stash.one, scope, { first: 1 });
			return {
				current: own.derive([row], ([{ rows }]) => rows[0] ?? null),
				save: ({ baseline, segments }, ctx) => store.saveStash({ ...scope, baseline, segments }, ctx),
				markReady: ({ stashId, revision }, ctx) => store.markStashReady({ ...scope, stashId, revision }, ctx),
				claim: ({ stashId, revision, leaseMs }, ctx) =>
					store.claimStash({ ...scope, stashId, revision, leaseMs }, ctx),
				releaseClaim: ({ stashId, claimId }, ctx) => store.releaseStashClaim({ ...scope, stashId, claimId }, ctx),
				finishRestore: ({ stashId, claimId }, ctx) => store.finishStashRestore({ ...scope, stashId, claimId }, ctx),
				discard: ({ stashId, revision }, ctx) => store.discardStash({ ...scope, stashId, revision }, ctx),
			};
		},
		{ admit: admitStash },
	);
});
