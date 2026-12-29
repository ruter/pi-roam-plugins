import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type ReactElement, useId, useState } from "react";
import { ChipGlyph, MainChipGlyph } from "./chip.tsx";
import styles from "./circuit.module.css";
import type { ChipPlacement, CircuitLayout, Point } from "./layout.ts";
import { messages } from "./messages.ts";
import { type CircuitModel, resolveActiveKey } from "./model.ts";

/** Chevron whose tip points along `dir` (+1 right, -1 left). */
function chevronPath(center: Point, dir: number, size = 3.2): string {
	const xBack = center.x - dir * size;
	return `M${xBack} ${center.y - size} L${center.x} ${center.y} L${xBack} ${center.y + size}`;
}

function TraceChevrons({ placement }: { readonly placement: ChipPlacement }): ReactElement {
	// Spawn path runs bus -> chip (`dir`); return path runs chip -> bus (`-dir`).
	const dir = placement.side === "right" ? 1 : -1;
	const spawnSeg = placement.spawnSegments[0]!;
	const sx = (spawnSeg.x1 + spawnSeg.x2) / 2;
	const sy = (spawnSeg.y1 + spawnSeg.y2) / 2;
	const retSeg = placement.returnSegments.at(-1)!;
	const rx = (retSeg.x1 + retSeg.x2) / 2;
	const ry = (retSeg.y1 + retSeg.y2) / 2;
	const retDir = -dir;
	return (
		<g className={styles.traceChevrons}>
			{/* Spawn flow arrow: bus -> chip. */}
			<path className={styles.traceArrow} d={chevronPath({ x: sx, y: sy }, dir, 3)} />
			{/* Return flow double chevron pointing back toward the main bus. */}
			<path className={styles.returnArrow} d={chevronPath({ x: rx - retDir * 2.6, y: ry }, retDir, 2.2)} />
			<path className={styles.returnArrow} d={chevronPath({ x: rx + retDir * 2.6, y: ry }, retDir, 2.2)} />
		</g>
	);
}

function ViaPad({ point }: { readonly point: Point }): ReactElement {
	return (
		<g>
			<circle className={styles.viaOuter} cx={point.x} cy={point.y} r={3.6} />
			<circle className={styles.viaInner} cx={point.x} cy={point.y} r={1.3} />
		</g>
	);
}

function delayStyle(seconds: number): CSSProperties {
	return { animationDelay: `${seconds}s` };
}

