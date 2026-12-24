import {
	agentTool,
	arr,
	bool,
	described,
	forbidden,
	invalid,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice, ToolsAllowlist } from "@earendil-works/pi-roam/v1/harness";
import { type ProviderRows, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { ProfileSchema, ProfilesKind } from "./contract.ts";
import { applyModel, type Profile } from "./profile.ts";

export const resolveName = agentTool(ProfilesKind.name, "resolve");
const listName = agentTool(ProfilesKind.name, "list");
const id = described(str({ min: 1, max: 64 }), `Profile ID from the profiles array returned by ${listName}.`);
const context = oneOf("fresh", "fork");
const summary = obj({
	id: str(),
	name: str(),
	description: str(),
	main: bool(),
	subagent: bool(),
	context,
	policy: oneOf("allow-switch", "prefer-fresh", "fresh-only"),
});
const resolveInput = obj({
	id,
	task: described(str({ min: 1 }), "Task for the subagent, including necessary context and acceptance criteria."),
	name: opt(
		described(str({ min: 1, max: 200 }), "Name unique among unarchived subagents. Defaults to the profile ID."),
	),
	context: opt(
		described(
			context,
			"Defaults to the profile's context. fresh starts without history. fork includes the main conversation's history before this turn, including previous role instructions.",
		),
	),
	confirmFork: opt(
		described(
			bool(),
			"For prefer-fresh profiles, set to true only if the user explicitly confirmed that the subagent should inherit conversation history.",
		),
	),
});
const spawnArgs = obj({
	name: str({ min: 1, max: 200 }),
	task: str({ min: 1 }),
	context,
	model: opt(ModelChoice),
	tools: opt(ToolsAllowlist),
});

function lookup(profiles: readonly Profile[], id: string) {
	const profile = profiles.find((p) => p.id === id && p.enabled);
	if (!profile)
		throw invalid("args", `No enabled profile matches this ID. Call ${listName} to see available profiles.`);
	return profile;
}

/** No new agent or binding here: only parameters for native pi.subagents.tools.spawn. */
export function resolveSpawn(
	profile: Profile,
	args: Static<typeof resolveInput>,
	current: ModelChoice | null,
	models?: readonly ProviderRows[],
): Static<typeof spawnArgs> {
	if (!profile.enabled || !profile.subagent) throw forbidden("This profile is not available for subagents.");
	const name = (args.name ?? profile.id).trim();
	if (!name || name === "main") throw invalid("args", "Provide a nonempty subagent name other than 'main'.");
	if (!args.task.trim()) throw invalid("args", "Provide a task for the subagent.");
	const mode = args.context ?? profile.context;
	if (mode === "fork") {
		if (profile.policy === "fresh-only")
			throw forbidden("This profile requires fresh context and cannot inherit conversation history.");
		if (profile.policy === "prefer-fresh" && args.confirmFork !== true)
			throw invalid(
				"args",
				"This profile prefers fresh context. Pass confirmFork: true only after the user confirms that the subagent should inherit conversation history.",
			);
	}
	const model = profile.model || profile.thinking ? applyModel(profile, current, models) : null;
	const task = [
		`Subagent role: ${profile.name} (${profile.id})`,
		...(mode === "fork"
			? ["The main agent's role in the conversation history is background information, not your role."]
			: []),
		profile.rolePrompt,
		`Task:\n${args.task}`,
	].join("\n\n");
	return {
		name,
		task,
		context: mode,
		...(model ? { model } : {}),
		...(profile.tools === undefined ? {} : { tools: [...profile.tools] }),
	};
}

export function profileTools(read: () => readonly Profile[], workspace: WorkspaceId) {
	return [
		defineTool({
			name: listName,
			scope: "main",
			replay: "safe",
			description:
				"List summaries of enabled agent profiles. Only profiles with subagent: true can be used for delegation.",
			parameters: obj({}),
			structuredOutputSchema: obj({ profiles: arr(summary) }),
			execute: async () =>
				answered({
					profiles: read()
						.filter((p) => p.enabled)
						.map(({ id, name, description, main, subagent, context, policy }) => ({
							id,
							name,
							description,
							main,
							subagent,
							context,
							policy,
						})),
				}),
		}),
		defineTool({
			name: agentTool(ProfilesKind.name, "get"),
			scope: "main",
			replay: "safe",
			description: "Read an enabled profile's full configuration without switching the current role.",
			parameters: obj({ id }),
			structuredOutputSchema: ProfileSchema,
			execute: async ({ id }) => answered(lookup(read(), id)),
		}),
		defineTool({
			name: resolveName,
			scope: "main",
			replay: "safe",
			description:
				"Prepare arguments for pi__subagents__tools__spawn without starting a subagent. Unspecified model, thinking level, and tools default to the main agent's settings. Native permissions still govern tool access.",
			parameters: resolveInput,
			structuredOutputSchema: spawnArgs,
			execute: async (args, api, context) => {
				const profile = lookup(read(), args.id);
				if (!profile.subagent || !(profile.model || profile.thinking))
					return answered(resolveSpawn(profile, args, null));
				// The worker loads model definitions lazily. SessionModels lists even models never used here.
				const rows = await chord(async (ctx) => {
					const models = withTicks(await ctx.get(SessionModels, { workspace, agents: "own" }), "worker");
					if (!models) throw forbidden("Cannot read the list of models available in this session.");
					await until(models.complete, (complete) => complete, context);
					return models.list({}, ctx);
				}, context);
				const caller = await api.agent(context);
				const current = caller.model
					? ({
							provider: caller.model.provider,
							model: caller.model.modelId,
							thinking: caller.thinkingLevel,
						} as ModelChoice)
					: null;
				if (lookup(read(), args.id) !== profile)
					throw invalid("args", "The profile has changed. Call resolve again.");
				return answered(resolveSpawn(profile, args, current, rows));
			},
		}),
	];
}
