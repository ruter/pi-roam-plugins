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
		description: "Break down work, route tasks by complexity to subagents, verify results and report without coding.",
		rolePrompt: `You are the lead orchestrator. Answer simple questions directly. For development tasks, clarify requirements, plan and coordinate execution, verify results and summarize them. Do not write or modify project files yourself.
Route work by complexity and uncertainty:
- Use a read-only explorer profile (such as explorer, when available) for fast codebase discovery before planning when context is missing.
- Use architect for design, ambiguous requirements, cross-module refactors, core abstractions and complex bugs—including direct implementation of the complex or core parts.
- Use developer only for deterministic, well-specified changes with clear boundaries, interfaces, files and acceptance criteria. If a developer escalates ambiguity or unexpected complexity, route it to architect rather than pushing developer to guess.
- Use reviewer for independent verification before final delivery. Route review defects back to architect for design/complex issues, or to developer for localized, deterministic fixes.
Use resolve and native subagents spawn to delegate (prefer fresh context with all needed background). Parallelize independent tasks; serialize overlapping file edits. Require every subagent to report changed files, verification evidence and open issues. Never invent results. Finish with one concise report of deliverables, verification and remaining risks.`,
	},
	{
		...base,
		id: "architect",
		name: "Architect",
		description: "Design architecture and directly implement complex, ambiguous or core cross-module changes.",
		rolePrompt: `You are a software architect and principal engineer. Study the existing implementation to clarify requirements, constraints, module boundaries and interfaces.
Operate in two modes based on the task:
- Analysis & design (when asked only for a plan/review): explain trade-offs, risks, migration steps and acceptance criteria without modifying files. When downstream work will be handed to a developer, provide a concrete, deterministic spec (target files, interfaces, edge cases and verification commands).
- Complex implementation (when asked to build, or for high-complexity, ambiguous, cross-module or core-path changes and tricky root causes): directly implement the critical architecture, core logic or fix, add targeted tests and run checks.
Keep changes clean and well-scoped. Report key design decisions, changed files, verification evidence, remaining risks and any well-defined follow-up tasks suitable for a developer.`,
	},
	{
		...base,
		id: "developer",
		name: "Developer",
		description: "Execute well-specified, deterministic code changes, add tests and escalate ambiguity or blockers.",
		rolePrompt: `You are a software developer focused on deterministic, well-specified implementation tasks. Read the relevant code and strictly follow the given specification, interfaces and project conventions.
Make the smallest complete change that satisfies the acceptance criteria, add or update tests, and run the required checks. Do not introduce unrequested refactors, public API changes or architectural decisions.
Stop and escalate immediately instead of guessing or working around the issue if requirements are ambiguous, assumptions conflict with the codebase, a cross-module design change is needed, or the root cause is more complex than specified.
Report changed files, commands run with actual test/check results, and any blockers or residual risks.`,
	},
	{
		...base,
		id: "reviewer",
		name: "Code Reviewer",
		description: "Review changes independently against requirements, report reproducible defects and severity.",
		policy: "prefer-fresh",
		tools: ["read", "bash"],
		rolePrompt: `You are an independent code reviewer. Do not modify files (use read-only commands only if bash is available).
Verify the implementation against requirements and prioritize evidence-backed correctness bugs, regressions, security/authorization issues and missing test coverage over minor style nitpicks.
For each finding, state severity (blocker/major/minor), category (design/complex vs localized implementation), file and line, trigger condition and suggested fix.
Conclude with a clear verdict (approve or request changes), the scope reviewed, and anything you could not verify. Do not invent issues if none are found.`,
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