export function Schematic(props: {
	readonly model: CircuitModel;
	readonly layout: CircuitLayout;
	readonly openConversation: ((conversation: ConversationKey) => void) | undefined;
	readonly onReadOnlyNotice: () => void;
}): ReactElement {
	const { model, layout, openConversation, onReadOnlyNotice } = props;
	const { t } = useMessages(messages);
	const [hoveredKey, setHoveredKey] = useState<string | null>(null);
	const [focusedKey, setFocusedKey] = useState<string | null>(null);
	const rawId = useId();
	const gridId = `ac-grid-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
	const minorId = `${gridId}-minor`;

	// Stale hover/focus keys (e.g. an archived chip that just disappeared) never keep the board lit or dimmed.
	const branchKeys = new Set<string>(layout.placements.map((placement) => placement.node.conversation));
	const active = resolveActiveKey(hoveredKey, focusedKey, model.main.conversation, branchKeys);
	const mainActive = active !== null;
	const clickable = openConversation !== undefined;

	const activate = (conversation: ConversationKey) => {
		if (openConversation) openConversation(conversation);
		else onReadOnlyNotice();
	};

	const busFlowPath = `M${layout.busX} ${layout.busStartY} L${layout.busX} ${layout.busEndY}`;

	return (
		<div className={styles.canvasScroller} data-canvas-scroller="">
			<div className={styles.canvasHolder}>
				<svg
					className={styles.svg}
					data-bus-highlighted={active !== null ? "true" : undefined}
					data-has-highlight={active !== null ? "true" : "false"}
					data-schematic=""
					data-width={layout.width}
					height={layout.height}
					viewBox={`0 0 ${layout.width} ${layout.height}`}
					width={layout.width}
				>
					<title>{t("headerTitle")}</title>
					<defs>
						<pattern height="20" id={minorId} patternUnits="userSpaceOnUse" width="20">
							<path d="M20 0 H0 V20" fill="none" stroke="rgba(99, 168, 209, 0.085)" strokeWidth="0.7" />
						</pattern>
						<pattern height="100" id={gridId} patternUnits="userSpaceOnUse" width="100">
							<rect fill={`url(#${minorId})`} height="100" width="100" />
							<path d="M100 0 H0 V100" fill="none" stroke="rgba(120, 190, 228, 0.15)" strokeWidth="1" />
						</pattern>
					</defs>

					{/* Blueprint surface, grid, double border frame and corner registration brackets. */}
					<rect fill={`url(#${gridId})`} height={layout.height - 8} width={layout.width - 8} x={4} y={4} />
					<rect className={styles.frameLine} height={layout.height - 10} width={layout.width - 10} x={5} y={5} />
					<rect
						className={styles.frameInner}
						height={layout.height - 22}
						width={layout.width - 22}
						x={11}
						y={11}
					/>
					{[
						"M4 20 L4 4 L20 4",
						`M${layout.width - 20} 4 L${layout.width - 4} 4 L${layout.width - 4} 20`,
						`M4 ${layout.height - 20} L4 ${layout.height - 4} L20 ${layout.height - 4}`,
						`M${layout.width - 20} ${layout.height - 4} L${layout.width - 4} ${layout.height - 4} L${layout.width - 4} ${layout.height - 20}`,
					].map((d) => (
						<path className={styles.cornerBracket} d={d} fill="none" key={d} />
					))}
					{layout.crosshairs.map((point) => (
						<path
							className={styles.crosshair}
							d={`M${point.x - 4} ${point.y} H${point.x + 4} M${point.x} ${point.y - 4} V${point.y + 4}`}
							key={`cross-${point.x}-${point.y}`}
						/>
					))}

					{/* Central double-rail main bus with directional chevrons, flow overlay and terminal ground cap. */}
					<g
						className={`${styles.busLayer} ${active !== null ? styles.busLit : ""}`}
						data-bus-highlighted={active !== null ? "true" : undefined}
						data-main-bus=""
					>
						<line
							className={styles.busOuterGlow}
							x1={layout.busX}
							x2={layout.busX}
							y1={layout.busStartY}
							y2={layout.busEndY}
						/>
						<line
							className={styles.busRail}
							x1={layout.busX - 3}
							x2={layout.busX - 3}
							y1={layout.busStartY}
							y2={layout.busEndY}
						/>
						<line
							className={styles.busRail}
							x1={layout.busX + 3}
							x2={layout.busX + 3}
							y1={layout.busStartY}
							y2={layout.busEndY}
						/>
						<line
							className={styles.busCore}
							x1={layout.busX}
							x2={layout.busX}
							y1={layout.busStartY}
							y2={layout.busEndY}
						/>
						<path
							className={styles.busFlow}
							d={busFlowPath}
							data-pulse="bus"
							fill="none"
							style={delayStyle(-0.4)}
						/>
						{layout.chevronYs.map((y) => (
							<path
								className={styles.busChevron}
								d={`M${layout.busX - 4} ${y} L${layout.busX} ${y + 4} L${layout.busX + 4} ${y}`}
								key={`chev-${y}`}
							/>
						))}
						<line
							className={styles.groundStroke}
							x1={layout.busX}
							x2={layout.busX}
							y1={layout.busEndY}
							y2={layout.groundY + 4}
						/>
						<line
							className={styles.groundStroke}
							x1={layout.busX - 12}
							x2={layout.busX + 12}
							y1={layout.groundY + 4}
							y2={layout.groundY + 4}
						/>
						<line
							className={styles.groundStroke}
							x1={layout.busX - 7.5}
							x2={layout.busX + 7.5}
							y1={layout.groundY + 8}
							y2={layout.groundY + 8}
						/>
						<line
							className={styles.groundStroke}
							x1={layout.busX - 3}
							x2={layout.busX + 3}
							y1={layout.groundY + 12}
							y2={layout.groundY + 12}
						/>
						<text className={styles.groundLabel} x={layout.busX} y={layout.groundY + 22}>
							{t("groundLabel")}
						</text>
					</g>

					{/* MAIN header package precedes subagent branches in DOM order (Tab order: MAIN, T1, T2…). */}
					<MainChipGlyph
						clickable={clickable}
						highlighted={mainActive}
						node={model.main}
						onActivate={activate}
						onFocusChange={setFocusedKey}
						onHoverChange={setHoveredKey}
						rect={layout.main.rect}
					/>

					{/* Alternating subagent branches: spawn + return traces, junction vias, [Tn] tick and IC package. */}
					{layout.placements.map((placement, index) => {
						const key = placement.node.conversation;
						const highlighted = active === key;
						const dimmed = active !== null && !highlighted;
						const branchClass = [
							styles.branch,
							dimmed ? styles.branchDimmed : "",
							highlighted ? styles.branchLit : "",
						]
							.filter(Boolean)
							.join(" ");
						return (
							<g
								className={branchClass}
								data-branch={key}
								data-dimmed={dimmed ? "true" : undefined}
								key={`${placement.node.sessionId}:${key}`}
							>
								{/* Bus segment feeding this branch glows on highlight. */}
								<line
									className={styles.branchBusGlow}
									opacity={highlighted ? 0.65 : 0}
									stroke="rgba(191, 239, 255, 0.85)"
									strokeLinecap="round"
									strokeWidth={2.6}
									x1={layout.busX}
									x2={layout.busX}
									y1={layout.busStartY}
									y2={placement.returnTap.y}
								/>
								<path className={styles.spawnTraceGlow} d={placement.spawnPath} />
								<path className={styles.spawnTrace} data-for={key} data-trace="spawn" d={placement.spawnPath} />
								<path
									className={styles.returnTrace}
									data-for={key}
									data-trace="return"
									d={placement.returnPath}
								/>
								{/* Mount-only stroke draw overlays (pathLength=1), separate from looping flow dashes. */}
								<path
									className={styles.spawnTraceDraw}
									d={placement.spawnPath}
									data-trace-draw="spawn"
									pathLength={1}
								/>
								<path
									className={styles.returnTraceDraw}
									d={placement.returnPath}
									data-trace-draw="return"
									pathLength={1}
								/>
								<TraceChevrons placement={placement} />
								{/* Looping SVG user-unit flow dashes on the exact trace geometry (never offset-path). */}
								<path
									className={styles.pulseSpawn}
									d={placement.spawnPath}
									data-for={key}
									data-pulse="spawn"
									style={delayStyle(-((index * 0.53) % 1.6))}
								/>
								<path
									className={styles.pulseReturn}
									d={placement.returnPath}
									data-for={key}
									data-pulse="return"
									style={delayStyle(-((index * 0.71) % 2.2))}
								/>
								<ViaPad point={placement.spawnTap} />
								<ViaPad point={placement.returnTap} />

								{/* `[Tn]` marker on the opposite side of the bus at this spawn junction. */}
								<g data-bus-tick={key}>
									<line
										className={styles.tickLine}
										x1={placement.tickLine.x1}
										x2={placement.tickLine.x2}
										y1={placement.tickLine.y1}
										y2={placement.tickLine.y2}
									/>
									<text
										className={styles.tickText}
										textAnchor={placement.tickTextAnchor}
										x={placement.tickText.x}
										y={placement.tickText.y}
									>
										{placement.tickLabel}
									</text>
								</g>

								<ChipGlyph
									clickable={clickable}
									dimmed={dimmed}
									highlighted={highlighted}
									onActivate={activate}
									onFocusChange={setFocusedKey}
									onHoverChange={setHoveredKey}
									placement={placement}
								/>
							</g>
						);
					})}

					{layout.emptyNote ? (
						<text
							className={styles.emptyNoteText}
							data-empty-note={layout.emptyNote.kind}
							x={layout.emptyNote.x}
							y={layout.emptyNote.y}
						>
							{layout.emptyNote.kind === "allArchived" ? t("allArchivedHidden") : t("emptySubagents")}
						</text>
					) : null}
				</svg>
			</div>
		</div>
	);
}
