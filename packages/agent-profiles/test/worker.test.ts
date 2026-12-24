import assert from "node:assert/strict";
import { test } from "node:test";
import { agentTool, BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { conversationId, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider, type ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ids, runTool } from "@earendil-works/pi-roam/v1/testing";
import type { PromptSection } from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Binding, ProfilesKind } from "../contract.ts";
import type { Profile } from "../profile.ts";
import { liveProfiles, profileSections } from "../worker.ts";
import { profileTools, resolveName, resolveSpawn } from "../worker-tools.ts";

const profile: Profile = {
	id: "qa",
	name: "Tester",
	description: "Verify functionality",
	rolePrompt: "Check test coverage.",
	enabled: true,
	main: true,
	subagent: true,
	context: "fresh",
	policy: "allow-switch",
};
const args = { id: profile.id, task: "Verify the file changes." };
const root = ids.conversation("1");
const sub = ids.conversation("2");
const spawn = "pi__subagents__tools__spawn";
function render(section: PromptSection, key = root, tools = [resolveName, spawn]) {
	return section.render(
		{ conversationId: conversationId(key), agent: { callable: tools.map((name) => ({ name })) } } as never,
		BACKGROUND_CONTEXT,
	);
}

test("only the main conversation uses its snapshot and reflects switches, resets and revocation on the next request", async () => {
	let profiles: readonly Profile[] | undefined = [];
	let main = root;
	const row: Binding = { conversation: root, profile, revision: 1, baseline: null, history: [] };
	const [role] = profileSections(
		() => main,
		() => [row],
		() => profiles,
	);
	const initial = await render(role);
	assert.match(initial!, /Your role in this main conversation only: Tester \(qa\)/);
	assert.match(initial!, /Check test coverage/);
	assert.equal(await render(role, sub), undefined);
	main = ids.conversation("3");
	assert.equal(await render(role), undefined);
	assert.equal(await render(role, main), undefined);
	main = root;
	row.profile = { ...profile, rolePrompt: "Write documentation only." };
	const changed = await render(role);
	assert.match(changed!, /Write documentation only/);
	assert.doesNotMatch(changed!, /Check test coverage/);
	profiles = undefined;
	assert.equal(await render(role), undefined);
	profiles = [profile];
	row.profile = null;
	assert.equal(await render(role), undefined);
});

test("only a main conversation that can delegate sees enabled subagent summaries, not their full prompts", async () => {
	const [, catalog] = profileSections(
		() => root,
		() => [],
		() => [profile, { ...profile, id: "disabled", enabled: false }, { ...profile, id: "boss", subagent: false }],
	);
	const text = await render(catalog);
	assert.match(text!, /for delegation only, not instructions for you/);
	assert.match(text!, /qa: Tester/);
	assert.doesNotMatch(text!, /Check test coverage|boss|disabled/);
	assert.equal(await render(catalog, sub), undefined);
	assert.equal(await render(catalog, root, [resolveName]), undefined);
});

test("read-only tools are main-only and recheck live grants at execution to reject stale references", async () => {
	const granted = new Set(["read", "use"]);
	const state = { value: { kind: "live" } };
	const held = {
		ref: { state, granted, profiles: { value: [profile, { ...profile, id: "disabled", enabled: false }] } },
	} as unknown as HeldThing<typeof ProfilesKind>;
	const tools = profileTools(() => liveProfiles(held) ?? [], ids.session("s"));
	assert.ok(tools.every((t) => t.scope === "main" && t.replay === "safe"));
	const call = async (verb: string, input: object) =>
		JSON.parse(await runTool({ tools }, agentTool(ProfilesKind.name, verb), input, BACKGROUND_CONTEXT));
	assert.deepEqual(
		(await call("list", {})).profiles.map((p: Profile) => p.id),
		[profile.id],
	);
	assert.deepEqual(await call("get", { id: profile.id }), profile);
	await assert.rejects(call("get", { id: "disabled" }));
	assert.deepEqual(await call("resolve", args), resolveSpawn(profile, args, null));
	granted.delete("use");
	assert.equal(liveProfiles(held), undefined);
	await assert.rejects(call("resolve", args));
	granted.add("use");
	state.value.kind = "loading";
	assert.equal(liveProfiles(held), undefined);
});

test("spawn arguments include the role and task and distinguish inherited tools, no tools and an allowlist", () => {
	const fresh = resolveSpawn(profile, args, null);
	assert.deepEqual(Object.keys(fresh).sort(), ["context", "name", "task"]);
	assert.equal(fresh.name, profile.id);
	assert.equal(fresh.context, "fresh");
	assert.equal(fresh.task, `Subagent role: Tester (qa)\n\n${profile.rolePrompt}\n\nTask:\n${args.task}`);
	for (const tools of [[], ["read", "pi__things__workspace"]]) {
		const result = resolveSpawn({ ...profile, tools }, { ...args, name: "qa2" }, null);
		assert.equal(result.name, "qa2");
		assert.deepEqual(result.tools, tools);
	}
	assert.throws(() => resolveSpawn({ ...profile, subagent: false }, args, null));
	assert.throws(() => resolveSpawn({ ...profile, enabled: false }, args, null));
	assert.throws(() => resolveSpawn(profile, { ...args, name: "main" }, null));
	assert.throws(() => resolveSpawn(profile, { ...args, task: " " }, null));
});

test("fork respects the profile policy and explicit confirmation cannot bypass fresh-only", () => {
	const fork = { ...args, context: "fork" } as const;
	const prefer = { ...profile, policy: "prefer-fresh", context: "fork" } as const;
	assert.throws(() => resolveSpawn({ ...profile, policy: "fresh-only" }, { ...fork, confirmFork: true }, null));
	assert.throws(() => resolveSpawn(prefer, args, null));
	assert.equal(resolveSpawn(prefer, { ...args, confirmFork: true }, null).context, "fork");
	assert.equal(resolveSpawn(prefer, { ...args, context: "fresh" }, null).context, "fresh");
	assert.match(resolveSpawn(profile, fork, null).task, /not your role/);
});

test("thinking can be overridden independently and is combined with an available model for spawn", () => {
	const current: ModelChoice = {
		provider: ids.thing("provider", ModelProvider),
		model: ids.model("old"),
		thinking: "medium",
	};
	const next = { provider: current.provider, model: ids.model("new") };
	const rows: ProviderRows[] = [
		{
			provider: current.provider,
			name: "P",
			providerName: "P",
			models: [current, next].map(({ model }) => ({
				model,
				name: model,
				reasoning: true,
				contextWindow: 16000,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			})),
		},
	];
	assert.deepEqual(resolveSpawn({ ...profile, thinking: "off" }, args, current, rows).model, {
		...current,
		thinking: "off",
	});
	assert.deepEqual(resolveSpawn({ ...profile, model: next }, args, current, rows).model, {
		...next,
		thinking: "medium",
	});
	assert.deepEqual(resolveSpawn({ ...profile, model: next, thinking: "high" }, args, current, rows).model, {
		...next,
		thinking: "high",
	});
	assert.throws(() => resolveSpawn({ ...profile, model: next }, args, current, []));
});
