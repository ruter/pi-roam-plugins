import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	agentTool,
	BACKGROUND_CONTEXT,
	checkValue,
	defineFacet,
	invalid,
	type Party,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { ids, kindServer, Place } from "@earendil-works/pi-roam/v1/testing";
import { ProfilesKind } from "../contract.ts";
import { profilesPlugin } from "../plugin.ts";
import { sameProfile } from "../policy.ts";
import { defaultMain, type Profile, validateProfiles } from "../profile.ts";
import server from "../server.ts";
import { liveProfilesWhen, profileGeneration, profileGuard } from "../worker.ts";
import { type ProfileGuard, profileEditor, profileTools } from "../worker-tools.ts";

const verb = (name: string) => agentTool(ProfilesKind.name, name);
const listTool = verb("list");
const getTool = verb("get");
const createTool = verb("create");
const updateTool = verb("update");
const deleteTool = verb("delete");
assert.equal(listTool, "ruter__agent_profiles__profiles__list");

const base: Profile = {
	id: "alpha",
	name: "Alpha",
	description: "First custom role",
	rolePrompt: "Do alpha work.",
	model: { provider: "prov", model: "model-1" },
	thinking: "medium",
	main: true,
	subagent: true,
	context: "fresh",
	tools: ["read", "edit"],
	policy: "allow-switch",
	enabled: true,
};

type SetProfilesArgs = {
	profiles: Profile[];
	expected?: Profile[];
	defaultId?: string;
	expectedDefaultId?: string;
};

/** Matches a ChordError of the given code (and reason, for invalid arguments). */
function errorCode(code: "invalid" | "forbidden", reason?: string) {
	return (error: unknown) => {
		assert.equal((error as { code?: string }).code, code);
		if (reason !== undefined) assert.equal((error as { reason?: string }).reason, reason);
		return true;
	};
}

/** Minimal in-memory stand-in for a live held catalog reference, including server CAS/default rules. */
function fakeHeld(initial: Profile[] = [base], initialDefault = base.id) {
	const state = {
		profiles: structuredClone(initial),
		defaultId: initialDefault,
		live: "live",
		granted: new Set(["use", "read", "edit"]),
		heldGranted: new Set(["use", "read", "edit"]),
		current: true,
		agentLive: true,
		hereLive: true,
		calls: [] as SetProfilesArgs[],
	};
	const ref = {
		state: {
			get value() {
				return { kind: state.live };
			},
		},
		granted: state.granted,
		profiles: {
			get value() {
				return state.profiles;
			},
		},
		defaultId: {
			get value() {
				return state.defaultId;
			},
		},
		setProfiles: async (args: SetProfilesArgs) => {
			state.calls.push(structuredClone(args));
			if (args.expectedDefaultId !== undefined && args.expectedDefaultId !== state.defaultId)
				throw new Error("default changed");
			if (
				args.expected &&
				(args.expected.length !== state.profiles.length ||
					args.expected.some((p, i) => !sameProfile(p, state.profiles[i]!)))
			)
				throw new Error("list changed");
			validateProfiles(args.profiles);
			state.defaultId = defaultMain(args.profiles, args.defaultId ?? state.defaultId)?.id ?? "";
			state.profiles = structuredClone(args.profiles);
		},
	};
	const held = { ref, thing: ids.thing("fake-catalog"), granted: state.heldGranted } as never;
	const guard: ProfileGuard = {
		isCurrent: () => state.current,
		agentLive: () => state.agentLive,
		hereLive: () => state.hereLive,
	};
	const editor = profileEditor(held as never, guard);
	assert.ok(editor);
	const tools = profileTools(() => state.profiles, ids.session("s"), editor);
	const call = async (name: string, input: object) => {
		const tool = tools.find((t) => t.name === name);
		assert.ok(tool, `missing tool ${name}`);
		const prepared = tool.prepareArguments ? tool.prepareArguments(input) : input;
		const problem = checkValue(tool.parameters, prepared);
		if (problem) throw new Error(`schema: ${problem}`);
		const result = await tool.execute(prepared as never, {} as never, BACKGROUND_CONTEXT);
		return result.structuredOutput as Record<string, unknown> & { profiles?: Profile[] };
	};
	return { state, ref, held, tools, editor, call };
}

