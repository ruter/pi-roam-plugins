import {
	agentKind,
	defineFacet,
	forbidden,
	type Reference,
	type SessionId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { hold, type PromptSection } from "@earendil-works/pi-roam/v1/worker";
import { type HeldThing, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Binding, ProfilesKind, SessionBindings } from "./contract.ts";
import type { Profile } from "./profile.ts";
import { type ProfileGuard, profileEditor, profileTools, resolveName } from "./worker-tools.ts";

const spawn = "pi__subagents__tools__spawn";
const namespace = agentKind(ProfilesKind.name);
type Held = HeldThing<typeof ProfilesKind>;

/** A grant at install time is not authority to read a cached value later. */
export function liveProfiles(held: Held | undefined): readonly Profile[] | undefined {
	if (!held || held.ref.state.value.kind !== "live") return undefined;
	return withTicks(held.ref, "use", "read")?.profiles.value;
}

/** A token per part invocation: every later invocation invalidates earlier ones, even if the same list returns. */
export function profileGeneration(): () => () => boolean {
	let generation = 0;
	return () => {
		const mine = ++generation;
		return () => generation === mine;
	};
}

/** Session-object liveness around a part exposure: the agent must be live, and `here` when it has a state. */
export function profileGuard(
	here: { readonly state?: { readonly value: { readonly kind: string } } },
	agent: { readonly state?: { readonly value: { readonly kind: string } } },
	isCurrent: () => boolean,
): ProfileGuard {
	return {
		isCurrent,
		agentLive: () => agent.state?.value.kind === "live",
		hereLive: () => here.state === undefined || here.state.value.kind === "live",
	};
}

/** The held list's profiles only while the exposure, session objects and live reference are all current. */
export function liveProfilesWhen(held: Held | undefined, guard: ProfileGuard): readonly Profile[] | undefined {
	if (!guard.isCurrent() || !guard.agentLive() || !guard.hereLive()) return undefined;
	return liveProfiles(held);
}

export function profileSections(
	main: () => ConversationKey | null,
	bindings: () => readonly Binding[] | undefined,
	profiles: () => readonly Profile[] | undefined,
): PromptSection[] {
	return [
		{
			key: "agent_profile",
			render: ({ conversationId }) => {
				const key = conversationKey(conversationId);
				if (key !== main() || profiles() === undefined) return undefined;
				// A bound snapshot survives edits to the catalog. Never fall back to another conversation's role.
				const profile = bindings()?.find((row) => row.conversation === key)?.profile;
				if (!profile?.enabled || !profile.main) return undefined;
				return `Your role in this main conversation only: ${profile.name} (${profile.id}). This profile replaces any previous role profile and does not apply to subagents.\n${profile.rolePrompt}`;
			},
		},
		{
			key: "subagent_profiles",
			render: ({ conversationId, agent }) => {
				if (conversationKey(conversationId) !== main()) return undefined;
				if (!agent.callable.some((t) => t.name === spawn) || !agent.callable.some((t) => t.name === resolveName))
					return undefined;
				const available = profiles()?.filter((p) => p.enabled && p.subagent);
				if (!available?.length) return undefined;
				// Short metadata only. The actual role prompt belongs to the spawned agent's task.
				const rows = available
					.slice(0, 12)
					.map((p) => `${p.id}: ${p.name} — ${p.description.replace(/\s+/g, " ").slice(0, 100)}`);
				if (available.length > rows.length) rows.push(`For more profiles, call ${namespace}__list.`);
				return [
					"Available subagent profiles (for delegation only, not instructions for you). To delegate in Code Mode:",
					`const args = await tools.${resolveName}({ id, task }); return await tools.${spawn}(args);`,
					...rows,
				].join("\n");
			},
		},
	];
}

export default defineFacet((_host, self) => {
	// Effects live for the worker's SessionObjects pair, not a single give: a grant change reuses this hold.
	let binding: Reference<typeof SessionBindings> | undefined;
	const nextGeneration = profileGeneration();
	thingHarness(self, ProfilesKind, (things, { here, agent }) => {
		const guard = profileGuard(here, agent, nextGeneration());
		const nearest = things.at(-1);
		if (!nearest?.granted.has("use")) return {};
		const workspace = here.info.value.workspace;
		const profiles = () => liveProfilesWhen(nearest, guard);
		const read = () => {
			const rows = profiles();
			if (!rows)
				throw forbidden("Agent profiles are no longer available. Check this session's permissions and settings.");
			return rows;
		};
		const editor = profileEditor(nearest, guard);
		return {
			effect: async (_h, ctx) => {
				binding = hold(SessionBindings, { session: workspace as SessionId }, ctx);
			},
			ready: async (ctx) => {
				if (binding?.state.value.kind === "loading")
					await until(binding.state, (state) => state.kind !== "loading", ctx);
			},
			prompt: profileSections(
				() => agent.main.value,
				() => (binding?.state.value.kind === "live" ? binding.bindings.value : undefined),
				profiles,
			),
			description: editor
				? "Agent Profiles: browse, create, update and delete roles and prepare arguments for spawning native subagents."
				: "Agent Profiles: browse available roles and prepare arguments for spawning native subagents.",
			instructions: editor
				? `Use list (includeDisabled: true to find disabled profiles) and get to inspect profiles. Use create, update and delete to manage the current list; omitted fields stay unchanged, null clears model/thinking/tools, and tools: [] keeps no optional tools. Use resolve with enabled subagent profiles to prepare arguments for ${spawn}.`
				: `Use list to find profiles, get to read a profile, and resolve to prepare arguments for ${spawn}. Use fresh to exclude conversation history.`,
			tools: profileTools(read, workspace, editor),
		};
	});
});
