import assert from "node:assert/strict";
import { test } from "node:test";
import {
	BACKGROUND_CONTEXT as ctx,
	type Host,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, type TestServer, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { BOOKMARK_LIMIT, ConversationLibrary, MAX_ENTRY_ID, PromptStash, type StashSegments } from "../contract.ts";
import { LibraryStore } from "../store.ts";

const C1: ConversationKey = ROOT_MAIN;
const C2 = "2" as ConversationKey;

async function makeSession(
	server: TestServer,
	name: string,
	by: PersonId,
): Promise<{ workspace: WorkspaceId; session: SessionId }> {
	return server.host.root(async (c) => {
		const things = await c.get(Things, {});
		const pi = await things.pi({}, c);
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: pi,
				name,
				input: { model: null, location: null, shared: true },
				by: { kind: "person", person: by },
			},
			c,
		);
		return { workspace, session: sessionOf(workspace) };
	}, ctx);
}

type Scope = { readonly session: SessionId; readonly conversation: ConversationKey };

function scopeOf(session: SessionId, conversation: ConversationKey = C1): Scope {
	return { session, conversation };
}

type StoreCounts = { bookmarks: number; stashes: number; search: number };

async function rowCounts(server: TestServer, person: PersonId, scope: Scope): Promise<StoreCounts> {
	return server.host.root(async (c) => {
		const store = await c.get(LibraryStore, {});
		const key = { session: scope.session, person, conversation: scope.conversation };
		const [b, s, h] = await Promise.all([
			store.bookmarks.of.page(key, 1000, c),
			store.stash.one.page(key, 1, c),
			store.searchTerms.one.page(key, 1, c),
		]);
		return { bookmarks: b.items.length, stashes: s.items.length, search: h.items.length };
	}, ctx);
}

async function pollUntil(done: () => Promise<boolean>, what: string): Promise<void> {
	const deadline = Date.now() + 20_000;
	while (!(await done())) {
		if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 30));
	}
}

async function expectLibraryDenied(client: Host<PiRoamPrincipal>, params: Scope, label: string): Promise<void> {
	await assert.rejects(async () => {
		const ref = await client.get(ConversationLibrary, params, ctx);
		try {
			await ref.setBookmark({ entry: 999_001, saved: false }, ctx);
		} finally {
			ref.release();
		}
	}, label);
}

async function expectStashDenied(client: Host<PiRoamPrincipal>, params: Scope, label: string): Promise<void> {
	await assert.rejects(async () => {
		const ref = await client.get(PromptStash, params, ctx);
		try {
			await ref.markReady({ stashId: "probe", revision: 1 }, ctx);
		} finally {
			ref.release();
		}
	}, label);
}

const mentionChip = {
	kind: "mention" as const,
	id: "m1",
	label: "report.md",
	type: "pi.files.file",
	subject: { path: "/report.md" },
};
const quoteChip = { kind: "quote" as const, id: "q1", label: "Quoted", text: "full quote body" };
const stashDraft: StashSegments = ["draft words ", mentionChip, quoteChip];