test("write tools are main-only and non-replay-safe; read-only schemas omit includeDisabled", async () => {
	const session = ids.session("s");
	const readOnly = profileTools(() => [base], session);
	assert.equal(readOnly.length, 3);
	assert.ok(readOnly.every((t) => t.scope === "main" && t.replay === "safe"));
	const roList = readOnly.find((t) => t.name === listTool)!;
	const roGet = readOnly.find((t) => t.name === getTool)!;
	assert.notEqual(checkValue(roList.parameters, { includeDisabled: true }), undefined);
	assert.notEqual(checkValue(roGet.parameters, { id: base.id, includeDisabled: true }), undefined);
	await assert.rejects(
		roList.execute({ includeDisabled: true } as never, {} as never, BACKGROUND_CONTEXT),
		errorCode("forbidden"),
	);
	await assert.rejects(
		roGet.execute({ id: base.id, includeDisabled: true } as never, {} as never, BACKGROUND_CONTEXT),
		errorCode("forbidden"),
	);

	const { tools } = fakeHeld();
	assert.equal(tools.length, 6);
	for (const name of [createTool, updateTool, deleteTool]) {
		const tool = tools.find((t) => t.name === name)!;
		assert.equal(tool.scope, "main");
		assert.notEqual(tool.replay, "safe");
	}
	for (const name of [listTool, getTool, verb("resolve")]) {
		assert.equal(tools.find((t) => t.name === name)!.replay, "safe");
	}
	const update = tools.find((t) => t.name === updateTool)!;
	assert.match(String(checkValue(update.parameters, { id: "alpha", changes: { id: "beta" } })), /id/);
	assert.match(String(checkValue(update.parameters, { id: "alpha", changes: { nope: 1 } })), /nope/);
	assert.match(String(checkValue(update.parameters, { id: "alpha", changes: { name: null } })), /name/);
});

test("strict prepareArguments rejects malformed values before coercion on all five tools", () => {
	const { tools } = fakeHeld();
	const cases: [string, object, RegExp][] = [
		[createTool, { profile: { ...base, id: "bad", tools: "" } }, /profile\/tools|tools/],
		[updateTool, { id: base.id, changes: { name: null } }, /changes\/name|name/],
		[updateTool, { id: base.id, changes: { model: "" } }, /changes\/model|model/],
		[updateTool, { id: base.id, changes: { thinking: false } }, /changes\/thinking|thinking/],
		[updateTool, { id: base.id, changes: { tools: "" } }, /changes\/tools|tools/],
		[deleteTool, { id: null }, /\/id|id/],
		[listTool, { includeDisabled: "true" }, /includeDisabled/],
		[listTool, { includeDisabled: null }, /includeDisabled/],
		[listTool, { includeDisabled: 1 }, /includeDisabled/],
		[getTool, { id: null }, /\/id|id/],
	];
	for (const [name, input, pattern] of cases) {
		const tool = tools.find((t) => t.name === name)!;
		assert.ok(tool.prepareArguments, `${name} needs strict prepareArguments`);
		assert.throws(() => tool.prepareArguments!(input), pattern);
	}
});

