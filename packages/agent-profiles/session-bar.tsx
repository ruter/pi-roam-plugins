import { Button, Chip, Collapsible, IconButton } from "@earendil-works/elanor-react";
import { matchesWords, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	CallSplitIcon,
	ChevronRightIcon,
	ErrorLine,
	NotAvailable,
	Popover,
	SearchField,
	UnarchiveIcon,
	useAction,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type SessionAgent, TimeAgo, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type OpenConversation, useOpenConversation, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./session-bar.module.css";
import { SessionPicker } from "./session-picker.tsx";

type SessionProps = { readonly session: SessionId };

// SubagentsBar has no BuiltIn prop. Keep Coding’s dock marker even when only the picker is shown:
// Coding uses it both to reveal the left slot and to reserve space at the end of the transcript.
export function SessionBar({ session }: SessionProps) {
	const line = useRef<HTMLDivElement>(null);
	return (
		<div className={styles.bar} data-subagents-bar="" key={session} ref={line}>
			<div className={styles.picker}>
				<SessionPicker session={session} />
			</div>
			<Subagents line={line} session={session} />
		</div>
	);
}

const groups = { failed: "chromeGroupFailed", running: "chromeGroupRunning", done: "chromeGroupDone" } as const;
type Group = keyof typeof groups;
const order: readonly Group[] = ["failed", "running", "done"];

function groupOf({ run, lastActivityAt }: SubagentRow): Group {
	if (run.kind === "failed") return "failed";
	// Newly spawned, awaiting the first worker report.
	if (run.kind === "busy" || (run.kind === "idle" && lastActivityAt === NO_TIME)) return "running";
	return "done";
}

const summaryRead = ["subagents"] as const;
type BarProps = SessionProps & { readonly line: RefObject<HTMLDivElement | null> };

function Subagents({ session, line }: BarProps) {
	const { t } = useMessages(messages);
	const hold = useSessionAgent(session, summaryRead);
	const open = useOpenConversation();
	if (open === undefined || hold.kind !== "ready") return null;
	const { rows } = hold.held.data.subagents;
	if (!rows.length) return null;
	let running = 0;
	let failed = 0;
	for (const row of rows) {
		const group = groupOf(row);
		if (group === "running") running++;
		if (group === "failed") failed++;
	}
	return (
		<Summary
			failed={failed}
			line={line}
			open={open}
			running={running}
			session={session}
			title={rows.length === 1 ? rows[0].name : t("chromeSubagents")}
			total={rows.length}
		/>
	);
}

// Avoid flashing idle between a report and an immediate follow-up, as in the native bar.
function useRunning(running: number) {
	const [previous, setPrevious] = useState(running);
	useEffect(() => {
		if (running > 0) {
			setPrevious(running);
			return;
		}
		if (previous === 0) return;
		const timer = setTimeout(() => setPrevious(0), 1500);
		return () => clearTimeout(timer);
	}, [running, previous]);
	return running || previous;
}

type SummaryProps = BarProps & {
	readonly open: OpenConversation;
	readonly title: string;
	readonly running: number;
	readonly failed: number;
	readonly total: number;
};

const Summary = memo(function Summary({ line, session, open, title, total, running, failed }: SummaryProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const focus = useRef<HTMLDivElement>(null);
	const openingTab = useRef(false);
	const { onOpenChange } = popup;
	const onOpen = useCallback<OpenConversation>(
		(conversation) => {
			openingTab.current = true;
			onOpenChange(false);
			open(conversation);
		},
		[onOpenChange, open],
	);
	const active = Math.min(useRunning(running), total - failed);
	const count = active ? t("chromeRunningCount", active) : total > 1 ? `${total}` : "";
	const failure = failed ? t("chromeFailedCount", failed) : "";
	const label = [title, count, failure].filter(Boolean).join(" · ");
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<Chip.Root
						className={styles.summary}
						data-subagents-summary=""
						data-subagents-summary-state={active ? "running" : "resting"}
						render={<button aria-label={label} title={label} type="button" />}
						variant="soft"
					/>
				}
			>
				<Chip.Icon>
					<WorkingMark working={active > 0} />
				</Chip.Icon>
				<Chip.Label className={styles.full}>
					<span className={styles.cut}>{title}</span>
					{count && <span data-subagents-count={active ? "running" : "all"}> · {count}</span>}
					{failure && (
						<span className={styles.failure} data-subagents-count="failed">
							{" "}
							· {failure}
						</span>
					)}
				</Chip.Label>
				<span aria-hidden className={styles.compact}>
					{active || total}
					{failed > 0 && <span className={styles.failure}> !{failed}</span>}
				</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner
					align="start"
					anchor={line}
					collisionAvoidance={{ side: "none" }}
					side="top"
					sideOffset={8}
				>
					<Popover.Popup
						className={styles.popup}
						data-subagents-list=""
						finalFocus={() => {
							const restore = !openingTab.current;
							openingTab.current = false;
							return restore;
						}}
						initialFocus={focus}
						ref={focus}
					>
						<Popover.Title>{t("chromeSubagents")}</Popover.Title>
						<AgentList onOpen={onOpen} session={session} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
});