test(
	"bookmarks and search history: per-person/session/conversation isolation, live sync across devices, dedupe trim and clear",
	{ timeout: 120_000 },
	async () => {
		const server = await testServer({ plugins: ["."], leaveOut: ["ssh"] }, ctx);
		try {
			const a = await owner(server, ctx);
			const b = await person(server, { name: "Bob", in: [] }, ctx);
			// Give Bob roles in session 1 and session 2 below.
			const s1 = await makeSession(server, "S1", a.person);
			const s2 = await makeSession(server, "S2", a.person);
			const things = await thingsStore(server.host, ctx);
			for (const workspace of [s1.workspace, s2.workspace]) {
				await things.setRole(
					{
						workspace,
						party: { kind: "person", person: b.person },
						role: "participant",
						source: { kind: "manual" },
						by: { kind: "manual" },
					},
					ctx,
				);
			}

			const cA1 = await server.client(a, ctx);
			const cA2 = await server.client(a, ctx); // second device of the same person
			const cB = await server.client(b, ctx);

			const params1 = scopeOf(s1.session, C1);
			const a1 = await cA1.get(ConversationLibrary, params1, ctx);
			const a2 = await cA2.get(ConversationLibrary, params1, ctx);
			const bRef = await cB.get(ConversationLibrary, params1, ctx);
			const aConv2 = await cA1.get(ConversationLibrary, scopeOf(s1.session, C2), ctx);
			const aSess2 = await cA1.get(ConversationLibrary, scopeOf(s2.session, C1), ctx);
			try {
				// Bookmarks: idempotent set, isolated by person, session and conversation.
				await a1.setBookmark({ entry: 10, saved: true }, ctx);
				await a1.setBookmark({ entry: 10, saved: true }, ctx);
				await until(a1.bookmarks, (list) => list.length === 1 && list[0] === 10, within("bookmark 10", ctx));
				await until(
					a2.bookmarks,
					(list) => list.length === 1 && list[0] === 10,
					within("device 2 sees bookmark", ctx),
				);
				assert.deepEqual(bRef.bookmarks.value, []);
				assert.deepEqual(aConv2.bookmarks.value, []);
				assert.deepEqual(aSess2.bookmarks.value, []);

				await bRef.setBookmark({ entry: 10, saved: true }, ctx);
				await until(bRef.bookmarks, (list) => list.includes(10), within("bob's own bookmark", ctx));
				assert.deepEqual(a1.bookmarks.value, [10]);

				// Cross-device live sync: second device of A adds entry 22, first device and server rows follow.
				await a2.setBookmark({ entry: 22, saved: true }, ctx);
				await until(a1.bookmarks, (list) => list.includes(22), within("entry 22 on device 1", ctx));
				await a1.setBookmark({ entry: 10, saved: false }, ctx);
				await until(a2.bookmarks, (list) => !list.includes(10), within("removal on device 2", ctx));
				// Removing a bookmark that is already absent is safe (idempotent).
				await a1.setBookmark({ entry: 10, saved: false }, ctx);
				assert.deepEqual(bRef.bookmarks.value, [10], "Bob's bookmark is unaffected");
				const savedRows = await rowCounts(server, a.person, params1);
				assert.equal(savedRows.bookmarks, 1);

				// Search history: cleaned, deduplicated case-insensitively, isolated by scope.
				await a1.rememberSearch({ query: "  Git   Push " }, ctx);
				await a1.rememberSearch({ query: "git push" }, ctx);
				await until(
					a1.searchHistory,
					(list) => list.length === 1 && list[0]?.query === "git push",
					within("deduped search", ctx),
				);
				assert.equal(a1.searchHistory.value.length, 1);

				// Concurrent rememberSearch from two devices: server dedupes and trims to 40 in transactions.
				const batch = Array.from({ length: 45 }, (_, i) => `term-${i}`);
				const calls: Promise<unknown>[] = [];
				for (const term of batch) {
					calls.push(a1.rememberSearch({ query: term }, ctx));
					calls.push(a2.rememberSearch({ query: term.toUpperCase() }, ctx));
				}
				await Promise.all(calls);
				await pollUntil(async () => a1.searchHistory.value.length === 40, "search history trimmed to 40");
				await pollUntil(
					async () => a2.searchHistory.value.length === 40,
					"second device search history trimmed to 40",
				);
				const normalized = a1.searchHistory.value.map((t) => t.query.toLocaleLowerCase());
				assert.equal(new Set(normalized).size, 40, "no duplicate terms remain after concurrent writes");
				assert.equal(a1.searchHistory.value.length, 40);
				assert.deepEqual(
					a2.searchHistory.value.map((t) => t.query.toLocaleLowerCase()).sort(),
					[...normalized].sort(),
				);

				// Remembering an existing term again moves it to the front without growing the list.
				await a1.rememberSearch({ query: batch[0]! }, ctx);
				await until(
					a1.searchHistory,
					(list) => list[0]?.query === batch[0],
					within("re-remembered term at front", ctx),
				);
				assert.equal(a1.searchHistory.value.length, 40);
				assert.deepEqual(bRef.searchHistory.value, [], "Bob has no search history from A");

				// Clear current conversation's search history: syncs to A's other device, leaves other scopes untouched.
				await aConv2.rememberSearch({ query: "other-conversation" }, ctx);
				await until(aConv2.searchHistory, (list) => list.length === 1, within("other conversation term", ctx));
				await a1.clearSearchHistory(ctx);
				await until(a1.searchHistory, (list) => list.length === 0, within("cleared search history", ctx));
				await until(a2.searchHistory, (list) => list.length === 0, within("cleared on device 2", ctx));
				assert.equal(aConv2.searchHistory.value.length, 1, "other conversation's search history kept");

				// N3: 200 code points accepted (even astral), 201 rejected by the store and 401 by the wire bound.
				const astral = "😀".repeat(200);
				await a1.rememberSearch({ query: astral }, ctx);
				await until(a1.searchHistory, (list) => list[0]?.query === astral, within("astral query", ctx));
				await assert.rejects(a1.rememberSearch({ query: "a".repeat(201) }, ctx));
				await assert.rejects(a1.rememberSearch({ query: "a".repeat(401) }, ctx));
			} finally {
				for (const ref of [a1, a2, bRef, aConv2, aSess2]) ref.release();
			}
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(ctx);
		}
	},
);