test("create/update/delete handle disabled ids, null clears, empty tools, duplicates, defaults and validation", async () => {
	const h = fakeHeld();
	const created = (await h.call(createTool, {
		profile: { ...base, id: "beta", name: "Beta", tools: [], model: undefined, thinking: undefined },
	})) as unknown as Profile;
	assert.equal(created.id, "beta");
	assert.deepEqual(created.tools, []);
	assert.equal(h.state.defaultId, base.id);

	const callsBefore = h.state.calls.length;
	await assert.rejects(h.call(createTool, { profile: base }), errorCode("invalid", "args"));
	h.state.profiles = h.state.profiles.map((p) => (p.id === "beta" ? { ...p, enabled: false } : p));
	await assert.rejects(h.call(createTool, { profile: { ...base, id: "beta" } }), errorCode("invalid", "args"));
	assert.equal(h.state.calls.length, callsBefore);

	const enabledOnly = await h.call(listTool, {});
	assert.deepEqual(
		enabledOnly.profiles!.map((p) => p.id),
		["alpha"],
	);
	assert.deepEqual(Object.keys(enabledOnly.profiles![0]!), [
		"id",
		"name",
		"description",
		"main",
		"subagent",
		"context",
		"policy",
	]);
	assert.equal("enabled" in enabledOnly.profiles![0]!, false);
	const all = await h.call(listTool, { includeDisabled: true });
	assert.deepEqual(
		all.profiles!.map((p) => `${p.id}:${p.enabled}`),
		["alpha:true", "beta:false"],
	);
	assert.deepEqual(Object.keys(all.profiles![0]!), [
		"id",
		"name",
		"description",
		"main",
		"subagent",
		"context",
		"policy",
		"enabled",
	]);
	await assert.rejects(h.call(getTool, { id: "beta" }), errorCode("invalid", "args"));
	const gotBeta = (await h.call(getTool, { id: "beta", includeDisabled: true })) as unknown as Profile;
	assert.equal(gotBeta.enabled, false);

	const disabledUpdated = (await h.call(updateTool, {
		id: "beta",
		changes: { description: "Disabled beta" },
	})) as unknown as Profile;
	assert.deepEqual(disabledUpdated.tools, []);
	assert.equal(disabledUpdated.enabled, false);

	const cleared = (await h.call(updateTool, {
		id: base.id,
		changes: { model: null, thinking: null, tools: null },
	})) as unknown as Profile;
	assert.deepEqual(Object.keys(cleared).sort(), [
		"context",
		"description",
		"enabled",
		"id",
		"main",
		"name",
		"policy",
		"rolePrompt",
		"subagent",
	]);
	assert.equal(h.state.defaultId, base.id);

	const beforeEmpty = h.state.calls.length;
	await assert.rejects(h.call(updateTool, { id: base.id, changes: {} }), errorCode("invalid", "args"));
	assert.equal(h.state.calls.length, beforeEmpty);

	const beforeUnknown = h.state.calls.length;
	await assert.rejects(h.call(updateTool, { id: "missing", changes: { name: "X" } }), errorCode("invalid", "args"));
	await assert.rejects(h.call(deleteTool, { id: "missing" }), errorCode("invalid", "args"));
	assert.equal(h.state.calls.length, beforeUnknown);

	const beforeInvalid = h.state.calls.length;
	const snapshotBefore = structuredClone(h.state.profiles);
	for (const changes of [
		{ rolePrompt: " " },
		{ name: " " },
		{ tools: ["read", "read"] },
		{ main: false, subagent: false },
		{ policy: "fresh-only", context: "fork" },
	]) {
		await assert.rejects(h.call(updateTool, { id: base.id, changes }), errorCode("invalid", "args"));
	}
	await assert.rejects(h.call(createTool, { profile: { ...base, id: "main" } }), errorCode("invalid", "args"));
	assert.equal(h.state.calls.length, beforeInvalid);
	assert.deepEqual(h.state.profiles, snapshotBefore);

	const hundred = Array.from({ length: 100 }, (_, i) => ({ ...base, id: `p${i}` }));
	h.state.profiles = hundred;
	await assert.rejects(h.call(createTool, { profile: { ...base, id: "overflow" } }), errorCode("invalid", "args"));
	h.state.profiles = structuredClone(snapshotBefore);

	await h.call(updateTool, { id: base.id, changes: { enabled: false } });
	assert.equal(h.state.defaultId, "");
	h.state.profiles = structuredClone(snapshotBefore);
	h.state.defaultId = base.id;
	await h.call(updateTool, { id: base.id, changes: { main: false, subagent: true } });
	assert.equal(h.state.defaultId, "");

	h.state.profiles = structuredClone(snapshotBefore);
	h.state.defaultId = base.id;
	await h.call(deleteTool, { id: "beta" });
	assert.equal(h.state.defaultId, base.id);
	assert.deepEqual(await h.call(deleteTool, { id: base.id }), { id: base.id });
	assert.equal(h.state.defaultId, "");
	assert.deepEqual(h.state.profiles, []);
});

