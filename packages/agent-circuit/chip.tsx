import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactElement, useId } from "react";
import styles from "./circuit.module.css";
import type { ChipPlacement, Point, Rect } from "./layout.ts";
import { messages } from "./messages.ts";
import type { AgentNode, AgentStatus } from "./model.ts";
import { formatTokens } from "./model.ts";

type StatusVisual = {
	readonly led: string;
	readonly halo: string;
	readonly text: string;
};

function statusVisual(node: Pick<AgentNode, "status" | "stopped">): StatusVisual {
	if (node.stopped || node.status === "failed") {
		return { led: styles.ledFailed, halo: styles.ledHaloFailed, text: styles.statusTextFailed };
	}
	if (node.status === "running") {
		return { led: styles.ledRunning, halo: styles.ledHaloRunning, text: styles.statusTextRunning };
	}
	return { led: styles.ledOk, halo: styles.ledHaloOk, text: styles.statusTextOk };
}

function statusLabelKey(node: AgentNode): "statusOk" | "statusRunning" | "statusFailed" | "statusStopped" {
	if (node.stopped) return "statusStopped";
	if (node.status === "running") return "statusRunning";
	if (node.status === "failed") return "statusFailed";
	return "statusOk";
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Grapheme-safe truncation (never splits surrogate pairs or emoji ZWJ clusters). */
export function truncateLabel(text: string, maxChars: number): string {
	if (maxChars <= 0) return "";
	const graphemes = Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
	if (graphemes.length <= maxChars) return text;
	if (maxChars === 1) return "…";
	return `${graphemes.slice(0, maxChars - 1).join("")}…`;
}

type PinLine = { readonly a: Point; readonly b: Point; readonly key: string };

/** Evenly spaced package pins on all four edges; bus-facing pins near trace pads are left out. */
export function packagePins(
	rect: Rect,
	side: "left" | "right" | "main",
	inputPin?: Point,
	outputPin?: Point,
): PinLine[] {
	const pins: PinLine[] = [];
	const pinLen = 5;
	const countX = Math.max(4, Math.min(22, Math.floor(rect.width / 11)));
	for (let i = 0; i < countX; i++) {
		const x = rect.x + ((i + 0.5) * rect.width) / countX;
		if (!(side === "main" && Math.abs(x - (rect.x + rect.width / 2)) < 9)) {
			pins.push({
				a: { x, y: rect.y },
				b: { x, y: rect.y - pinLen },
				key: `top-${x.toFixed(1)}`,
			});
		}
		pins.push({
			a: { x, y: rect.y + rect.height },
			b: { x, y: rect.y + rect.height + pinLen },
			key: `bot-${x.toFixed(1)}`,
		});
	}
	const countY = Math.max(3, Math.min(14, Math.floor(rect.height / 12)));
	for (let i = 0; i < countY; i++) {
		const y = rect.y + ((i + 0.5) * rect.height) / countY;
		const nearBusPad =
			(side === "left" || side === "right") &&
			((inputPin !== undefined && Math.abs(y - inputPin.y) < 8) ||
				(outputPin !== undefined && Math.abs(y - outputPin.y) < 8));
		// Left chip: bus-facing edge is its right edge; right chip: its left edge.
		const leftX = { a: { x: rect.x, y }, b: { x: rect.x - pinLen, y } };
		const rightX = { a: { x: rect.x + rect.width, y }, b: { x: rect.x + rect.width + pinLen, y } };
		if (side !== "right" || !nearBusPad) pins.push({ ...leftX, key: `left-${y.toFixed(1)}` });
		if (side !== "left" || !nearBusPad) pins.push({ ...rightX, key: `right-${y.toFixed(1)}` });
	}
	return pins;
}

/** Deterministic 45°/90° micro-circuit traces and via circles around CORE_DIE (every segment is 90° or true 45°). */
export function dieGeometry(
	rect: Rect,
	compact: boolean,
): {
	die: Rect;
	traces: readonly string[];
	vias: readonly Point[];
} {
	const topPad = 46;
	const bottomPad = 20;
	const dieH = Math.max(16, rect.height - topPad - bottomPad);
	const dieW = Math.max(24, Math.min(rect.width * (compact ? 0.58 : 0.54), rect.width - 28));
	const dieX = rect.x + (rect.width - dieW) / 2;
	const dieY = rect.y + topPad;
	const dieBottom = dieY + dieH;
	const die: Rect = { x: dieX, y: dieY, width: dieW, height: dieH };
	const traces: string[] = [];
	const vias: Point[] = [];

	const addTrace = (points: readonly Point[]) => {
		traces.push(points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" "));
		const last = points.at(-1)!;
		vias.push(last);
	};

	if (dieH >= 14) {
		for (const frac of [0.2, 0.5, 0.8]) {
			const x = dieX + dieW * frac;
			const dir = frac <= 0.5 ? -1 : 1;
			// Fan upward and downward with 45° elbows (|dx| === |dy|) followed by horizontal stubs.
			addTrace([
				{ x, y: dieY },
				{ x: x + dir * 3, y: dieY - 3 },
				{ x: x + dir * 5, y: dieY - 3 },
			]);
			addTrace([
				{ x, y: dieBottom },
				{ x: x + dir * 3, y: dieBottom + 3 },
				{ x: x + dir * 5, y: dieBottom + 3 },
			]);
		}
		for (const frac of [0.3, 0.7]) {
			const y = Math.round((dieY + dieH * frac) * 100) / 100;
			addTrace([
				{ x: dieX, y },
				{ x: dieX - 3, y: y + 3 },
				{ x: dieX - 6, y: y + 3 },
			]);
			addTrace([
				{ x: dieX + dieW, y },
				{ x: dieX + dieW + 3, y: y - 3 },
				{ x: dieX + dieW + 6, y: y - 3 },
			]);
		}
	}
	return { die, traces, vias };
}

