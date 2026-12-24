import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { activity, modelChanged, switchPlan } from "../policy.ts";
import { applyModel, defaultProfiles, validateProfile, validateProfiles } from "../profile.ts";

const p = defaultProfiles[1]!;
test("policy applies to incoming profile, history and running subagents independently", () => {
	const started = { started: true, running: 0 };
	for (const policy of ["allow-switch", "prefer-fresh", "fresh-only"] as const) {
		const profile = { ...p, policy };
		assert.equal(switchPlan(profile, { ...started, started: false }).kind, "direct");
		assert.equal(
			switchPlan(profile, started).kind,
			policy === "allow-switch" ? "direct" : policy === "prefer-fresh" ? "confirm" : "blocked",
		);
		assert.equal(switchPlan(profile, { ...started, blocked: "busy" }).kind, "blocked");
	}
	assert.equal(switchPlan(null, { ...started, running: 1 }).kind, "confirm");
	assert.equal(switchPlan(p, { ...started, running: 2 }).kind, "confirm");
});
test("pending, streaming, compacting and missing information do not allow a switch", () => {
	for (const docs of [
		undefined,
		{ "pi.live": { run: {} } },
		{ "pi.live": { compactions: [{}] } },
		{ "pi.inbox": { items: [{}] } },
	])
		assert.ok(activity({ entries: [], docs }, false, false).blocked);
	const empty = { entries: [], docs: {} };
	assert.ok(activity(empty, true, false).blocked);
	assert.equal(activity(empty, false, true).started, true);
	assert.equal(activity(empty, false, false).started, false);
	assert.equal(activity({ ...empty, entries: [{}] }, false, false).started, true);
});
test("profiles validate and distinguish inheritance from a restricted empty allowlist", () => {
	assert.equal(validateProfiles(defaultProfiles).length, 4);
	assert.throws(() => validateProfiles([p, p]));
	for (const bad of [
		{ id: "main" },
		{ name: " " },
		{ rolePrompt: "" },
		{ tools: ["read", "read"] },
		{ main: false, subagent: false },
		{ context: "fork", policy: "fresh-only" },
	] as const)
		assert.throws(() => validateProfile({ ...p, ...bad } as typeof p));
	validateProfile({ ...p, tools: [] });
});
test("independent model and thinking overrides do not mutate the preset", () => {
	const current = {
		provider: ids.thing("model-provider", ModelProvider),
		model: ids.model("a"),
		thinking: "low",
	} as const;
	const rows = [
		{
			provider: current.provider,
			name: "provider",
			providerName: "P",
			models: [
				{
					model: current.model,
					reasoning: false,
					name: "a",
					contextWindow: 123,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				},
			],
		},
	];
	assert.equal(applyModel(p, current, undefined), current);
	assert.throws(() => applyModel({ ...p, thinking: "high" }, current, rows));
	assert.equal(modelChanged({ ...p, thinking: "high" }, current), true);
	assert.equal(modelChanged(p, current), false);
	assert.throws(() => applyModel({ ...p, model: { provider: current.provider, model: "missing" } }, current, rows));
	assert.equal(applyModel({ ...p, model: current }, current, rows)?.thinking, "off");
});

test("Orchestrator is an editable and removable main-only preset", () => {
	const main = defaultProfiles.find((p) => p.id === "orchestrator")!;
	assert.equal(main.main, true);
	assert.equal(main.subagent, false);
	const changed = { ...main, name: "Coordinator", rolePrompt: "my custom role" };
	assert.deepEqual(validateProfiles([changed]), [changed]);
	assert.deepEqual(validateProfiles([]), []);
});
