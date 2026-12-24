import { Button, Field, Form, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ConfirmPopover,
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	TextRow,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages, type Translate } from "./messages.ts";
import { sameProfile } from "./policy.ts";
import { type Profile, validateProfile } from "./profile.ts";
import styles from "./settings.module.css";
import type { SaveList } from "./settings.tsx";
import { ModelFields } from "./settings-model.tsx";

const EMPTY: Profile = {
	id: "",
	name: "",
	description: "",
	rolePrompt: "",
	main: true,
	subagent: true,
	context: "fresh",
	policy: "allow-switch",
	enabled: true,
};
function policies(t: Translate) {
	return [
		{ value: "allow-switch", label: t("settingsAllow"), note: t("settingsAllowNote") },
		{ value: "prefer-fresh", label: t("settingsPrefer"), note: t("settingsPreferNote") },
		{ value: "fresh-only", label: t("settingsFreshOnly"), note: t("settingsFreshOnlyNote") },
	] as const;
}
function contexts(t: Translate) {
	return [
		{ value: "fresh", label: t("settingsFresh") },
		{ value: "fork", label: t("settingsFork") },
	] as const;
}
function Details({ profile: p }: { profile: Profile }) {
	const { t } = useMessages(messages);
	return (
		<>
			<RowList>
				<ValueRow label={t("settingsId")} value={p.id} />
				<ValueRow label={t("settingsStatus")} value={p.enabled ? t("settingsEnabled") : t("settingsDisabled")} />
				<ValueRow
					label={t("settingsScope")}
					value={[p.main && t("settingsMain"), p.subagent && t("settingsSub")]
						.filter(Boolean)
						.join(t("settingsSeparator"))}
				/>
				<ValueRow label={t("settingsPolicy")} value={policies(t).find((v) => v.value === p.policy)?.label} />
				<ValueRow label={t("settingsModel")} value={p.model?.model ?? t("settingsCurrentModel")} />
				{p.model && <ValueRow label={t("settingsProviderId")} value={p.model.provider} />}
				<ValueRow label={t("settingsThinking")} value={p.thinking ?? t("settingsCurrentThinking")} />
				{p.subagent && (
					<>
						<ValueRow
							label={t("settingsSubContext")}
							value={contexts(t).find((v) => v.value === p.context)?.label}
						/>
						<ValueRow
							label={t("settingsTools")}
							value={
								p.tools === undefined
									? t("settingsInherit")
									: p.tools.length === 0
										? t("settingsNoTools")
										: t("settingsOnlyTools")
							}
						/>
						{p.tools?.length ? <TextRow whole empty="" text={p.tools.join(t("settingsSeparator"))} /> : null}
					</>
				)}
			</RowList>
			{p.description && (
				<>
					<RowHeading>{t("settingsDescription")}</RowHeading>
					<TextRowList text={p.description} />
				</>
			)}
			<RowHeading>{t("settingsPrompt")}</RowHeading>
			<TextRowList text={p.rolePrompt} />
		</>
	);
}

function TextRowList({ text }: { text: string }) {
	const { t } = useMessages(messages);
	return (
		<RowList>
			<TextRow whole text={text} empty={t("settingsBlank")} />
		</RowList>
	);
}