test(
	"prompt stash: metadata-only current, identity-bound two-phase restore, lease expiry, discard and validation",
	{ timeout: 120_000 },
	async () => {
		const server = await testServer({ plugins: ["."], leaveOut: ["ssh"] }, ctx);
		try {
			const a = await owner(server, ctx);
			const b = await person(server, { name: "Beth", in: [] }, ctx);
			const s1 = await makeSession(server, "S1", a.person);
			const things = await thingsStore(server.host, ctx);
			await things.setRole(
				{
					workspace: s1.workspace,
					party: { kind: "person", person: b.person },
					role: "participant",
					source: { kind: "manual" },
					by: { kind: "manual" },
				},
				ctx,
			);
			const cA1 = await server.client(a, ctx);
			const cA2 = await server.client(a, ctx);
			const cB = await server.client(b, ctx);
			const scope = scopeOf(s1.session, C1);
			const p1 = await cA1.get(PromptStash, scope, ctx);
			const p2 = await cA2.get(PromptStash, scope, ctx);
			const pb = await cB.get(PromptStash, scope, ctx);
			try {
				const saved = await p1.save({ baseline: 7, segments: stashDraft }, ctx);
				assert.equal(saved.kind, "saved");
				if (saved.kind !== "saved") return;
				const firstMeta = saved.stash;
				assert.equal(firstMeta.revision, 1);
				assert.equal(firstMeta.ready, false);
				await until(
					p2.current,
					(cur) => cur?.stashId === firstMeta.stashId && cur.baseline === 7,
					within("stash metadata on second device", ctx),
				);
				const meta = p2.current.value!;
				assert.equal("segments" in meta, false, "current metadata carries no draft body");
				assert.ok(!JSON.stringify(meta).includes("draft words"), "draft text never in metadata");

				// Anti-overwrite: second save from any device returns occupied and keeps the first stash.
				const occupied = await p2.save({ baseline: 99, segments: ["replacement"] }, ctx);
				assert.equal(occupied.kind, "occupied");
				if (occupied.kind === "occupied") assert.equal(occupied.current.stashId, firstMeta.stashId);
				// Bob in the same conversation has his own independent stash.
				const bobSaved = await pb.save({ baseline: 1, segments: ["bob draft"] }, ctx);
				assert.equal(bobSaved.kind, "saved");
				await until(pb.current, (cur) => cur !== null, within("bob stash metadata", ctx));

				// M2: wrong stashId or revision is refused as stale by every mutating method.
				assert.equal(await p1.markReady({ stashId: "wrong-stash", revision: 1 }, ctx), "stale");
				assert.equal(await p1.markReady({ stashId: firstMeta.stashId, revision: 2 }, ctx), "stale");
				assert.equal((await p1.claim({ stashId: "wrong-stash", revision: 1 }, ctx)).kind, "stale");
				assert.equal((await p1.claim({ stashId: firstMeta.stashId, revision: 9 }, ctx)).kind, "stale");
				assert.equal(await p1.discard({ stashId: firstMeta.stashId, revision: 9 }, ctx), "stale");

				// markReady binds stashId and revision, bumps revision, and is idempotent once ready.
				assert.equal(await p1.markReady({ stashId: firstMeta.stashId, revision: 1 }, ctx), "ready");
				await until(
					p2.current,
					(cur) => cur?.ready === true && cur.revision === 2,
					within("ready flag and revision on second device", ctx),
				);
				assert.equal(await p1.markReady({ stashId: firstMeta.stashId, revision: 1 }, ctx), "stale");
				assert.equal(await p1.markReady({ stashId: firstMeta.stashId, revision: 2 }, ctx), "ready");

				// Two-phase claim: body returned on claim, concurrent claim refused as busy without body.
				const first = await p1.claim({ stashId: firstMeta.stashId, revision: 2 }, ctx);
				assert.equal(first.kind, "claimed");
				if (first.kind !== "claimed") return;
				assert.deepEqual(first.stash.segments, stashDraft);
				assert.equal(first.stash.revision, 2);
				assert.equal(first.claimId !== "", true);
				assert.equal(first.leaseMs, 15_000);
				assert.ok(first.leaseUntil > Date.now());

				const second = await p2.claim({ stashId: firstMeta.stashId, revision: 2 }, ctx);
				assert.equal(second.kind, "busy");
				assert.ok(!JSON.stringify(second).includes("draft words"));
				// markReady during an active claim returns busy and does not bump the revision.
				assert.equal(await p1.markReady({ stashId: firstMeta.stashId, revision: 2 }, ctx), "busy");
				assert.equal(p1.current.value?.revision, 2);

				// Wrong claimId or stashId can neither release nor finish; discard while claimed is busy.
				await p2.releaseClaim({ stashId: firstMeta.stashId, claimId: "not-the-claim" }, ctx);
				await p2.releaseClaim({ stashId: "wrong-stash", claimId: first.claimId }, ctx);
				assert.equal(await p2.finishRestore({ stashId: "wrong-stash", claimId: first.claimId }, ctx), "stale");
				assert.equal(
					await p2.finishRestore({ stashId: firstMeta.stashId, claimId: "not-the-claim" }, ctx),
					"stale",
				);
				assert.equal(await p2.discard({ stashId: firstMeta.stashId, revision: 2 }, ctx), "busy");
				assert.equal((await p2.claim({ stashId: firstMeta.stashId, revision: 2 }, ctx)).kind, "busy");

				// Failed insert path: releaseClaim frees it for the other device; stale release cannot touch the new claim.
				await p1.releaseClaim({ stashId: firstMeta.stashId, claimId: first.claimId }, ctx);
				const afterRelease = await p2.claim({ stashId: firstMeta.stashId, revision: 2 }, ctx);
				assert.equal(afterRelease.kind, "claimed");
				if (afterRelease.kind !== "claimed") return;
				await p1.releaseClaim({ stashId: firstMeta.stashId, claimId: first.claimId }, ctx);
				assert.equal(
					await p2.finishRestore({ stashId: firstMeta.stashId, claimId: afterRelease.claimId }, ctx),
					"restored",
				);
				await until(p1.current, (cur) => cur === null, within("stash retired after finishRestore", ctx));

				// Lease expiry: an expired lease cannot finishRestore (stale) and lets another device claim.
				const saved2 = await p1.save({ baseline: 8, segments: ["leased draft"] }, ctx);
				assert.equal(saved2.kind, "saved");
				if (saved2.kind !== "saved") return;
				const leaseMeta = saved2.stash;
				const c1 = await p1.claim({ stashId: leaseMeta.stashId, revision: leaseMeta.revision, leaseMs: 150 }, ctx);
				assert.equal(c1.kind, "claimed");
				if (c1.kind !== "claimed") return;
				assert.equal(c1.leaseMs, 150);
				assert.equal(
					(await p2.claim({ stashId: leaseMeta.stashId, revision: leaseMeta.revision }, ctx)).kind,
					"busy",
				);
				await new Promise((resolve) => setTimeout(resolve, 220));
				assert.equal(await p1.finishRestore({ stashId: leaseMeta.stashId, claimId: c1.claimId }, ctx), "stale");
				assert.notEqual(p1.current.value, null, "expired finish leaves the stash in place");
				const c2 = await p2.claim({ stashId: leaseMeta.stashId, revision: leaseMeta.revision }, ctx);
				assert.equal(c2.kind, "claimed");
				if (c2.kind !== "claimed") return;
				assert.notEqual(c1.claimId, c2.claimId);
				assert.equal(await p2.finishRestore({ stashId: leaseMeta.stashId, claimId: c2.claimId }, ctx), "restored");
				await until(p1.current, (cur) => cur === null, within("leased stash finished", ctx));

				// M9 discard: matching stashId and revision removes the stash; Bob's stash is untouched.
				const saved3 = await p1.save({ baseline: 10, segments: ["to discard"] }, ctx);
				assert.equal(saved3.kind, "saved");
				if (saved3.kind !== "saved") return;
				assert.equal(
					await p1.discard({ stashId: saved3.stash.stashId, revision: saved3.stash.revision }, ctx),
					"discarded",
				);
				await until(p1.current, (cur) => cur === null, within("discarded stash gone", ctx));
				assert.notEqual(pb.current.value, null);

				// R1: baseline null means unknown (manual restore only) and round-trips through save/claim.
				const savedNull = await p1.save({ baseline: null, segments: ["manual only"] }, ctx);
				assert.equal(savedNull.kind, "saved");
				if (savedNull.kind !== "saved") return;
				assert.equal(savedNull.stash.baseline, null);
				const claimedNull = await p1.claim(
					{ stashId: savedNull.stash.stashId, revision: savedNull.stash.revision },
					ctx,
				);
				assert.equal(claimedNull.kind, "claimed");
				if (claimedNull.kind === "claimed") {
					assert.equal(claimedNull.stash.baseline, null);
					assert.equal(claimedNull.leaseMs, 15_000);
					await p1.releaseClaim({ stashId: savedNull.stash.stashId, claimId: claimedNull.claimId }, ctx);
				}
				assert.equal(
					await p1.discard({ stashId: savedNull.stash.stashId, revision: savedNull.stash.revision }, ctx),
					"discarded",
				);
				await until(p1.current, (cur) => cur === null, within("null-baseline stash discarded", ctx));

				// R2: the claim lease boundary is claimUntil <= now: at equality finishRestore is stale and a new claim
				// (or discard) is allowed because the old lease has expired.
				const savedBoundary = await p1.save({ baseline: 0, segments: ["boundary"] }, ctx);
				assert.equal(savedBoundary.kind, "saved");
				if (savedBoundary.kind !== "saved") return;
				const boundaryMeta = savedBoundary.stash;
				const claimedBoundary = await p1.claim(
					{ stashId: boundaryMeta.stashId, revision: boundaryMeta.revision, leaseMs: 5000 },
					ctx,
				);
				assert.equal(claimedBoundary.kind, "claimed");
				if (claimedBoundary.kind !== "claimed") return;
				assert.equal(claimedBoundary.leaseMs, 5000);
				const originalNow = Date.now;
				Date.now = () => claimedBoundary.leaseUntil;
				try {
					assert.equal(
						await p1.finishRestore({ stashId: boundaryMeta.stashId, claimId: claimedBoundary.claimId }, ctx),
						"stale",
						"claimUntil === now is expired for finishRestore",
					);
					const reclaimed = await p1.claim(
						{ stashId: boundaryMeta.stashId, revision: boundaryMeta.revision },
						ctx,
					);
					assert.equal(reclaimed.kind, "claimed", "claimUntil === now lets another claim in");
					if (reclaimed.kind === "claimed") {
						assert.notEqual(reclaimed.claimId, claimedBoundary.claimId);
						await p1.releaseClaim({ stashId: boundaryMeta.stashId, claimId: reclaimed.claimId }, ctx);
					}
					const claimedAgain = await p1.claim(
						{ stashId: boundaryMeta.stashId, revision: boundaryMeta.revision, leaseMs: 5000 },
						ctx,
					);
					assert.equal(claimedAgain.kind, "claimed");
					Date.now = () => (claimedAgain.kind === "claimed" ? claimedAgain.leaseUntil : originalNow());
					assert.equal(
						await p1.discard({ stashId: boundaryMeta.stashId, revision: boundaryMeta.revision }, ctx),
						"discarded",
						"claimUntil === now is expired for discard",
					);
				} finally {
					Date.now = originalNow;
				}
				await until(p1.current, (cur) => cur === null, within("boundary stash discarded", ctx));

				// M9 validation: empty and oversized drafts and out-of-range baselines are refused.
				await assert.rejects(p1.save({ baseline: MAX_ENTRY_ID + 1, segments: ["x"] }, ctx));
				await assert.rejects(p1.save({ baseline: -1, segments: ["x"] }, ctx));
				await assert.rejects(p1.save({ baseline: 0, segments: [] }, ctx));
				await assert.rejects(p1.save({ baseline: 0, segments: [""] }, ctx));
				await assert.rejects(p1.save({ baseline: 0, segments: Array.from({ length: 513 }, () => "a") }, ctx));
				await assert.rejects(
					p1.save({ baseline: 0, segments: Array.from({ length: 300 }, () => "z".repeat(4_000)) }, ctx),
				);
				assert.equal(p1.current.value, null);
			} finally {
				for (const ref of [p1, p2, pb]) ref.release();
			}
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(ctx);
		}
	},
);