test("tools omission, empty list and null behave distinctly; model and thinking set and clear independently", async () => {
	const h = fakeHeld();
	let saved = (await h.call(updateTool, { id: base.id, changes: { description: "omitted" } })) as unknown as Profile;
	assert.deepEqual(saved.tools, ["read", "edit"]);
	assert.deepEqual(saved.model, { provider: "prov", model: "model-1" });
	assert.equal(saved.thinking, "medium");

	saved = (await h.call(updateTool, { id: base.id, changes: { tools: [] } })) as unknown as Profile;
	assert.deepEqual(saved.tools, []);
	saved = (await h.call(updateTool, { id: base.id, changes: { description: "still empty" } })) as unknown as Profile;
	assert.deepEqual(saved.tools, []);
	saved = (await h.call(updateTool, { id: base.id, changes: { tools: null } })) as unknown as Profile;
	assert.equal("tools" in saved, false);

	saved = (await h.call(updateTool, {
		id: base.id,
		changes: { model: { provider: "prov2", model: "model-2" } },
	})) as unknown as Profile;
	assert.deepEqual(saved.model, { provider: "prov2", model: "model-2" });
	assert.equal(saved.thinking, "medium");
	saved = (await h.call(updateTool, { id: base.id, changes: { thinking: "high" } })) as unknown as Profile;
	assert.deepEqual(saved.model, { provider: "prov2", model: "model-2" });
	assert.equal(saved.thinking, "high");
	saved = (await h.call(updateTool, { id: base.id, changes: { model: null } })) as unknown as Profile;
	assert.equal("model" in saved, false);
	assert.equal(saved.thinking, "high");
	saved = (await h.call(updateTool, { id: base.id, changes: { thinking: null } })) as unknown as Profile;
	assert.equal("thinking" in saved, false);
});

test("write and includeDisabled executions recheck current, live, use, read and edit", async () => {
	const h = fakeHeld([base, { ...base, id: "off", enabled: false }]);
	const cases: { run: () => Promise<unknown> }[] = [
		{ run: () => h.call(createTool, { profile: { ...base, id: "new-one" } }) },
		{ run: () => h.call(updateTool, { id: "alpha", changes: { name: "Changed" } }) },
		{ run: () => h.call(deleteTool, { id: "alpha" }) },
		{ run: () => h.call(listTool, { includeDisabled: true }) },
		{ run: () => h.call(getTool, { id: "off", includeDisabled: true }) },
	];
	for (const tick of ["use", "read", "edit"]) {
		h.state.granted.delete(tick);
		for (const c of cases) await assert.rejects(c.run(), errorCode("forbidden"));
		h.state.granted.add(tick);
	}
	assert.equal(h.state.calls.length, 0);

	for (const state of ["loading", "failed", "ended"]) {
		h.state.live = state;
		assert.equal(h.editor.allowed(), false);
		for (const c of cases) await assert.rejects(c.run(), errorCode("forbidden"));
	}
	h.state.live = "live";
	h.state.current = false;
	assert.equal(h.editor.allowed(), false);
	for (const c of cases) await assert.rejects(c.run(), errorCode("forbidden"));
	h.state.current = true;

	h.state.agentLive = false;
	assert.equal(h.editor.allowed(), false);
	for (const c of cases) await assert.rejects(c.run(), errorCode("forbidden"));
	h.state.agentLive = true;

	h.state.hereLive = false;
	assert.equal(h.editor.allowed(), false);
	for (const c of cases) await assert.rejects(c.run(), errorCode("forbidden"));
	h.state.hereLive = true;

	assert.equal(h.state.calls.length, 0);
	assert.deepEqual(await cases[1]!.run(), { ...base, name: "Changed" });

	// Exposure decisions use held.granted; live ticks are still rechecked at execution.
	for (const missing of ["use", "read", "edit"]) {
		h.state.heldGranted.delete(missing);
		const held = { ref: h.ref, thing: ids.thing("fake-catalog"), granted: h.state.heldGranted } as never;
		assert.equal(
			profileEditor(held, {
				isCurrent: () => true,
				agentLive: () => true,
				hereLive: () => true,
			}),
			undefined,
		);
		h.state.heldGranted.add(missing);
	}
	for (const missing of ["use", "read", "edit"]) {
		const held = {
			ref: {
				...h.ref,
				state: { value: { kind: "live" } },
				granted: new Set(["use", "read", "edit"].filter((t) => t !== missing)),
			},
			thing: ids.thing("fake-catalog"),
			granted: new Set(["use", "read", "edit"]),
		};
		const editor = profileEditor(held as never, {
			isCurrent: () => true,
			agentLive: () => true,
			hereLive: () => true,
		});
		assert.ok(editor, "held.granted decides exposure");
		assert.equal(editor.allowed(), false, "live ref ticks decide execution");
		await assert.rejects(async () => editor.ref(), errorCode("forbidden"));
	}
});