const listRead = ["main", "conversations", "subagents"] as const;
type ListProps = SessionProps & { readonly onOpen: OpenConversation };

function AgentList(props: ListProps) {
	const hold = useSessionAgent(props.session, listRead);
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	return <ListContent {...props} held={hold.held} />;
}

type RowsProps = {
	readonly onOpen: OpenConversation;
	readonly modelName: (model: SubagentRow["model"]) => string | undefined;
	readonly archive: ((rows: readonly SubagentRow[], archived: boolean) => void) | undefined;
	readonly pending: boolean;
};

function ListContent({ session, held, onOpen }: ListProps & { readonly held: SessionAgent<typeof listRead> }) {
	const { t } = useMessages(messages);
	const { main, conversations, subagents } = held.data;
	const { run, pending, error } = useAction(held);
	const archiver = held.can.archive;
	const [query, setQuery] = useState("");
	const list = useRef<HTMLDivElement>(null);
	const archive = useMemo(
		() =>
			archiver &&
			((rows: readonly SubagentRow[], archived: boolean) => {
				// The pressed control disappears from the list on success. Keep keyboard focus in the popup.
				list.current?.focus({ preventScroll: true });
				void run(async (ctx) => {
					for (const { conversation } of rows) await archiver.archiveAgent({ conversation, archived }, ctx);
				});
			}),
		[archiver, run],
	);
	const models = useSessionModels(session, "own");
	const primary = conversations.rows.find((row) => row.conversation === main)?.model;
	const modelName = useCallback<RowsProps["modelName"]>(
		(choice) => {
			if (!choice || (choice.provider === primary?.provider && choice.model === primary.model)) return undefined;
			const provider =
				models.kind === "ready" ? models.rows.find((row) => row.provider === choice.provider) : undefined;
			return provider?.models.find((row) => row.model === choice.model)?.name ?? choice.model;
		},
		[models, primary?.provider, primary?.model],
	);
	const grouped = useMemo(() => {
		const result: Record<Group, SubagentRow[]> = { failed: [], running: [], done: [] };
		for (const row of subagents.rows) {
			if (!query || matchesWords(row.name, query)) result[groupOf(row)].push(row);
		}
		for (const group of order) result[group].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
		return result;
	}, [subagents, query]);
	const controls = { archive, pending, onOpen, modelName };
	return (
		<>
			{(subagents.rows.length > 8 || query) && (
				<SearchField
					data={{ "data-subagents-filter": "" }}
					onChange={setQuery}
					placeholder={t("chromeFilter")}
					value={query}
				/>
			)}
			<div className={styles.list} data-subagents-rows="" ref={list} tabIndex={-1}>
				{order.every((key) => !grouped[key].length) && <p>{t("chromeNoMatches")}</p>}
				{order.map((key) => {
					const rows = grouped[key];
					if (!rows.length) return null;
					const heading = t(groups[key]);
					return (
						<section aria-label={heading} data-subagents-group={key} key={key}>
							<div className={styles.heading}>
								<span>
									{heading} · {rows.length}
								</span>
								{key === "done" && !query && archive && rows.length > 1 && (
									<Button
										data-subagents-archive-done=""
										density="compact"
										hierarchy="tertiary"
										onClick={() => archive(rows, true)}
										disabled={pending}
									>
										{t("chromeArchiveDone")}
									</Button>
								)}
							</div>
							<ul className={styles.rows}>
								{rows.map((row) => (
									<Row {...controls} key={row.conversation} row={row} />
								))}
							</ul>
						</section>
					);
				})}
				<Collapsible.Root>
					<Collapsible.Trigger className={styles.fold} data-subagents-archived-fold="">
						{t("chromeArchived")}
						<ChevronRightIcon />
					</Collapsible.Trigger>
					<Collapsible.Panel>
						<Archived {...controls} session={session} />
					</Collapsible.Panel>
				</Collapsible.Root>
			</div>
			<ErrorLine text={error} />
		</>
	);
}

