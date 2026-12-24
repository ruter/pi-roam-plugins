import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { ids, kindServer, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import { HISTORY_LIMIT, ProfilesKind } from "../contract.ts";
import { profilesPlugin } from "../plugin.ts";
import { defaultProfiles } from "../profile.ts";
import server from "../server.ts";
import { nextBinding } from "../storage.ts";

// kindServer includes Things, not Sessions. Only its cleanup registry is needed to serve a catalog.
const sessions = {
	name: "pi.sessions",
	facet: defineFacet((host) => {
		host.serve(SessionRemoved, { compose: (rows) => rows.map(({ value }) => value) });
	}),
};

test("profile settings validate writes, survive reload, and reject stale or unauthorized edits", async () => {
	const root = fileURLToPath(new URL("../", import.meta.url));
	const k = await kindServer({ root, server, name: profilesPlugin.name }, ProfilesKind, BACKGROUND_CONTEXT, [
		sessions,
	]);
	try {
		const session = ids.session("catalog-test");
		const place = await k.workspace(session);
		const person = await k.person("Editor", place);
		const profile = { ...defaultProfiles[0]!, id: "custom_1", name: "自定义", tools: [] };
		await assert.rejects(k.thingIn(place, "Bad", { profiles: [profile, profile] }));
		const thing = await k.thingIn(place);
		await k.holding(person, place, thing, async (ref, ctx) => {
			const edit = withTicks(ref, "edit");
			assert.ok(edit);
			assert.deepEqual(edit.profiles.value, defaultProfiles);
			assert.equal(edit.defaultId.value, "");
			await edit.setProfiles({ profiles: defaultProfiles, defaultId: "developer", expectedDefaultId: "" }, ctx);
			assert.equal(edit.defaultId.value, "developer");
			await assert.rejects(
				edit.setProfiles({ profiles: defaultProfiles, defaultId: "architect", expectedDefaultId: "" }, ctx),
			);
			await edit.setProfiles(
				{ profiles: defaultProfiles.map((p) => (p.id === "developer" ? { ...p, enabled: false } : p)) },
				ctx,
			);
			assert.equal(edit.defaultId.value, "");
			await edit.setProfiles({ profiles: defaultProfiles }, ctx);
			assert.equal(edit.defaultId.value, "");
			for (const invalid of [{ rolePrompt: " " }, { tools: ["read", "read"] }, { main: false, subagent: false }]) {
				await assert.rejects(edit.setProfiles({ profiles: [{ ...profile, ...invalid }] }, ctx));
			}
			await edit.setProfiles({ profiles: [profile], expected: defaultProfiles, defaultId: profile.id }, ctx);
			await assert.rejects(edit.setProfiles({ profiles: [], expected: defaultProfiles }, ctx));
			assert.deepEqual(edit.profiles.value, [profile]);
		});
		await k.reload();
		await k.holding(person, place, thing, async (ref, ctx) => {
			assert.deepEqual(ref.profiles?.value, [profile]);
			assert.equal(ref.defaultId?.value, profile.id);
			await ref.setProfiles!({ profiles: [], expected: [profile] }, ctx);
			assert.deepEqual(ref.profiles?.value, []);
			assert.equal(ref.defaultId?.value, "");
		});
		await k.role(place, thing, { kind: "person", person: person.person }, "viewer");
		await k.holding(person, place, thing, async (ref) => {
			assert.ok(withTicks(ref, "read"));
			assert.equal(ref.setProfiles, undefined);
		});
		await k.holding({ kind: "worker", session }, place, thing, async (ref) => {
			assert.ok(withTicks(ref, "use"));
			assert.equal(ref.setProfiles, undefined);
		});
		assert.deepEqual(k.world.errors, []);
	} finally {
		await k.close();
	}
});

test("binding preserves even a null baseline until reset and keeps only the newest changes in order", () => {
	const profile = defaultProfiles[0]!;
	const baseline = {
		provider: ids.thing("test-provider") as ProviderId,
		model: ids.model("example"),
		thinking: "off",
	} as const;
	const start = { conversation: ROOT_CONVERSATION, revision: 0, profile, baseline: null };
	let row = nextBinding(undefined, start);
	assert.throws(() => nextBinding(row, start));
	for (let i = 1; i <= HISTORY_LIMIT; i++) {
		row = nextBinding(row, { ...start, revision: i, profile: { ...profile, name: String(i) }, baseline });
	}
	assert.equal(row.baseline, null);
	assert.equal(row.history.length, HISTORY_LIMIT);
	assert.equal(row.history[0]?.name, "1");
	assert.equal(row.history.at(-1)?.name, String(HISTORY_LIMIT));
	const reset = nextBinding(row, { ...start, revision: row.revision, profile: null });
	const rebound = nextBinding(reset, { ...start, revision: reset.revision, baseline });
	assert.deepEqual(rebound.baseline, baseline);
});