test(
	"bookmarks: the 501st bookmark is refused with limit and existing rows stay intact",
	{ timeout: 120_000 },
	async () => {
		const server = await testServer({ plugins: ["."], leaveOut: ["ssh"] }, ctx);
		try {
			const a = await owner(server, ctx);
			const s1 = await makeSession(server, "Limit", a.person);
			const scope = scopeOf(s1.session, C1);
			await server.host.root(async (c) => {
				const store = await c.get(LibraryStore, {});
				for (let entry = 1; entry <= BOOKMARK_LIMIT; entry++) {
					await store.setBookmark({ ...scope, person: a.person, entry, saved: true }, c);
				}
			}, ctx);
			const client = await server.client(a, ctx);
			const lib = await client.get(ConversationLibrary, scope, ctx);
			try {
				await until(lib.bookmarks, (list) => list.length === BOOKMARK_LIMIT, within("500 bookmarks", ctx));
				await assert.rejects(lib.setBookmark({ entry: MAX_ENTRY_ID + 1, saved: true }, ctx));
				assert.equal(await lib.setBookmark({ entry: 501, saved: true }, ctx), "limit");
				const counts = await rowCounts(server, a.person, scope);
				assert.equal(counts.bookmarks, BOOKMARK_LIMIT);
				// Re-saving an existing bookmark is idempotent and allowed at the limit.
				assert.equal(await lib.setBookmark({ entry: 1, saved: true }, ctx), "ok");
				assert.equal(await lib.setBookmark({ entry: 1, saved: false }, ctx), "ok");
				await until(lib.bookmarks, (list) => list.length === BOOKMARK_LIMIT - 1, within("one removed", ctx));
				assert.equal(await lib.setBookmark({ entry: 501, saved: true }, ctx), "ok");
				await until(
					lib.bookmarks,
					(list) => list.length === BOOKMARK_LIMIT && list.includes(501),
					within("501st added after a removal", ctx),
				);
			} finally {
				lib.release();
			}
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(ctx);
		}
	},
);

