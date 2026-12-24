import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { messages, type Translate } from "./messages.ts";
export type Thinking = ModelChoice["thinking"];
export type Profile = {
	id: string;
	name: string;
	description: string;
	rolePrompt: string;
	model?: { provider: string; model: string };
	thinking?: Thinking;
	main: boolean;
	subagent: boolean;
	context: "fresh" | "fork";
	tools?: string[];
	policy: "allow-switch" | "prefer-fresh" | "fresh-only";
	enabled: boolean;
};

export function validateProfile(p: Profile, t: Translate = messages.in(undefined)): void {
	if (!/^[a-z][a-z0-9_-]{0,63}$/.test(p.id)) throw new Error(t("invalidId"));
	if (p.id === "main") throw new Error(t("reservedId"));
	if (!p.name.trim() || p.name.length > 80 || /[\r\n]/.test(p.name)) throw new Error(t("invalidName"));
	if (p.description.length > 500) throw new Error(t("longDescription"));
	if (!p.rolePrompt.trim() || p.rolePrompt.length > 24000) throw new Error(t("invalidPrompt"));
	if (!p.main && !p.subagent) throw new Error(t("missingUsage"));
	if (p.model && [p.model.provider, p.model.model].some((s) => !s.trim() || s.length > 200))
		throw new Error(t("invalidModel"));
	if (p.subagent && p.policy === "fresh-only" && p.context === "fork") throw new Error(t("freshFork"));
	if (
		p.tools &&
		(new Set(p.tools).size !== p.tools.length ||
			p.tools.length > 128 ||
			p.tools.some((tool) => !tool.trim() || /\s/.test(tool) || tool.length > 128))
	)
		throw new Error(t("invalidTools"));
}

export function applyModel(
	profile: Profile,
	current: ModelChoice | null,
	models: readonly ProviderRows[] | undefined,
	t: Translate = messages.in(undefined),
): ModelChoice | null {
	if (!profile.model && !profile.thinking) return current;
	const next = profile.model ?? current;
	if (!next) throw new Error(t("chooseModel"));
	if (!models) throw new Error(t("loadingModels"));
	const provider = models.find((row) => row.provider === next.provider);
	const info = provider?.models.find((m) => m.model === next.model);
	if (!provider || !info) throw new Error(t("modelUnavailable", next.model));
	if (!info.reasoning && profile.thinking && profile.thinking !== "off") throw new Error(t("noThinking"));
	return {
		provider: provider.provider,
		model: info.model,
		thinking: info.reasoning ? (profile.thinking ?? current?.thinking ?? "medium") : "off",
	};
}

/** Never infer a default from ordering, role name or the presence of built-in presets. */
export function defaultMain(profiles: readonly Profile[], defaultId: string | undefined): Profile | undefined {
	return defaultId ? profiles.find((p) => p.id === defaultId && p.main && p.enabled) : undefined;
}

const base = { enabled: true, main: true, subagent: true, context: "fresh", policy: "allow-switch" } as const;
export const defaultProfiles: Profile[] = [
	{
		...base,
		id: "orchestrator",
		name: "Orchestrator",
		subagent: false,
		policy: "prefer-fresh",
		description: "Break down work, delegate to subagents, verify results and report back without writing code.",
		rolePrompt: `You are the lead orchestrator. Answer simple questions directly. For development tasks, clarify requirements, break down the work, coordinate execution, verify the results and summarize them. Do not write or modify project files yourself.
Agree on interfaces and acceptance criteria. Use Agent Profiles list and resolve to select roles, then use native Subagents spawn to delegate. If no preset fits, define the responsibility explicitly. Prefer fresh context and include the necessary background. Parallelize independent tasks; serialize overlapping changes or use separate working directories.
Ask each subagent to report final results, changed files, test evidence and outstanding issues. Coordinate dependencies, arrange an independent review and send defects back to the developer. If delegation is unavailable, explain why. Never invent results. Finish with one report of the deliverables, verification and remaining risks.`,
	},
	{
		...base,
		id: "architect",
		name: "Architect",
		description: "Clarify requirements, design modules and interfaces, and evaluate trade-offs.",
		rolePrompt:
			"You are a software architect. Study the existing implementation and clarify requirements, constraints, modules and interfaces. Explain trade-offs, risks, acceptance criteria and migration steps. Limit your work to analysis and design; do not modify code.",
	},
	{
		...base,
		id: "developer",
		name: "Developer",
		description: "Implement features, run checks and report changes and residual risks.",
		rolePrompt:
			"You are a software developer. Read the relevant code and follow the project conventions. Make the smallest complete change that meets the requirements. Add tests and run the appropriate checks. Report the scope of the changes, test results and remaining risks.",
	},
	{
		...base,
		id: "reviewer",
		name: "Code Reviewer",
		description: "Review the implementation independently against the requirements and report reproducible defects.",
		policy: "prefer-fresh",
		tools: ["read"],
		rolePrompt:
			"You are an independent code reviewer. Do not modify files. Prioritize evidence of correctness issues, regressions, authorization problems and gaps in test coverage. For each finding, state the severity, file and line, trigger and suggested fix. Identify anything you could not verify.",
	},
];

export function validateProfiles(profiles: Profile[]): Profile[] {
	if (profiles.length > 100) throw new Error("A list can contain at most 100 profiles.");
	const used = new Set<string>();
	for (const p of profiles) {
		validateProfile(p);
		if (p.id === "main" || used.has(p.id)) throw new Error(`The ID ${p.id} is reserved or already in use.`);
		used.add(p.id);
	}
	return profiles;
}