test("stale generation callback stays invalid after A -> B -> A; non-live agent or here blocks read and write", async () => {
	const next = profileGeneration();
	const isA1 = next();
	const isB = next();
	const isA2 = next();
	assert.equal(isA1(), false);
	assert.equal(isB(), false);
	assert.equal(isA2(), true);

	const state = {
		profiles: [base],
		live: "live",
		granted: new Set(["use", "read", "edit"]),
	};
	const ref = {
		state: {
			get value() {
				return { kind: state.live };
			},
		},
		granted: state.granted,
		profiles: {
			get value() {
				return state.profiles;
			},
		},
	};
	const held = {
		ref,
		thing: ids.thing("fake-catalog"),
		granted: new Set(["use", "read", "edit"]),
	} as never;
	const liveAgent = { state: { value: { kind: "live" } } };
	const liveHere = { state: { value: { kind: "live" } } };
	const staleGuard = profileGuard(liveHere, liveAgent, isA1);
	const freshGuard = profileGuard(liveHere, liveAgent, isA2);
	assert.equal(liveProfilesWhen(held as never, staleGuard), undefined);
	assert.deepEqual(liveProfilesWhen(held as never, freshGuard), [base]);
	const stale = profileEditor(held as never, staleGuard);
	assert.ok(stale);
	await assert.rejects(async () => stale.ref(), errorCode("forbidden"));
	const fresh = profileEditor(held as never, freshGuard);
	assert.ok(fresh);
	assert.deepEqual(await fresh.ref().profiles.value, [base]);

	// Still-live catalog, but agent is not live: read and write guards both refuse.
	const loadingAgent = { state: { value: { kind: "loading" } } };
	const deadAgentGuard = profileGuard(liveHere, loadingAgent, () => true);
	assert.equal(deadAgentGuard.agentLive(), false);
	assert.equal(liveProfilesWhen(held as never, deadAgentGuard), undefined);
	const deadAgentEditor = profileEditor(held as never, deadAgentGuard);
	assert.ok(deadAgentEditor);
	assert.equal(deadAgentEditor.allowed(), false);
	await assert.rejects(async () => deadAgentEditor.ref(), errorCode("forbidden"));

	// Non-live here blocks too; here without a state is treated as live.
	const failedHere = { state: { value: { kind: "failed" } } };
	const deadHereGuard = profileGuard(failedHere, liveAgent, () => true);
	assert.equal(deadHereGuard.hereLive(), false);
	assert.equal(liveProfilesWhen(held as never, deadHereGuard), undefined);
	assert.equal(profileEditor(held as never, deadHereGuard)?.allowed(), false);
	const noHereState = profileGuard({}, liveAgent, () => true);
	assert.equal(noHereState.hereLive(), true);
	assert.deepEqual(liveProfilesWhen(held as never, noHereState), [base]);
});

test("CAS conflicts propagate from setProfiles without retry or overwrite", async () => {
	const h = fakeHeld();
	h.ref.setProfiles = async () => {
		throw invalid("args", "The profile list changed. Refresh and try again.");
	};
	await assert.rejects(h.call(updateTool, { id: base.id, changes: { name: "Nope" } }), errorCode("invalid", "args"));
	assert.equal(h.state.profiles[0]!.name, "Alpha");
});

