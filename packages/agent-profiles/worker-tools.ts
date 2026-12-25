import {
	agentTool,
	arr,
	bool,
	checkValue,
	described,
	forbidden,
	invalid,
	nul,
	obj,
	oneOf,
	opt,
	type Reference,
	type Static,
	str,
	union,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice, ThinkingLevel, ToolsAllowlist } from "@earendil-works/pi-roam/v1/harness";
import { type ProviderRows, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, type HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
import { ProfileSchema, ProfilesKind } from "./contract.ts";
import { applyModel, type Profile, validateProfiles } from "./profile.ts";

export const resolveName = agentTool(ProfilesKind.name, "resolve");
const listName = agentTool(ProfilesKind.name, "list");
const createName = agentTool(ProfilesKind.name, "create");
const updateName = agentTool(ProfilesKind.name, "update");
const deleteName = agentTool(ProfilesKind.name, "delete");
const id = described(str({ min: 1, max: 64 }), `Profile ID from the profiles array returned by ${listName}.`);
const context = oneOf("fresh", "fork");
const policy = oneOf("allow-switch", "prefer-fresh", "fresh-only");
const summary = obj({
	id: str(),
	name: str(),
	description: str(),
	main: bool(),
	subagent: bool(),
	context,
	policy,
	enabled: opt(bool()),
});
const includeDisabledField = described(
	bool(),
	"Include disabled profiles. Requires live edit permission on this list.",
);
const modelPatch = obj({
	provider: str({ min: 1, max: 200 }),
	model: str({ min: 1, max: 200 }),
});
const changesSchema = obj({
	name: opt(str({ min: 1, max: 80 })),
	description: opt(str({ max: 500 })),
	rolePrompt: opt(str({ min: 1, max: 24000 })),
	model: opt(union([modelPatch, nul()])),
	thinking: opt(union([ThinkingLevel, nul()])),
	main: opt(bool()),
	subagent: opt(bool()),
	tools: opt(union([arr(str({ min: 1, max: 128 }), { max: 128 }), nul()])),
	context: opt(context),
	policy: opt(policy),
	enabled: opt(bool()),
});
type Changes = Static<typeof changesSchema>;
type EditRef = NonNullable<ReturnType<typeof narrowEditorRef>>;

function narrowEditorRef(ref: Reference<typeof ProfilesKind.contract>) {
	return withTicks(ref, "use", "read", "edit");
}

/** Live edit capability bound to one part exposure; every method rechecks grants at call time. */
export type ProfileEditor = {
	allowed: () => boolean;
	ref: () => EditRef;
};

/** Guards around one part exposure: its generation token and the session's live objects. */
export type ProfileGuard = {
	readonly isCurrent: () => boolean;
	readonly agentLive: () => boolean;
	readonly hereLive: () => boolean;
};

/** Strict validation before Durable's argument coercion can turn malformed values into valid-looking ones. */
function strictArguments(schema: Parameters<typeof checkValue>[0]) {
	return (args: unknown) => {
		const problem = checkValue(schema, args);
		if (problem !== undefined) throw new Error(problem);
		return args as never;
	};
}

/**
 * Visibility and execution guard for write access on one held list. Exposure uses the published `held.granted`
 * snapshot; every call rechecks the generation token, live session objects, live reference and live ticks.
 * Returns undefined when the part must not expose write tools.
 */
export function profileEditor(held: HeldThing<typeof ProfilesKind>, guard: ProfileGuard): ProfileEditor | undefined {
	if (!held.granted.has("use") || !held.granted.has("read") || !held.granted.has("edit")) return undefined;
	const current = (): EditRef => {
		if (!guard.isCurrent() || !guard.agentLive() || !guard.hereLive())
			throw forbidden("This Agent Profiles list or session is no longer current and live for editing.");
		if (held.ref.state.value.kind !== "live")
			throw forbidden("This Agent Profiles list is no longer live for editing.");
		const ref = narrowEditorRef(held.ref);
		if (!ref)
			throw forbidden("Editing agent profiles requires use, read and edit permissions on the current profile list.");
		return ref;
	};
	return {
		allowed: () => {
			try {
				current();
				return true;
			} catch {
				return false;
			}
		},
		ref: current,
	};
}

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

function lookup(profiles: readonly Profile[], id: string, includeDisabled = false) {
	const profile = profiles.find((p) => p.id === id && (includeDisabled || p.enabled));
	if (!profile)
		throw invalid(
			"args",
			includeDisabled
				? `No profile matches this ID. Call ${listName} with includeDisabled: true to see all profiles.`
				: `No enabled profile matches this ID. Call ${listName} to see available profiles.`,
		);
	return profile;
}

function wantsDisabled(args: unknown): boolean {
	return (args as { includeDisabled?: unknown }).includeDisabled === true;
}

function checkedList(profiles: Profile[]): Profile[] {
	try {
		return validateProfiles(profiles);
	} catch (error) {
		throw invalid("args", error instanceof Error ? error.message : "Invalid agent profile.");
	}
}

/** Omitted fields stay unchanged; null clears optional fields; tools: [] is an empty allowlist, not a reset. */
export function patchProfile(profile: Profile, changes: Changes): Profile {
	const next: Profile = { ...profile };
	if (changes.name !== undefined) next.name = changes.name;
	if (changes.description !== undefined) next.description = changes.description;
	if (changes.rolePrompt !== undefined) next.rolePrompt = changes.rolePrompt;
	if (changes.main !== undefined) next.main = changes.main;
	if (changes.subagent !== undefined) next.subagent = changes.subagent;
	if (changes.context !== undefined) next.context = changes.context;
	if (changes.policy !== undefined) next.policy = changes.policy;
	if (changes.enabled !== undefined) next.enabled = changes.enabled;
	if (changes.model !== undefined) {
		if (changes.model === null) delete next.model;
		else next.model = { ...changes.model };
	}
	if (changes.thinking !== undefined) {
		if (changes.thinking === null) delete next.thinking;
		else next.thinking = changes.thinking;
	}
	if (changes.tools !== undefined) {
		if (changes.tools === null) delete next.tools;
		else next.tools = [...changes.tools];
	}
	return next;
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

function writeTools(editor: ProfileEditor) {
	const createParameters = obj({ profile: ProfileSchema });
	const updateParameters = obj({
		id: described(str({ min: 1, max: 64 }), "Profile ID to update, including a disabled profile."),
		changes: changesSchema,
	});
	const deleteParameters = obj({
		id: described(str({ min: 1, max: 64 }), "Profile ID to delete, including a disabled profile."),
	});
	return [
		defineTool({
			name: createName,
			scope: "main",
			description:
				"Create a profile in the current profile list and return the saved profile. Fails if the ID already exists, even on a disabled profile. Never sets the default profile.",
			parameters: createParameters,
			prepareArguments: strictArguments(createParameters),
			structuredOutputSchema: ProfileSchema,
			execute: async ({ profile }, _api, context) => {
				const ref = editor.ref();
				const current = ref.profiles.value;
				if (current.some((row) => row.id === profile.id))
					throw invalid("args", `A profile with ID "${profile.id}" already exists, possibly disabled.`);
				const created: Profile = {
					...profile,
					...(profile.model ? { model: { ...profile.model } } : {}),
					...(profile.tools ? { tools: [...profile.tools] } : {}),
				};
				const next = checkedList([...current, created]);
				await ref.setProfiles(
					{
						profiles: next,
						expected: [...current],
						defaultId: ref.defaultId.value,
						expectedDefaultId: ref.defaultId.value,
					},
					context,
				);
				return answered(created);
			},
		}),
		defineTool({
			name: updateName,
			scope: "main",
			description:
				"Update a profile (enabled or disabled) by id with a patch and return the saved profile. Omitted fields stay unchanged; null clears model, thinking or tools; tools: [] keeps no optional tools. id never changes. Concurrent list or default changes fail; retry from fresh state.",
			parameters: updateParameters,
			prepareArguments: strictArguments(updateParameters),
			structuredOutputSchema: ProfileSchema,
			execute: async ({ id: targetId, changes }, _api, context) => {
				const ref = editor.ref();
				if (Object.keys(changes).length === 0)
					throw invalid("args", "Provide at least one profile field to update.");
				const current = ref.profiles.value;
				const index = current.findIndex((row) => row.id === targetId);
				if (index < 0) throw invalid("args", `No profile with ID "${targetId}" exists in this list.`);
				const updated = patchProfile(current[index]!, changes);
				const next = [...current];
				next[index] = updated;
				checkedList(next);
				await ref.setProfiles(
					{
						profiles: next,
						expected: [...current],
						defaultId: ref.defaultId.value,
						expectedDefaultId: ref.defaultId.value,
					},
					context,
				);
				return answered(updated);
			},
		}),
		defineTool({
			name: deleteName,
			scope: "main",
			description:
				"Delete a profile (enabled or disabled) from the current profile list and answer { id }. Fails for an unknown id. Clears the list default only if the deleted profile was the default. Already-bound conversation snapshots are not changed.",
			parameters: deleteParameters,
			prepareArguments: strictArguments(deleteParameters),
			structuredOutputSchema: obj({ id: str() }),
			execute: async ({ id: targetId }, _api, context) => {
				const ref = editor.ref();
				const current = ref.profiles.value;
				if (!current.some((row) => row.id === targetId))
					throw invalid("args", `No profile with ID "${targetId}" exists in this list.`);
				const next = current.filter((row) => row.id !== targetId);
				checkedList(next);
				await ref.setProfiles(
					{
						profiles: next,
						expected: [...current],
						defaultId: ref.defaultId.value,
						expectedDefaultId: ref.defaultId.value,
					},
					context,
				);
				return answered({ id: targetId });
			},
		}),
	];
}

export function profileTools(read: () => readonly Profile[], workspace: WorkspaceId, editor?: ProfileEditor) {
	const listParameters = editor ? obj({ includeDisabled: opt(includeDisabledField) }) : obj({});
	const getParameters = editor ? obj({ id, includeDisabled: opt(includeDisabledField) }) : obj({ id });
	return [
		defineTool({
			name: listName,
			scope: "main",
			replay: "safe",
			description: editor
				? "List summaries of enabled agent profiles, or all profiles including disabled ones with includeDisabled: true (needs live edit permission). Only profiles with subagent: true can be used for delegation."
				: "List summaries of enabled agent profiles. Only profiles with subagent: true can be used for delegation.",
			parameters: listParameters,
			prepareArguments: strictArguments(listParameters),
			structuredOutputSchema: obj({ profiles: arr(summary) }),
			execute: async (args) => {
				const includeDisabled = wantsDisabled(args);
				if (includeDisabled && (!editor || !editor.allowed()))
					throw forbidden("Listing disabled profiles requires live edit permission on the current profile list.");
				return answered({
					profiles: read()
						.filter((p) => includeDisabled || p.enabled)
						.map(({ id, name, description, main, subagent, context, policy, enabled }) => ({
							id,
							name,
							description,
							main,
							subagent,
							context,
							policy,
							...(includeDisabled ? { enabled } : {}),
						})),
				});
			},
		}),
		defineTool({
			name: agentTool(ProfilesKind.name, "get"),
			scope: "main",
			replay: "safe",
			description: editor
				? "Read a profile's full configuration without switching the current role. Pass includeDisabled: true to read a disabled profile (needs live edit permission)."
				: "Read an enabled profile's full configuration without switching the current role.",
			parameters: getParameters,
			prepareArguments: strictArguments(getParameters),
			structuredOutputSchema: ProfileSchema,
			execute: async (args) => {
				const includeDisabled = wantsDisabled(args);
				if (includeDisabled && (!editor || !editor.allowed()))
					throw forbidden("Reading disabled profiles requires live edit permission on the current profile list.");
				return answered(lookup(read(), args.id, includeDisabled));
			},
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
		...(editor ? writeTools(editor) : []),
	];
}