test(
	"permissions: read for library, send for stash, person-only, live revocation and archive denial",
	{ timeout: 120_000 },
	async () => {
		const server = await testServer({ plugins: ["."], leaveOut: ["ssh"] }, ctx);
		try {
			const a = await owner(server, ctx);
			const w = await makeSession(server, "Shared", a.person);
			const scope = scopeOf(w.session, C1);
			const outsider = await person(server, { name: "Outsider" }, ctx);
			const viewer = await person(server, { name: "Viewer", in: [w.workspace], role: "viewer" }, ctx);
			const sender = await person(server, { name: "Sender", in: [w.workspace], role: "participant" }, ctx);

			const cOut = await server.client(outsider, ctx);
			const cView = await server.client(viewer, ctx);
			const cSend = await server.client(sender, ctx);
			const cWorker = await server.client({ kind: "worker", session: w.session }, ctx);
			const cServer = await server.client({ kind: "server" } as PiRoamPrincipal, ctx);

			await expectLibraryDenied(cOut, scope, "person without access is refused");
			await expectStashDenied(cOut, scope, "person without access refused for stash");

			// Viewer has Read: library works, stash (requires Send) is refused.
			const vLib = await cView.get(ConversationLibrary, scope, ctx);
			await vLib.release();
			await expectStashDenied(cView, scope, "viewer without send is refused stash");

			// Non-person principals (worker and server) are refused both remotes.
			await expectLibraryDenied(cWorker, scope, "worker refused library");
			await expectStashDenied(cWorker, scope, "worker refused stash");
			await expectLibraryDenied(cServer, scope, "server principal refused library");
			await expectStashDenied(cServer, scope, "server principal refused stash");

			// Participant holds both; revoking their role online cuts both objects and calls.
			const lib = await cSend.get(ConversationLibrary, scope, ctx);
			const stash = await cSend.get(PromptStash, scope, ctx);
			try {
				await lib.setBookmark({ entry: 3, saved: true }, ctx);
				await until(lib.bookmarks, (list) => list.includes(3), within("bookmark before revoke", ctx));
				await thingsStore(server.host, ctx).then((store) =>
					store.unsetRole({ workspace: w.workspace, party: { kind: "person", person: sender.person } }, ctx),
				);
				await until(lib.state, (s) => s.kind !== "live", within("library revoked online", ctx));
				await until(stash.state, (s) => s.kind !== "live", within("stash revoked online", ctx));
				await assert.rejects(lib.setBookmark({ entry: 4, saved: true }, ctx));
				await assert.rejects(stash.save({ baseline: 0, segments: ["after revoke"] }, ctx));
			} finally {
				lib.release();
				stash.release();
			}

			// Archiving the session cuts admission for everyone, even with Read/Send roles intact.
			const ownerLib = await (await server.client(a, ctx)).get(ConversationLibrary, scope, ctx);
			try {
				const things = await thingsStore(server.host, ctx);
				const parent = (await server.host.root(
					async (c) => (await c.get(Things, {})).pi({}, c),
					ctx,
				)) as WorkspaceId;
				await things.setArchived({ parent, workspace: w.workspace, archived: true }, ctx);
				await until(ownerLib.state, (s) => s.kind !== "live", within("library denied once archived", ctx));
				await assert.rejects(ownerLib.setBookmark({ entry: 5, saved: true }, ctx));
				const fresh = await server.client(a, ctx);
				await expectLibraryDenied(fresh, scope, "archived session refuses new library holds");
				await expectStashDenied(fresh, scope, "archived session refuses new stash holds");
			} finally {
				ownerLib.release();
			}
		} finally {
			await server.close(ctx);
		}
	},
);