test("defaults and both CAS snapshots are forwarded on create, update and delete", async () => {
	const h = fakeHeld();
	const beforeCreate = structuredClone(h.state.profiles);
	await h.call(createTool, { profile: { ...base, id: "beta" } });
	let sent = h.state.calls.at(-1)!;
	assert.deepEqual(sent.expected, beforeCreate);
	assert.equal(sent.expectedDefaultId, base.id);
	assert.equal(sent.defaultId, base.id);
	assert.deepEqual(sent.profiles, [...beforeCreate, { ...base, id: "beta" }]);

	const beforeUpdate = structuredClone(h.state.profiles);
	await h.call(updateTool, { id: base.id, changes: { name: "Beta" } });
	sent = h.state.calls.at(-1)!;
	assert.deepEqual(sent.expected, beforeUpdate);
	assert.equal(sent.expectedDefaultId, base.id);
	assert.equal(sent.defaultId, base.id);
	assert.equal(sent.profiles.find((p) => p.id === base.id)?.name, "Beta");

	const beforeDelete = structuredClone(h.state.profiles);
	await h.call(deleteTool, { id: "beta" });
	sent = h.state.calls.at(-1)!;
	assert.deepEqual(sent.expected, beforeDelete);
	assert.equal(sent.expectedDefaultId, base.id);
	assert.equal(sent.defaultId, base.id);
	assert.ok(!sent.profiles.some((p) => p.id === "beta"));
});

const sessions = {
	name: "pi.sessions",
	facet: defineFacet((host) => {
		host.serve(SessionRemoved, { compose: (rows) => rows.map(({ value }) => value) });
	}),
};

test("real catalog server enforces list and default CAS for concurrent worker edits", async () => {
	const root = fileURLToPath(new URL("../", import.meta.url));
	const k = await kindServer({ root, server, name: profilesPlugin.name }, ProfilesKind, BACKGROUND_CONTEXT, [
		sessions,
	]);
	try {
		const sessionA = ids.session("cas-a");
		const sessionB = ids.session("cas-b");
		const place = await k.workspace(sessionA);
		const thing = await k.thingIn(place, "Agent Profiles", {});
		const partyA: Party = { kind: "agent", session: sessionA };
		const partyB: Party = { kind: "agent", session: sessionB };
		await k.role(place, thing, partyA, "admin");
		await k.role(place, thing, partyB, "admin");
		const holders = await k.holders(
			[
				{ kind: "worker", session: sessionA },
				{ kind: "worker", session: sessionB },
			],
			place,
			thing,
		);
		try {
			const [a, b] = holders.held;
			assert.ok(a && b);
			const editA = withTicks(a.ref, "edit")!;
			const editB = withTicks(b.ref, "edit")!;
			assert.ok(editA && editB);
			const expected = editA.profiles.value;
			const expectedDefaultId = editA.defaultId.value;
			const nextA = expected.map((p) => (p.id === "developer" ? { ...p, name: "Developer A" } : p));
			const nextB = expected.map((p) => (p.id === "developer" ? { ...p, name: "Developer B" } : p));
			const race = await Promise.allSettled([
				editA.setProfiles(
					{ profiles: nextA, expected: [...expected], defaultId: expectedDefaultId, expectedDefaultId },
					a.ctx,
				),
				editB.setProfiles(
					{ profiles: nextB, expected: [...expected], defaultId: expectedDefaultId, expectedDefaultId },
					b.ctx,
				),
			]);
			assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
			assert.equal(race.filter((r) => r.status === "rejected").length, 1);
			const rejected = race.find((r) => r.status === "rejected");
			assert.ok(rejected?.status === "rejected");
			errorCode("invalid", "args")(rejected.reason);
			for (let i = 0; i < 100 && editA.profiles.value.find((p) => p.id === "developer")?.name === "Developer"; i++) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			const winner = editA.profiles.value.find((p) => p.id === "developer")?.name;
			assert.ok(winner === "Developer A" || winner === "Developer B");
			const profilesNow = editA.profiles.value;
			const defaultNow = editA.defaultId.value;
			await editA.setProfiles(
				{ profiles: profilesNow, expected: profilesNow, defaultId: "developer", expectedDefaultId: defaultNow },
				a.ctx,
			);
			await assert.rejects(
				editB.setProfiles(
					{ profiles: profilesNow, expected: profilesNow, defaultId: defaultNow, expectedDefaultId: defaultNow },
					b.ctx,
				),
				errorCode("invalid", "args"),
			);
		} finally {
			await holders.release();
		}
		assert.deepEqual(k.world.errors, []);
	} finally {
		await k.close();
	}
});

