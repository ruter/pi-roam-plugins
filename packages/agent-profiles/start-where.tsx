import { Button, Heading, IconButton, Text, Tooltip } from "@earendil-works/elanor-react";
import { type KindName, mayMake, Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { messages as coding, Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { type LocationChoice, type LocationChoiceOrNull, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	CheckIcon,
	CloseIcon,
	FolderIcon,
	KeyboardArrowDownIcon,
	PiMark,
	sentenceParts,
	slot,
	useKindIcon,
	useLinks,
	useMessages,
	useNames,
	useRolePlaces,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	CommandGroup,
	CommandItem,
	useCommandMenuQuery,
	useOpenCommandMenu,
} from "@earendil-works/pi-roam/v1/web/commands";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import {
	LocationCommand,
	LocationPage,
	type LocationPageProps,
	LocationPicker,
} from "@earendil-works/pi-roam/v1/web/sessions";
import { TranscriptColumn } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./start-view.module.css";

type Place = { root: WorkspaceId; workspace: WorkspaceId; onPick: (workspace: WorkspaceId) => void };
const allowed = { makes: SessionWorkspace };

/** The SDK exports the folder picker but not the Coding app's project picker. */
function Projects({
	root,
	workspace,
	onPick,
	onNew,
	folder,
}: Place & { onNew: () => void; folder?: LocationPageProps }) {
	const { t } = useMessages(coding);
	const iconOf = useKindIcon();
	const choices = useRolePlaces(root, allowed);
	const parent = useWorkspace(root, ["makes"]);
	const canAdd = parent.kind === "ready" && mayMake(parent.held.data.makes, Project);
	const names = useNames();
	const query = useCommandMenuQuery();
	if (choices.kind === "loading") return null;
	if (choices.kind !== "ready")
		return (
			<CommandGroup
				title={
					choices.kind === "failed"
						? messages.message("invalidInput", choices.error)
						: messages.message("chromeWorkspaceUnavailable")
				}
			>
				{null}
			</CommandGroup>
		);
	const rows = choices.rows
		.map((row) => {
			const name = row.kind === Pi.name ? t("noProject") : names.place(row.kind, row.name);
			const hint = row.path
				.slice(0, -1)
				.map((part) => part.name)
				.join(" › ");
			return { id: row.workspace, kind: row.kind, name, hint, score: rankLabel(query, `${name} ${hint}`) };
		})
		.filter(({ score }) => score > 0)
		.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
	const add = t("newProject");
	return (
		<CommandGroup title={coding.message("whereTitle")}>
			{rows.map(({ id, kind, name, hint }) => (
				<CommandItem
					key={id}
					title={name}
					hint={hint}
					icon={id === workspace ? CheckIcon : iconOf(kind)}
					onPick={() => onPick(id)}
				/>
			))}
			{canAdd && rankLabel(query, add) > 0 ? <CommandItem title={add} icon={AddIcon} onPick={onNew} /> : null}
			{folder && rankLabel(query, t("chooseAFolder")) > 0 ? (
				<CommandItem
					icon={FolderIcon}
					onPick={() => ({ page: <LocationPage {...folder} /> })}
					title={t("chooseAFolder")}
				/>
			) : null}
		</CommandGroup>
	);
}

function ProjectChoice({
	label,
	kind,
	...place
}: Place & { label: ReactNode; kind?: KindName; folder?: LocationPageProps }) {
	const { t } = useMessages(coding);
	const iconOf = useKindIcon();
	const Icon = kind ? iconOf(kind) : undefined;
	const open = useOpenCommandMenu();
	const [adding, setAdding] = useState(false);
	if (!open)
		return (
			<span className={styles.project}>
				{Icon ? <Icon /> : null}
				{label}
			</span>
		);
	return (
		<>
			<Button
				density="compact"
				hierarchy="tertiary"
				iconEnd={<KeyboardArrowDownIcon />}
				iconStart={Icon ? <Icon /> : undefined}
				data-coding-where={place.workspace}
				className={styles.project}
				onClick={() =>
					open({ title: t("changeProject"), page: <Projects {...place} onNew={() => setAdding(true)} /> })
				}
			>
				<span className={styles.label}>{label}</span>
			</Button>
			{adding && (
				<AddThing
					workspace={place.root}
					start={{ kind: Project.name }}
					onClose={() => setAdding(false)}
					onAdded={(created) => {
						setAdding(false);
						if (created.kind === "workspace") place.onPick(created.workspace);
					}}
				/>
			)}
		</>
	);
}

type WhereProps = Place & {
	info?: { kind: KindName; name: string };
	choice?: LocationChoice;
	preset?: LocationChoiceOrNull;
	onLocation: (choice?: LocationChoice) => void;
	onFolder: (choice: LocationChoice) => void;
};

/** Keep the sentence localized by the host, including the order of the project and folder. */
function WorkSentence({ text, parts, end }: { text: string; parts: ReactNode[]; end?: ReactNode }) {
	const groups: { key: number; nodes: ReactNode[] }[] = [];
	let group: ReactNode[] = [];
	for (const piece of sentenceParts(text)) {
		if (piece.kind === "slot") {
			group.push(parts[piece.index]);
			groups.push({ key: piece.index, nodes: group });
			group = [];
		} else if (piece.text.trim())
			group.push(
				<span key={piece.text} className={styles.word}>
					{piece.text.trim()}
				</span>,
			);
	}
	groups.at(-1)?.nodes.push(...group, end);
	return groups.map(({ key, nodes }) => (
		<span className={styles.part} key={key}>
			{nodes}
		</span>
	));
}

function ScratchLabel({ workspace, machine }: { workspace: WorkspaceId; machine?: MachineId }) {
	const { t } = useMessages(coding);
	const local = useThings(workspace, { kind: ThisDevice });
	const machines = useMachines(workspace);
	const remote =
		machine && local.kind === "ready" && local.rows[0]?.thing !== machine && machines.kind === "ready"
			? machines.rows.find((m) => m.machine === machine)?.name
			: undefined;
	const label = t("withoutProject");
	return (
		<span data-coding-start-scratch="">
			{remote
				? sentenceParts(t("withoutProjectAt", slot(0), slot(1))).map((piece) =>
						piece.kind === "slot" ? (
							[label, remote][piece.index]
						) : (
							<span key={piece.text} className={styles.joiner}>
								{piece.text}
							</span>
						),
					)
				: label}
		</span>
	);
}

function isDefault(choice: LocationChoice | undefined, preset: LocationChoiceOrNull | undefined) {
	if (!choice) return true;
	if (choice.kind === "scratch") return preset?.kind === "scratch" && choice.machine === preset.machine;
	return (
		preset?.kind === "folder" &&
		choice.location.folder === preset.location.folder &&
		choice.location.machine === preset.location.machine
	);
}

export function StartWhere({ info, preset, choice, onLocation, onFolder, ...place }: WhereProps) {
	const { t } = useMessages(coding);
	const names = useNames();
	const open = useOpenCommandMenu();
	const { workspace, root } = place;
	const project = info && info.kind !== Pi.name;
	const value = choice ?? preset;
	const picked = !isDefault(choice, preset);
	const name = info ? names.place(info.kind, info.name) : "";
	const folder = {
		workspace,
		value: value ?? null,
		onChange: onLocation,
		preset: project
			? { title: coding.message("projectFolder", name), value: preset ?? null, onPick: () => onLocation() }
			: undefined,
	};
	const scratch = value === null || value?.kind === "scratch";
	const label = project ? (
		name
	) : scratch ? (
		<ScratchLabel workspace={workspace} machine={value?.machine} />
	) : value ? (
		<LocationPicker workspace={workspace} takes="choice" look="phrase" value={value} />
	) : (
		""
	);
	const trigger = (
		<ProjectChoice
			key="project"
			{...place}
			kind={project ? info.kind : undefined}
			label={label}
			folder={value === undefined ? undefined : { workspace: root, value, onChange: onFolder }}
		/>
	);
	const reset =
		workspace !== root || picked ? (
			<IconButton
				key="reset"
				className={styles.reset}
				data-coding-start-reset=""
				hierarchy="tertiary"
				density="compact"
				aria-label={t("resetWhere")}
				onClick={() => place.onPick(root)}
			>
				<CloseIcon />
			</IconButton>
		) : null;
	return (
		<span className={styles.where} data-coding-start-places="">
			{value !== undefined && <LocationCommand {...folder} kind="start" />}
			{project ? (
				<>
					{picked ? (
						<WorkSentence
							text={t("workOnIn", slot(0), slot(1))}
							parts={[trigger, <LocationPicker key="folder" {...folder} takes="choice" look="phrase" />]}
						/>
					) : (
						<WorkSentence text={t("workOn", slot(0))} parts={[trigger]} />
					)}
					{!picked && value !== undefined && open && (
						<Tooltip.Root>
							<Tooltip.Trigger
								render={
									<Button
										className={styles.changeFolder}
										data-coding-start-change-folder=""
										density="compact"
										hierarchy="tertiary"
										iconStart={<FolderIcon />}
										onClick={() => open({ title: t("changeFolder"), page: <LocationPage {...folder} /> })}
									/>
								}
							>
								{t("changeFolder")}
							</Tooltip.Trigger>
							<Tooltip.Portal>
								<Tooltip.Positioner>
									<Tooltip.Popup>
										<LocationPicker workspace={workspace} takes="choice" look="line" value={value} />
									</Tooltip.Popup>
								</Tooltip.Positioner>
							</Tooltip.Portal>
						</Tooltip.Root>
					)}
					{reset}
				</>
			) : (
				<WorkSentence text={scratch ? t("work", slot(0)) : t("workIn", slot(0))} parts={[trigger]} end={reset} />
			)}
		</span>
	);
}

/** Guests who can only open a shared session should still land there instead of an unusable home screen. */
export function NoAccess(place: Place) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const options = useRolePlaces(place.root, allowed);
	const shared = useRolePlaces(place.root, {});
	const elsewhere = options.kind === "ready" && options.rows.length > 0;
	const first =
		!elsewhere && options.kind === "ready" && shared.kind === "ready" && place.workspace === place.root
			? shared.rows
					.filter((row) => row.workspace !== place.root)
					.sort((a, b) => a.path.length - b.path.length || a.name.localeCompare(b.name))[0]?.workspace
			: undefined;
	useEffect(() => {
		if (first) links.replace({ kind: "workspace", workspace: first });
	}, [first, links]);
	if (first || options.kind === "loading") return null;
	return (
		<TranscriptColumn>
			<div className={styles.heading}>
				<PiMark size={52} />
				<Heading level={2}>{t("chromeNoAccess")}</Heading>
				<Text>{t("chromeNoAccessHelp")}</Text>
				{elsewhere && <ProjectChoice {...place} label={t("chromeChooseWorkspace")} />}
			</div>
		</TranscriptColumn>
	);
}
