import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import type { Profile } from "./profile.ts";

const english = messages.in(undefined);

/** Projection of Pi 1.10 AgentConversation.view. Missing activity data must never unlock switching. */
type Feed = {
	entries?: readonly unknown[];
	docs?: {
		"pi.live"?: { run?: unknown; compactions?: readonly unknown[] };
		"pi.inbox"?: { items?: readonly unknown[] };
	};
};
export function activity(view: unknown, busy: boolean, hasHistory: boolean, t = english) {
	const feed = view as Feed | null;
	const live = feed?.docs?.["pi.live"];
	const queue = feed?.docs?.["pi.inbox"]?.items;
	const blocked =
		!feed?.docs || !Array.isArray(feed.entries)
			? t("pickerWaiting")
			: busy || live?.run !== undefined
				? t("pickerBusy")
				: live?.compactions?.length
					? t("pickerCompacting")
					: queue?.length
						? t("pickerQueued")
						: undefined;
	return { blocked, started: hasHistory || Boolean(feed?.entries?.length) };
}
export type SwitchState = { blocked?: string; started: boolean; running: number };
export function switchPlan(
	profile: Profile | null,
	state: SwitchState,
	t = english,
): { kind: "blocked" | "confirm" | "direct"; message: string } {
	if (state.blocked) return { kind: "blocked", message: state.blocked };
	if (state.started && profile?.policy === "fresh-only") return { kind: "blocked", message: t("pickerFreshBlocked") };
	const warnings = [];
	if (state.started && profile?.policy === "prefer-fresh") warnings.push(t("pickerFreshWarning"));
	if (state.running) warnings.push(t("pickerRunning", state.running));
	return warnings.length ? { kind: "confirm", message: warnings.join(" ") } : { kind: "direct", message: "" };
}
export function modelChanged(p: Profile, model: ModelChoice | null) {
	return Boolean(
		(p.model && (p.model.provider !== model?.provider || p.model.model !== model?.model)) ||
			(p.thinking && p.thinking !== model?.thinking),
	);
}
export function sameProfile(a: Profile, b: Profile) {
	return (
		a.id === b.id &&
		a.name === b.name &&
		a.description === b.description &&
		a.rolePrompt === b.rolePrompt &&
		a.thinking === b.thinking &&
		a.model?.provider === b.model?.provider &&
		a.model?.model === b.model?.model &&
		a.policy === b.policy &&
		a.context === b.context &&
		a.main === b.main &&
		a.subagent === b.subagent &&
		a.enabled === b.enabled &&
		JSON.stringify(a.tools) === JSON.stringify(b.tools)
	);
}