test("real catalog server rejects worker writes to a non-nearest parent list, while persons and nearest workers may write", async () => {
	const root = fileURLToPath(new URL("../", import.meta.url));
	const k = await kindServer({ root, server, name: profilesPlugin.name }, ProfilesKind, BACKGROUND_CONTEXT, [
		sessions,
	]);
	try {
		const session = ids.session("nearest-worker");
		const party: Party = { kind: "agent", session };
		const by = { kind: "plugin" as const, plugin: ids.plugin("test.maker") };
		const parentPlace = await k.things.makeWorkspace(
			{ kind: Place.name, workspace: k.pi, name: "parent", input: {}, by },
			BACKGROUND_CONTEXT,
		);
		await k.things.setRole({ workspace: parentPlace, party, role: "editor", source: by, by }, BACKGROUND_CONTEXT);
		const nearPlace = await k.things.makeWorkspace(
			{ kind: Place.name, workspace: parentPlace, name: "near", input: {}, by },
			BACKGROUND_CONTEXT,
		);
		const parentThing = await k.thingIn(parentPlace, "Parent profiles", {});
		const nearThing = await k.thingIn(nearPlace, "Near profiles", {});
		// Worker has admin/edit on the parent, only editor (use, no edit) on the nearer override.
		await k.role(parentPlace, parentThing, party, "admin");
		await k.role(nearPlace, nearThing, party, "editor");
		const worker = { kind: "worker", session } as const;

		await k.holding(worker, nearPlace, parentThing, async (ref, ctx) => {
			const edit = withTicks(ref, "edit");
			assert.ok(edit, "worker holds edit on the parent thing itself");
			const before = structuredClone(edit.profiles.value);
			await assert.rejects(
				edit.setProfiles(
					{
						profiles: before,
						expected: before,
						defaultId: edit.defaultId.value,
						expectedDefaultId: edit.defaultId.value,
					},
					ctx,
				),
				errorCode("invalid", "args"),
			);
		});

		// Even when the nearer override also grants edit, a direct write to the parent is refused.
		await k.role(nearPlace, nearThing, party, "admin");
		await k.holding(worker, nearPlace, parentThing, async (ref, ctx) => {
			const edit = withTicks(ref, "edit")!;
			await assert.rejects(
				edit.setProfiles({ profiles: edit.profiles.value, expected: edit.profiles.value }, ctx),
				errorCode("invalid", "args"),
			);
		});
		// The nearest list itself accepts the worker's write.
		await k.holding(worker, nearPlace, nearThing, async (ref, ctx) => {
			const edit = withTicks(ref, "edit")!;
			const before = structuredClone(edit.profiles.value);
			await edit.setProfiles(
				{
					profiles: before,
					expected: before,
					defaultId: edit.defaultId.value,
					expectedDefaultId: edit.defaultId.value,
				},
				ctx,
			);
		});

		// Person editors can still edit any list they have edit on, even with a nearer override present.
		const person = await k.person("Parent editor", parentPlace);
		await k.holding(person, parentPlace, parentThing, async (ref, ctx) => {
			const edit = withTicks(ref, "edit")!;
			await edit.setProfiles(
				{
					profiles: edit.profiles.value,
					expected: edit.profiles.value,
					defaultId: "developer",
					expectedDefaultId: edit.defaultId.value,
				},
				ctx,
			);
			assert.equal(edit.defaultId.value, "developer");
		});
		assert.deepEqual(k.world.errors, []);
	} finally {
		await k.close();
	}
});