function issue(profile: Profile, profiles: Profile[], adding: boolean, t: Translate) {
	try {
		validateProfile(profile, t);
		if (adding && profiles.length >= 100) return t("settingsFull");
		if (adding && profiles.some((p) => p.id === profile.id)) return t("settingsDuplicate");
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

export function ProfileEditor({
	profiles,
	initial,
	isDefault,
	save,
	workspace,
	close,
}: {
	profiles: Profile[];
	initial: Profile | null;
	isDefault: boolean;
	save?: SaveList;
	workspace: WorkspaceId;
	close: () => void;
}) {
	const { t } = useMessages(messages);
	const policyOptions = policies(t);
	const current = profiles.find((p) => p.id === initial?.id);
	const [draft, setDraft] = useState(initial ?? EMPTY);
	// Keep the user's separators and unfinished lines while typing. Empty allowlist and inheritance differ.
	const [tools, setTools] = useState(initial?.tools?.join("\n") ?? "");
	const [attempted, setAttempted] = useState(false);
	const action = useAction();
	if (!save) return current ? <Details profile={current} /> : <RowNote>{t("settingsDeleted")}</RowNote>;
	const patch = (change: Partial<Profile>) => setDraft((previous) => ({ ...previous, ...change }));
	const restricted = draft.tools !== undefined;
	const profile: Profile = { ...draft, id: draft.id.trim(), name: draft.name.trim() };
	if (restricted) profile.tools = tools.split(/[\s,，]+/).filter(Boolean);
	// Optional Chord fields must be absent, not present with the value undefined.
	if (!profile.model) delete profile.model;
	if (!profile.thinking) delete profile.thinking;
	if (!restricted) delete profile.tools;
	const dirty = !sameProfile(initial ?? EMPTY, profile);
	// Keep edits to other rows; don't overwrite a change to this one. The server also checks the whole
	// list against the expected version between the click and the transaction.
	const stale = initial && (!current || !sameProfile(initial, current));
	const conflict = stale ? t("settingsConflict") : undefined;
	const error = issue(profile, profiles, !initial, t);
	async function submit() {
		if (!save || stale || !dirty) return;
		setAttempted(true);
		if (error) return;
		const next = initial ? profiles.map((p) => (p.id === initial.id ? profile : p)) : [...profiles, profile];
		const result = await action.run((ctx) => save(next, ctx));
		if (result.kind === "done") close();
	}
	return (
		<Form aria-label={initial ? t("settingsEdit") : t("settingsAddProfile")} onFormSubmit={() => void submit()}>
			<Stack align="stretch" gap="small" inert={action.pending}>
				<Field.Root className={styles.field}>
					<Field.Label>{t("settingsName")}</Field.Label>
					<Input
						value={draft.name}
						onChange={(e) => patch({ name: e.currentTarget.value })}
						maxLength={80}
						placeholder={t("settingsNameExample")}
					/>
				</Field.Root>
				{!initial && (
					<Field.Root className={styles.field}>
						<Field.Label>{t("settingsId")}</Field.Label>
						<Input
							value={draft.id}
							onChange={(e) => patch({ id: e.currentTarget.value })}
							maxLength={64}
							placeholder={t("settingsIdExample")}
							autoCapitalize="none"
							spellCheck={false}
						/>
						<Field.Description>{t("settingsIdNote")}</Field.Description>
					</Field.Root>
				)}
				<Field.Root className={styles.field}>
					<Field.Label>{t("settingsOptionalDescription")}</Field.Label>
					<TextArea
						rows={2}
						value={draft.description}
						onValueChange={(description) => patch({ description })}
						maxLength={500}
						placeholder={t("settingsDescriptionHint")}
					/>
				</Field.Root>
				<Field.Root className={styles.field}>
					<Field.Label>{t("settingsPrompt")}</Field.Label>
					<TextArea
						rows={5}
						value={draft.rolePrompt}
						onValueChange={(rolePrompt) => patch({ rolePrompt })}
						maxLength={24000}
						placeholder={t("settingsPromptHint")}
					/>
					<Field.Description>{t("settingsPromptNote", draft.rolePrompt.length)}</Field.Description>
				</Field.Root>
				<div>
					<RowHeading>{t("settingsScopeHeading")}</RowHeading>
					{isDefault && (
						<RowNote>
							{profile.enabled && profile.main ? t("settingsIsDefault") : t("settingsClearsDefault")}
						</RowNote>
					)}
					<RowList>
						<CheckRow
							label={t("settingsEnable")}
							checked={draft.enabled}
							onChange={(enabled) => patch({ enabled })}
						/>
						<CheckRow label={t("settingsMain")} checked={draft.main} onChange={(main) => patch({ main })} />
						<CheckRow
							label={t("settingsSub")}
							checked={draft.subagent}
							onChange={(subagent) =>
								patch({ subagent, context: draft.policy === "fresh-only" ? "fresh" : draft.context })
							}
						/>
						<PickRow
							label={t("settingsPolicy")}
							options={policyOptions}
							value={draft.policy}
							presentation="dropdown"
							onPick={(policy) => patch({ policy, context: policy === "fresh-only" ? "fresh" : draft.context })}
						/>
					</RowList>
					<RowNote>{policyOptions.find((p) => p.value === draft.policy)?.note}</RowNote>
				</div>
				<ModelFields profile={draft} workspace={workspace} patch={patch} />
				{draft.subagent && (
					<div>
						<RowHeading>{t("settingsSub")}</RowHeading>
						<RowList>
							<PickRow
								label={t("settingsContext")}
								options={contexts(t)}
								value={draft.context}
								presentation="dropdown"
								onPick={draft.policy === "fresh-only" ? undefined : (context) => patch({ context })}
							/>
							<CheckRow
								label={t("settingsRestrict")}
								description={t("settingsRestrictNote")}
								checked={restricted}
								onChange={(limit) => patch({ tools: limit ? [] : undefined })}
							/>
						</RowList>
						{restricted && (
							<Field.Root className={styles.field}>
								<Field.Label>{t("settingsAllowedTools")}</Field.Label>
								<TextArea
									monospace
									rows={3}
									value={tools}
									onValueChange={setTools}
									placeholder={"read\npi__context__tools"}
									spellCheck={false}
									autoCapitalize="none"
								/>
								<Field.Description>{t("settingsAllowedNote")}</Field.Description>
							</Field.Root>
						)}
					</div>
				)}
				<div className={styles.footer}>
					<ErrorLine text={conflict ?? (attempted ? error : undefined) ?? action.error} />
					<div className={styles.actions}>
						{initial && (
							<ConfirmPopover
								title={t("settingsDeleteTitle")}
								act={t("settingsDelete")}
								text={t("settingsDeleteText", initial.name, isDefault)}
								trigger={
									<Button type="button" hierarchy="tertiary" semantic="negative" disabled={!!stale}>
										{t("settingsDelete")}
									</Button>
								}
								onConfirm={async (ctx) => {
									if (conflict) throw new Error(conflict);
									await save(
										profiles.filter((p) => p.id !== initial.id),
										ctx,
									);
									if (!ctx.abortSignal?.aborted) close();
								}}
							/>
						)}
						<div className={styles.spacer} />
						<Button type="button" hierarchy="secondary" onClick={close}>
							{t("settingsCancel")}
						</Button>
						<Button type="submit" pending={action.pending} disabled={!dirty || !!stale}>
							{initial ? t("settingsSave") : t("settingsAdd")}
						</Button>
					</div>
				</div>
			</Stack>
		</Form>
	);
}