function Pins({
	rect,
	side,
	inputPin,
	outputPin,
}: {
	readonly rect: Rect;
	readonly side: "left" | "right" | "main";
	readonly inputPin?: Point;
	readonly outputPin?: Point;
}): ReactElement {
	return (
		<g data-pins="">
			{packagePins(rect, side, inputPin, outputPin).map((pin) => (
				<line className={styles.pin} key={pin.key} x1={pin.a.x} x2={pin.b.x} y1={pin.a.y} y2={pin.b.y} />
			))}
		</g>
	);
}

function StatusLed({
	x,
	y,
	visual,
	large,
}: {
	readonly x: number;
	readonly y: number;
	readonly visual: StatusVisual;
	readonly large?: boolean;
}): ReactElement {
	return (
		<g>
			<circle className={visual.halo} cx={x} cy={y} r={large ? 6 : 4.6} />
			<circle className={visual.led} cx={x} cy={y} r={large ? 3.4 : 2.8} />
		</g>
	);
}

function useChipClipIds(): { name: string; tokens: string } {
	const raw = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	return { name: `ac-name-${raw}`, tokens: `ac-tok-${raw}` };
}

export function ChipGlyph(props: {
	readonly placement: ChipPlacement;
	readonly highlighted: boolean;
	readonly dimmed: boolean;
	readonly clickable: boolean;
	readonly onActivate: (conversation: AgentNode["conversation"]) => void;
	readonly onHoverChange: (key: string | null) => void;
	readonly onFocusChange: (key: string | null) => void;
}): ReactElement {
	const { placement, highlighted, dimmed, clickable, onActivate, onHoverChange, onFocusChange } = props;
	const { node, rect } = placement;
	const { t } = useMessages(messages);
	const clipIds = useChipClipIds();
	const visual = statusVisual(node);
	const statusText = t(statusLabelKey(node));
	const tokensText = formatTokens(node.tokens);
	const nameChars = Math.max(4, Math.floor((rect.width - 14) / 6.4));
	const tokensChars = Math.max(5, Math.floor((rect.width - 12) / 5.6));
	const { die, traces, vias } = dieGeometry(rect, placement.compact);
	const bottomTextY = rect.y + rect.height - 7;
	const ariaLabel = t("chipSummary", placement.tickLabel, node.name, tokensText, statusText);
	const tooltip = [
		`${placement.tickLabel} ${node.name}`,
		`${tokensText} ${t("tokensUnit")} (${node.tokens ?? "—"})`,
		node.model ?? "",
		`${statusText}${node.forked ? ` · ${t("forkBadge")}` : ""}${node.archived ? ` · ${t("archivedFull")}` : ""}`,
		clickable ? "" : t("readOnlyNotice"),
	]
		.filter(Boolean)
		.join("\n");

	const onKeyDown = (event: KeyboardEvent<SVGGElement>) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			onActivate(node.conversation);
		}
	};

	return (
		// biome-ignore lint/a11y/useSemanticElements: interactive IC package drawn as an SVG group inside the schematic.
		<g
			aria-disabled={!clickable}
			aria-label={ariaLabel}
			className={`${styles.chipGroup} ${node.archived ? styles.chipArchived : ""}`}
			data-archived={node.archived ? "true" : "false"}
			data-chip={node.conversation}
			data-dimmed={dimmed ? "true" : undefined}
			data-forked={node.forked ? "true" : undefined}
			data-highlighted={highlighted ? "true" : undefined}
			data-ordinal={node.ordinal}
			data-status={node.stopped ? "stopped" : node.status}
			onBlur={() => onFocusChange(null)}
			onClick={() => onActivate(node.conversation)}
			onFocus={() => onFocusChange(node.conversation)}
			onKeyDown={onKeyDown}
			onMouseEnter={() => onHoverChange(node.conversation)}
			onMouseLeave={() => onHoverChange(null)}
			role="button"
			tabIndex={0}
		>
			<title>{tooltip}</title>
			<defs>
				<clipPath id={clipIds.name}>
					<rect height={14} width={rect.width - 14} x={rect.x + 7} y={rect.y + 16} />
				</clipPath>
				<clipPath id={clipIds.tokens}>
					<rect height={13} width={rect.width - 12} x={rect.x + 7} y={rect.y + 29} />
				</clipPath>
			</defs>
			<Pins inputPin={placement.inputPin} outputPin={placement.outputPin} rect={rect} side={placement.side} />
			<rect className={styles.chipBody} height={rect.height} rx={3} width={rect.width} x={rect.x} y={rect.y} />
			<rect
				className={styles.chipInner}
				height={rect.height - 6}
				rx={1.5}
				width={rect.width - 6}
				x={rect.x + 3}
				y={rect.y + 3}
			/>

			{/* Solder pads on the bus-facing edge where spawn and return traces land. */}
			<rect
				className={styles.solderPad}
				height={5}
				width={5}
				x={placement.inputPin.x - (placement.side === "right" ? 1 : 4)}
				y={placement.inputPin.y - 2.5}
			/>
			<rect
				className={styles.solderPad}
				height={4.5}
				width={4.5}
				x={placement.outputPin.x - (placement.side === "right" ? 1 : 3.5)}
				y={placement.outputPin.y - 2.25}
			/>

			<text className={styles.chipTitle} fontSize={8.5} x={rect.x + 8} y={rect.y + 13}>
				{`T${placement.code}`}
			</text>
			<text
				className={styles.chipName}
				clipPath={`url(#${clipIds.name})`}
				data-chip-name=""
				fontSize={8.5}
				x={rect.x + 8}
				y={rect.y + 27}
			>
				{truncateLabel(node.name, nameChars)}
			</text>
			<text
				className={styles.chipTokens}
				clipPath={`url(#${clipIds.tokens})`}
				data-chip-tokens=""
				fontSize={8}
				x={rect.x + 8}
				y={rect.y + 40}
			>
				{truncateLabel(`${tokensText} ${t("tokensUnit")}`, tokensChars)}
			</text>

			<StatusLed visual={visual} x={rect.x + rect.width - 10} y={rect.y + 11} />

			{/* CORE_DIE and its deterministic micro-circuit fanout (rendered at every chip size). */}
			<rect className={styles.dieBody} height={die.height} width={die.width} x={die.x} y={die.y} />
			{traces.map((d) => (
				<path className={styles.dieTrace} d={d} key={d} />
			))}
			{vias.map((via) => (
				<circle className={styles.dieVia} cx={via.x} cy={via.y} key={`via-${via.x}-${via.y}`} r={1} />
			))}
			<text className={styles.dieLabel} x={die.x + die.width / 2} y={die.y + die.height / 2 + 2}>
				{t("coreDie")}
			</text>

			<text
				className={visual.text}
				data-chip-status=""
				fontSize={placement.compact ? 7 : 7.8}
				x={rect.x + 8}
				y={bottomTextY}
			>
				{`● ${statusText}`}
			</text>

			{node.archived ? (
				<text
					className={styles.archText}
					fontSize={6.5}
					textAnchor="end"
					x={rect.x + rect.width - 7}
					y={bottomTextY}
				>
					{t("archivedBadge")}
				</text>
			) : null}
		</g>
	);
}