const archivedRead = ["archivedSubagents"] as const;

function Archived({ session, ...controls }: SessionProps & RowsProps) {
	const { t } = useMessages(messages);
	const hold = useSessionAgent(session, archivedRead);
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	const { rows } = hold.held.data.archivedSubagents;
	if (!rows.length) return <p>{t("chromeNoArchived")}</p>;
	return (
		<ul className={styles.rows} data-subagents-archived="">
			{rows.map((row) => (
				<Row {...controls} archived key={row.conversation} row={row} />
			))}
		</ul>
	);
}

const Row = memo(function Row({
	row,
	onOpen,
	modelName,
	archive,
	pending,
	archived = false,
}: RowsProps & {
	readonly row: SubagentRow;
	readonly archived?: boolean;
}) {
	const { t } = useMessages(messages);
	const { name, run } = row;
	const model = modelName(row.model);
	const action = t(archived ? "chromeRestore" : "chromeArchive", name);
	return (
		<li className={styles.row} data-subagents-row={name} data-subagents-state={run.kind}>
			<button className={styles.open} onClick={() => onOpen(row.conversation)} title={name} type="button">
				<span className={styles.name}>
					<span className={styles.cut}>{name}</span>
					{row.forked && (
						<CallSplitIcon aria-label={t("chromeForked")}>
							<title>{t("chromeForked")}</title>
						</CallSplitIcon>
					)}
					{model && (
						<span className={styles.cut} title={model}>
							{model}
						</span>
					)}
				</span>
				<span className={styles.time}>
					{!archived && groupOf(row) === "running" ? (
						<>
							<WorkingMark working />
							{run.kind === "busy" && run.work && <Elapsed start={run.work.startedAt} />}
						</>
					) : (
						<TimeAgo at={row.lastActivityAt} />
					)}
				</span>
				{run.kind === "failed" && (
					<span className={styles.failure} title={run.reason}>
						{run.reason}
					</span>
				)}
			</button>
			{archive && (
				<IconButton
					aria-label={action}
					data-subagents-archive={archived ? undefined : name}
					data-subagents-restore={archived ? name : undefined}
					disabled={pending}
					hierarchy="tertiary"
					onClick={() => archive([row], !archived)}
					title={action}
				>
					{archived ? <UnarchiveIcon /> : <ArchiveIcon />}
				</IconButton>
			)}
		</li>
	);
});

function Elapsed({ start }: { readonly start: number }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const seconds = Math.max(0, Math.floor((now - start) / 1000));
	return (
		<span aria-hidden data-subagents-elapsed="">
			{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
		</span>
	);
}
