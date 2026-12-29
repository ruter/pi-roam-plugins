import { MemoryIcon, useCommand, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type SideCommandsProps,
	type SidePartProps,
	useOpenConversation,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactElement, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import styles from "./circuit.module.css";
import { SessionCircuitMetrics } from "./contract.ts";
import { computeCircuitLayout } from "./layout.ts";
import { messages } from "./messages.ts";
import { buildCircuitModel, formatTokens } from "./model.ts";
import { CircuitPaneToken } from "./pane-token.ts";
import { agentCircuitPlugin } from "./plugin.ts";
import { Schematic } from "./schematic.tsx";

/** Command palette entry that opens the session's Agent Circuit pane. */
export const OpenCircuit = {
	id: agentCircuitPlugin.id("open-circuit"),
	title: messages.message("openCommand"),
	searchTerms: [messages.message("openCommandSearch")],
	icon: MemoryIcon,
} as const;

const AGENT_READ = ["main", "conversations", "subagents", "archivedSubagents"] as const;
const METRICS_READ = ["metrics"] as const;

function useContainerWidth(): { readonly ref: RefObject<HTMLDivElement | null>; readonly width: number } {
	const nodeRef = useRef<HTMLDivElement | null>(null);
	const [width, setWidth] = useState(480);
	useEffect(() => {
		const node = nodeRef.current;
		if (!node) return;
		const measure = () => setWidth(node.clientWidth || 480);
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);
	return { ref: nodeRef, width };
}

function Legend(): ReactElement {
	const { t } = useMessages(messages);
	return (
		<section className={styles.footerBox} data-legend="">
			<div className={styles.footerTitle}>{t("legend")}</div>
			<div className={styles.legendRow}>
				<svg aria-hidden="true" className={styles.legendSwatch} viewBox="0 0 28 10">
					<line stroke="#8cd8f5" strokeWidth="2" x1="1" x2="27" y1="3" y2="3" />
					<line stroke="#8cd8f5" strokeWidth="2" x1="1" x2="27" y1="7" y2="7" />
				</svg>
				<span>{t("mainBus")}</span>
			</div>
			<div className={styles.legendRow}>
				<svg aria-hidden="true" className={styles.legendSwatch} viewBox="0 0 28 10">
					<path d="M1 5 H22" stroke="#76dcff" strokeWidth="1.8" />
					<path d="M19 2 L23 5 L19 8" fill="none" stroke="#bfefff" strokeWidth="1.3" />
				</svg>
				<span>{t("spawnTrace")}</span>
			</div>
			<div className={styles.legendRow}>
				<svg aria-hidden="true" className={styles.legendSwatch} viewBox="0 0 28 10">
					<path d="M27 5 H5" stroke="#639ec2" strokeWidth="1.2" />
					<path d="M9 2.5 L5 5 L9 7.5" fill="none" stroke="#8fc8e4" strokeWidth="1.1" />
				</svg>
				<span>{t("returnTrace")}</span>
			</div>
			<div className={styles.legendLeds}>
				<span className={styles.statusTextOk} data-legend-status="ok" style={{ color: "#3ee68c" }}>
					● {t("statusOk")}
				</span>
				<span className={styles.statusTextRunning} data-legend-status="running" style={{ color: "#f6be44" }}>
					● {t("statusRunning")}
				</span>
				<span className={styles.statusTextFailed} data-legend-status="failed" style={{ color: "#f25c69" }}>
					● {t("statusFailed")}
				</span>
			</div>
		</section>
	);
}

function SessionMetricsBox({
	totalTokens,
	subagentCount,
}: {
	readonly totalTokens: number | null;
	readonly subagentCount: number;
}): ReactElement {
	const { t } = useMessages(messages);
	return (
		<section className={styles.footerBox} data-session-metrics="">
			<div className={styles.footerTitle}>{t("sessionMetrics")}</div>
			<div className={styles.metricRow}>
				<span>{t("totalTokens")}</span>
				<strong
					className={styles.metricValue}
					data-total-tokens={totalTokens === null ? "unknown" : String(totalTokens)}
				>
					{formatTokens(totalTokens)}
				</strong>
			</div>
			<div className={styles.metricRow}>
				<span>{t("subAgents")}</span>
				<strong className={styles.metricValue} data-subagent-count={subagentCount}>
					{String(subagentCount).padStart(2, "0")}
				</strong>
			</div>
		</section>
	);
}

/** Blueprint-styled loading / unavailable / failed status panel used by `CircuitPane`. */
export function StatePanel({
	kind,
	error,
}: {
	readonly kind: "loading" | "unavailable" | "failed";
	readonly error?: string | undefined;
}): ReactElement {
	const { t } = useMessages(messages);
	return (
		<div className={`${styles.stateBox} ${kind !== "loading" ? styles.stateError : ""}`} data-circuit-state={kind}>
			<span className={styles.stateCode}>
				{kind !== "loading" ? `${t("errorPrefix")} // ${kind.toUpperCase()}` : t("syncLabel")}
			</span>
			<span className={styles.stateText}>
				{kind === "failed" ? error || t("unavailable") : kind === "unavailable" ? t("unavailable") : t("loading")}
			</span>
		</div>
	);
}

/** The Agent Circuit pane beside a session's transcript: PCB bus schematic plus legend and session totals. */
export function CircuitPane({ session, conversation }: SidePartProps<undefined>): ReactElement {
	const { t } = useMessages(messages);
	const agentHold = useSessionAgent(session, AGENT_READ);
	const metricsHold = useHeld(SessionCircuitMetrics, { session }, METRICS_READ);
	const openConversation = useOpenConversation();
	const { ref, width } = useContainerWidth();
	const [showArchived, setShowArchived] = useState(true);
	const [showNotice, setShowNotice] = useState(false);

	const agentData = agentHold.kind === "ready" ? agentHold.held.data : undefined;
	const metricsDegraded =
		metricsHold.kind === "failed" ? "failed" : metricsHold.kind === "unavailable" ? "unavailable" : null;
	const metrics = metricsHold.kind === "ready" && metricsDegraded === null ? metricsHold.held.data.metrics : null;
	const mainKey = agentData?.main ?? null;
	const conversations = agentData?.conversations;
	const subagents = agentData?.subagents;
	const archivedSubagents = agentData?.archivedSubagents;

	const model = useMemo(() => {
		if (agentData === undefined) return undefined;
		return buildCircuitModel({
			sessionId: session,
			main: mainKey,
			fallbackMain: conversation,
			conversations,
			subagents,
			archivedSubagents,
			metrics,
			showArchived,
		});
	}, [agentData, mainKey, conversation, conversations, subagents, archivedSubagents, metrics, session, showArchived]);

	const layout = useMemo(() => {
		if (model === undefined) return undefined;
		const emptyKind = model.subagentCount === 0 ? "empty" : "allArchived";
		return computeCircuitLayout({
			width,
			subagents: model.visible,
			...(model.visible.length === 0 ? { emptyKind } : {}),
		});
	}, [model, width]);

	// Metrics failures never hide a live topology; only an unavailable/failed agent hold replaces the schematic.
	const failedKind =
		agentHold.kind === "unavailable" ? "unavailable" : agentHold.kind === "failed" ? "failed" : undefined;
	const errorText =
		agentHold.kind === "failed" ? agentHold.error : agentHold.kind === "unavailable" ? agentHold.why : undefined;
	const metricsBannerError =
		metricsHold.kind === "failed"
			? metricsHold.error
			: metricsHold.kind === "unavailable"
				? metricsHold.why
				: undefined;

	return (
		<div className={styles.board} data-circuit-pane="" data-session={String(session)} ref={ref}>
			<header className={styles.headerBar}>
				<div className={styles.headerText}>
					<span className={styles.headerTitle}>{t("headerTitle")}</span>
					<span className={styles.headerSubtitle}>{t("headerSubtitle")}</span>
				</div>
				{model?.hasArchived ? (
					<button
						className={styles.archiveToggle}
						data-archived-toggle=""
						onClick={() => setShowArchived((prev) => !prev)}
						type="button"
					>
						{showArchived ? t("hideArchived", model.archivedCount) : t("showArchived", model.archivedCount)}
					</button>
				) : null}
			</header>

			{model === undefined ? (
				<StatePanel kind={failedKind ?? "loading"} {...(errorText ? { error: errorText } : {})} />
			) : layout !== undefined ? (
				<>
					{metricsDegraded !== null ? (
						<div className={styles.metricsBanner} data-metrics-banner={metricsDegraded}>
							<span>
								{metricsDegraded === "failed" ? t("metricsFailedBanner") : t("metricsUnavailableBanner")}
							</span>
							{metricsBannerError ? (
								<span className={styles.metricsBannerDetail}>{metricsBannerError}</span>
							) : null}
						</div>
					) : null}
					{showNotice ? (
						<div className={styles.noticeStrip} data-readonly-notice="">
							{t("readOnlyNotice")}
						</div>
					) : null}
					<Schematic
						layout={layout}
						model={model}
						onReadOnlyNotice={() => setShowNotice(true)}
						openConversation={
							openConversation
								? (nextConversation) => {
										setShowNotice(false);
										openConversation(nextConversation);
									}
								: undefined
						}
					/>
				</>
			) : null}

			<footer className={styles.footerGrid} data-footer-grid="">
				<Legend />
				<SessionMetricsBox subagentCount={model?.subagentCount ?? 0} totalTokens={model?.totalTokens ?? null} />
			</footer>
		</div>
	);
}

/** Command-menu handlers for the side entry: binds `OpenCircuit` in the session view's command scope. */
export function CircuitCommands({ open }: SideCommandsProps<undefined>): null {
	useCommand(OpenCircuit, () => {
		open();
	});
	return null;
}

/** Compact session header button that opens the Agent Circuit pane in this session's side area. */
export function CircuitHeaderButton(_props: SessionPartProps): ReactElement | null {
	const side = useSessionSide();
	const { t } = useMessages(messages);
	if (!side) return null;
	return (
		<button
			aria-label={t("openHeaderButton")}
			className={styles.headerButton}
			data-circuit-header-button=""
			onClick={() => side.open(CircuitPaneToken)}
			title={t("openHeaderButton")}
			type="button"
		>
			<MemoryIcon />
		</button>
	);
}