export function MainChipGlyph(props: {
	readonly rect: Rect;
	readonly node: AgentNode;
	readonly highlighted: boolean;
	readonly clickable: boolean;
	readonly onActivate: (conversation: AgentNode["conversation"]) => void;
	readonly onHoverChange: (key: string | null) => void;
	readonly onFocusChange: (key: string | null) => void;
}): ReactElement {
	const { rect, node, highlighted, clickable, onActivate, onHoverChange, onFocusChange } = props;
	const { t } = useMessages(messages);
	const raw = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const tokenClipId = `ac-main-tok-${raw}`;
	const visual = statusVisual(node);
	const tokensText = formatTokens(node.tokens);
	const statusText = t(statusLabelKey(node));
	const bottomTextY = rect.y + rect.height - 10;

	return (
		// biome-ignore lint/a11y/useSemanticElements: interactive MAIN IC package drawn as an SVG group inside the schematic.
		<g
			aria-disabled={!clickable}
			aria-label={t("mainSummary", tokensText, statusText)}
			className={`${styles.mainBlock} ${highlighted ? styles.mainBlockLit : ""}`}
			data-highlighted={highlighted ? "true" : undefined}
			data-main-chip=""
			data-status={node.stopped ? "stopped" : node.status}
			onBlur={() => onFocusChange(null)}
			onClick={() => onActivate(node.conversation)}
			onFocus={() => onFocusChange(node.conversation)}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					onActivate(node.conversation);
				}
			}}
			onMouseEnter={() => onHoverChange(node.conversation)}
			onMouseLeave={() => onHoverChange(null)}
			role="button"
			tabIndex={0}
		>
			<title>{`${t("mainLabel")} · ${tokensText} ${t("tokensUnit")} · ${statusText}`}</title>
			<defs>
				<clipPath id={tokenClipId}>
					<rect height={16} width={rect.width * 0.52} x={rect.x + 10} y={bottomTextY - 12} />
				</clipPath>
			</defs>
			<Pins rect={rect} side="main" />
			<rect className={styles.mainBody} height={rect.height} rx={6} width={rect.width} x={rect.x} y={rect.y} />
			<rect
				className={styles.mainInner}
				height={rect.height - 7}
				rx={4}
				width={rect.width - 7}
				x={rect.x + 3.5}
				y={rect.y + 3.5}
			/>
			{/* Three clean rows: title, bus subtitle, then tokens + status on the bottom row. */}
			<text className={styles.chipTitle} fontSize={12} letterSpacing={2} x={rect.x + 13} y={rect.y + 20}>
				{t("mainLabel")}
			</text>
			<text className={styles.chipModel} fontSize={7.5} x={rect.x + 13} y={rect.y + 34}>
				{t("mainBus")}
			</text>
			<text
				className={styles.chipTokens}
				clipPath={`url(#${tokenClipId})`}
				fontSize={10.5}
				x={rect.x + 13}
				y={bottomTextY}
			>
				{`${tokensText} ${t("tokensUnit")}`}
			</text>
			<StatusLed large visual={visual} x={rect.x + rect.width - 15} y={rect.y + 18} />
			<text className={visual.text} fontSize={9} textAnchor="end" x={rect.x + rect.width - 11} y={bottomTextY}>
				{`● ${statusText}`}
			</text>
		</g>
	);
}

export type { AgentStatus };
