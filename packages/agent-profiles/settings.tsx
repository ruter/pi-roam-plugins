import { Stack } from "@earendil-works/elanor-react";
import {
	type Context,
	type FacetSelf,
	type InputOf,
	type ThingId,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AddIcon,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowList,
	RowNote,
	RowSheet,
	SmartToyIcon,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import { ProfilesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { defaultMain, defaultProfiles, type Profile } from "./profile.ts";
import { ProfileEditor } from "./settings-editor.tsx";

const READ = ["profiles", "defaultId"] as const;
type List = { profiles: Profile[]; defaultId: string };
const INITIAL: List = { profiles: defaultProfiles, defaultId: "" };
function listOf(profiles: Profile[], id: string): List {
	return { profiles, defaultId: defaultMain(profiles, id)?.id ?? "" };
}
type Make = MakeProps<InputOf<typeof ProfilesKind>>;
type Settings = ThingSettingsProps<typeof ProfilesKind, typeof READ>;

export function registerSettings(self: FacetSelf): void {
	self.contribute(Translations, messages.translations);
	thingPage(self, ProfilesKind, {
		title: messages.message("profilesTitle"),
		hiddenLine: messages.message("profilesHidden"),
		icon: SmartToyIcon,
		configuration: true,
		views: [],
		make: { component: ProfilesMake },
		settings: { component: ProfilesSettings, read: READ },
	});
}

/** The nearest list replaces its parent, so Override here starts with a copy, not the seed. */
function ProfilesMake({ overrides, ...props }: Make) {
	return overrides === undefined ? (
		<DraftList {...props} start={INITIAL} />
	) : (
		<Override {...props} thing={overrides} />
	);
}

function Override({ thing, ...props }: Make & { thing: ThingId }) {
	const { t } = useMessages(messages);
	const { start, source } = useOverriddenStart(
		ProfilesKind,
		props.workspace,
		thing,
		READ,
		(data) => ({ profiles: data.profiles, defaultId: data.defaultId }),
		INITIAL,
	);
	if (start === undefined) return null;
	return (
		<>
			{source === "unavailable" ? <RowNote>{t("settingsUnavailable")}</RowNote> : null}
			<DraftList {...props} start={start} />
		</>
	);
}

function DraftList({ start, prefill, blocked, onState, workspace }: Make & { start: List }) {
	const { t } = useMessages(messages);
	const [list, setList] = useState(() =>
		listOf(prefill?.profiles ?? start.profiles, prefill?.defaultId ?? start.defaultId),
	);
	useMakeState(onState, () => ({ kind: "ready", input: list }), [list]);
	return (
		<div inert={blocked}>
			<RowNote>{t("settingsOverride")}</RowNote>
			<ProfileList {...list} workspace={workspace} save={async (next) => setList(next)} />
		</div>
	);
}

function ProfilesSettings({ held, workspace, thing, readOnly }: Settings) {
	const edit = readOnly ? undefined : held.can.edit;
	const { profiles, defaultId } = held.data;

	// Losing Edit also discards the open draft, even if the original thing remains readable.
	return (
		<ProfileList
			key={`${thing}:${!!edit}`}
			workspace={workspace}
			profiles={profiles}
			defaultId={defaultMain(profiles, defaultId)?.id ?? ""}
			owner={held}
			save={
				edit === undefined
					? undefined
					: (next, ctx) => edit.setProfiles({ ...next, expected: profiles, expectedDefaultId: defaultId }, ctx)
			}
		/>
	);
}

export type SaveList = (profiles: Profile[], ctx: Context) => Promise<unknown>;

type SaveConfig = (next: List, ctx: Context) => Promise<unknown>;

function ProfileList({
	profiles,
	defaultId,
	workspace,
	save,
	owner,
}: List & { workspace: WorkspaceId; save?: SaveConfig; owner?: Settings["held"] }) {
	const { t } = useMessages(messages);
	const action = useAction(owner);
	const options = [
		{ value: "", label: t("settingsNoProfile") },
		...profiles.filter((p) => p.enabled && p.main).map((p) => ({ value: p.id, label: p.name })),
	];
	// Remount when choices change: the native dropdown can reset to its initial ID when a choice disappears.
	const optionKey = options.map((o) => o.value).join(",");
	// undefined: closed, null: creating, Profile: the version at open (for conflict detection).
	const [selected, select] = useState<Profile | null>();
	const list = useRef<HTMLDivElement>(null);
	const opener = useRef<HTMLElement | null>(null);
	function open(profile: Profile | null) {
		opener.current = list.current?.querySelector<HTMLElement>(":focus") ?? null;
		select(profile);
	}
	useLayoutEffect(() => {
		if (selected !== undefined || !opener.current) return;
		const target = opener.current;
		opener.current = null;
		// A successful deletion took the original row away.
		if (target.isConnected) target.focus();
		else list.current?.querySelector<HTMLElement>("[data-profiles-add]")?.focus();
	}, [selected]);
	return (
		<div ref={list}>
			<Stack align="stretch" gap="xSmall">
				<RowList>
					<PickRow
						key={optionKey}
						label={t("settingsDefault")}
						description={t("settingsDefaultNote")}
						data={{ "data-profiles-default": defaultId }}
						presentation="dropdown"
						options={options}
						value={defaultId}
						pending={action.pending}
						onPick={save ? (id) => void action.run((ctx) => save(listOf(profiles, id), ctx)) : undefined}
					/>
				</RowList>
				<ErrorLine text={action.error} />
				<RowNote>
					{profiles.length === 0
						? t("settingsEmpty")
						: t("settingsSummary", profiles.filter((p) => p.enabled).length, profiles.length)}
				</RowNote>
				<RowList>
					{profiles.map((profile) => (
						<ValueRow
							key={profile.id}
							data={{ "data-profiles-id": profile.id }}
							label={profile.name}
							description={profile.description || profile.id}
							value={
								!profile.enabled
									? t("settingsDisabled")
									: profile.main
										? profile.subagent
											? t("settingsMainAndSub")
											: t("settingsMain")
										: t("settingsSub")
							}
							onChoose={() => open(profile)}
						/>
					))}
					{save && (
						<ActionRow
							Icon={AddIcon}
							data={{ "data-profiles-add": "" }}
							label={profiles.length >= 100 ? t("settingsFull") : t("settingsAddProfile")}
							disabled={profiles.length >= 100}
							onChoose={() => open(null)}
						/>
					)}
				</RowList>
			</Stack>
			{selected !== undefined && (
				<RowSheet
					Icon={SmartToyIcon}
					title={selected?.name ?? t("settingsAddProfile")}
					line={
						save === undefined
							? t("settingsReadOnly")
							: selected === null
								? t("settingsNew")
								: t("settingsEditId", selected.id)
					}
					onClose={() => select(undefined)}
				>
					{({ close }) => (
						<ProfileEditor
							profiles={profiles}
							initial={selected}
							workspace={workspace}
							isDefault={selected?.id === defaultId}
							save={save ? (next, ctx) => save(listOf(next, defaultId), ctx) : undefined}
							close={close}
						/>
					)}
				</RowSheet>
			)}
		</div>
	);
}