test(
	"persistence across server restart and SessionRemoved transaction cleanup of all three tables",
	{ timeout: 150_000 },
	async () => {
		let server = await testServer({ plugins: ["."], leaveOut: ["ssh"] }, ctx);
		try {
			const a = await owner(server, ctx);
			const b = await person(server, { name: "Carol", in: [] }, ctx);
			const s1 = await makeSession(server, "ToRemove", a.person);
			const s2 = await makeSession(server, "ToKeep", a.person);
			const things = await thingsStore(server.host, ctx);
			for (const workspace of [s1.workspace, s2.workspace]) {
				await things.setRole(
					{
						workspace,
						party: { kind: "person", person: b.person },
						role: "participant",
						source: { kind: "manual" },
						by: { kind: "manual" },
					},
					ctx,
				);
			}
			const clientA = await server.client(a, ctx);
			const clientB = await server.client(b, ctx);
			const scope1 = scopeOf(s1.session, C1);
			const scope2 = scopeOf(s2.session, C1);
			const libA1 = await clientA.get(ConversationLibrary, scope1, ctx);
			const libB1 = await clientB.get(ConversationLibrary, scope1, ctx);
			const libA2 = await clientA.get(ConversationLibrary, scope2, ctx);
			const libB2 = await clientB.get(ConversationLibrary, scope2, ctx);
			const stA1 = await clientA.get(PromptStash, scope1, ctx);
			const stB1 = await clientB.get(PromptStash, scope1, ctx);
			const stA2 = await clientA.get(PromptStash, scope2, ctx);
			let stashIdBefore = "";
			try {
				await libA1.setBookmark({ entry: 11, saved: true }, ctx);
				await libB1.setBookmark({ entry: 12, saved: true }, ctx);
				await libA2.setBookmark({ entry: 21, saved: true }, ctx);
				await libB2.setBookmark({ entry: 22, saved: true }, ctx);
				await libA1.rememberSearch({ query: "alpha" }, ctx);
				await libA1.rememberSearch({ query: "beta" }, ctx);
				assert.equal((await stA1.save({ baseline: 3, segments: stashDraft }, ctx)).kind, "saved");
				assert.equal((await stB1.save({ baseline: 4, segments: ["bob survives restart"] }, ctx)).kind, "saved");
				assert.equal((await stA2.save({ baseline: 5, segments: ["s2 draft"] }, ctx)).kind, "saved");
				await until(stA1.current, (cur) => cur !== null, within("stA1 persisted", ctx));
				stashIdBefore = stA1.current.value!.stashId;
				await until(libA1.searchHistory, (list) => list.length === 2, within("two search terms", ctx));
			} finally {
				for (const ref of [libA1, libB1, libA2, libB2, stA1, stB1, stA2]) ref.release();
			}

			// Restart on the same data directory: SQLite rows survive.
			server = await server.restart(ctx);
			const clientA2 = await server.client(a, ctx);
			const libAfter = await clientA2.get(ConversationLibrary, scope1, ctx);
			const stAfter = await clientA2.get(PromptStash, scope1, ctx);
			try {
				await until(
					libAfter.bookmarks,
					(list) => list.length === 1 && list[0] === 11,
					within("bookmarks after restart", ctx),
				);
				await until(
					libAfter.searchHistory,
					(list) => list.length === 2 && list[0]?.query === "beta",
					within("search after restart", ctx),
				);
				await until(stAfter.current, (cur) => cur?.stashId === stashIdBefore, within("stash after restart", ctx));
				const metaAfter = stAfter.current.value!;
				const claimed = await stAfter.claim({ stashId: metaAfter.stashId, revision: metaAfter.revision }, ctx);
				assert.equal(claimed.kind, "claimed");
				if (claimed.kind === "claimed") {
					assert.deepEqual(claimed.stash.segments, stashDraft);
					// Release so the row stays unclaimed for the removal test below.
					await stAfter.releaseClaim({ stashId: metaAfter.stashId, claimId: claimed.claimId }, ctx);
				}
			} finally {
				libAfter.release();
				stAfter.release();
			}

			// Permanent session removal: SessionRemoved cleans session 1's rows in all 3 tables (all persons), keeps session 2.
			const storeAfter = await thingsStore(server.host, ctx);
			await storeAfter.removeWorkspace({ workspace: s1.workspace }, ctx);
			await pollUntil(async () => {
				const b1a = await rowCounts(server, a.person, scope1);
				const b1b = await rowCounts(server, b.person, scope1);
				return (
					b1a.bookmarks === 0 &&
					b1a.stashes === 0 &&
					b1a.search === 0 &&
					b1b.bookmarks === 0 &&
					b1b.stashes === 0 &&
					b1b.search === 0
				);
			}, "SessionRemoved cleanup of session 1 in all three tables");
			const keepA = await rowCounts(server, a.person, scope2);
			const keepB = await rowCounts(server, b.person, scope2);
			assert.deepEqual(keepA, { bookmarks: 1, stashes: 1, search: 0 });
			assert.deepEqual(keepB, { bookmarks: 1, stashes: 0, search: 0 });
			const s2Client = await server.client(b, ctx);
			const s2Lib = await s2Client.get(ConversationLibrary, scope2, ctx);
			try {
				assert.deepEqual(s2Lib.bookmarks.value, [22], "session 2 remote still works with its rows");
			} finally {
				s2Lib.release();
			}
		} finally {
			await server.close(ctx);
		}
	},
);
