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

export type ChipInterior = {
	/** 0 at minimum chip height (74px), ramping smoothly to 1 at 140px and above. */
	readonly u: number;
	readonly titleY: number;
	readonly titleFont: number;
	readonly ledY: number;
	readonly ledRadius: number;
	readonly nameY: number;
	readonly nameFont: number;
	readonly nameClip: Rect;
	readonly bottomTextY: number;
	readonly statusFont: number;
	readonly topPad: number;
	readonly bottomPad: number;
	readonly fanOffset: number;
};

/** Vertical interior bands of a subagent IC package, smoothly adapted to `rect.height` (74–200px). */
export function chipInterior(rect: Rect): ChipInterior {
	const u = Math.min(1, Math.max(0, (rect.height - 74) / 66));
	const titleFont = 8.5 + 0.5 * u;
	const nameFont = 8.5 + 0.5 * u;
	const statusFont = 7 + 1.5 * u;
	const titleOffset = 12.5 + 2.5 * u;
	const nameOffset = 23.5 + 4.5 * u;
	const topPad = 30 + 8 * u;
	const bottomPad = 19 + 5 * u;
	const round2 = (v: number) => Math.round(v * 100) / 100;
	return {
		u,
		titleY: rect.y + round2(titleOffset),
		titleFont,
		ledY: rect.y + round2(titleOffset - 2.5),
		ledRadius: 4.2 + 0.4 * u,
		nameY: rect.y + round2(nameOffset),
		nameFont,
		nameClip: {
			x: rect.x + 7,
			y: rect.y + round2(nameOffset - nameFont - 1.5),
			width: rect.width - 14,
			height: round2(nameFont + 4),
		},
		bottomTextY: rect.y + round2(rect.height - (5.5 + 2.5 * u)),
		statusFont,
		topPad,
		bottomPad,
		fanOffset: round2(2 + 2 * u),
	};
}

/** Token numeral font size inside the central die, scaled by die size and capped to fit `tokensText`. */
export function dieTokenFontSize(die: Rect, tokensText: string): number {
	const base = Math.min(23, Math.max(10, 7.5 + die.height * 0.11));
	// Budget at least 6 characters so ordinary 1–6 char values share one smooth curve driven by die size
	// (larger chips never get smaller text, and live formatting transitions like 100K -> 100.1K never jitter).
	const effectiveChars = Math.max(6, tokensText.length);
	const widthCap = (die.width - 6) / (effectiveChars * 0.68);
	const heightCap = die.height * 0.52;
	const size = Math.max(6, Math.min(base, widthCap, heightCap));
	// Floor (never round up) so the cap can never be exceeded by rounding.
	return Math.floor(size * 100) / 100;
}

/** Baseline Y that optically centers a token numeral of `fontSize` inside `die`. */
export function dieTokenBaseline(die: Rect, fontSize: number): number {
	return Math.round((die.y + die.height / 2 + fontSize * 0.35) * 100) / 100;
}

/** Deterministic 45°/90° micro-circuit traces and via circles around the central token die (90° or true 45°). */
export function dieGeometry(rect: Rect): {
	die: Rect;
	traces: readonly string[];
	vias: readonly Point[];
} {
	const interior = chipInterior(rect);
	const { topPad, bottomPad, fanOffset: rise } = interior;
	const dieH = Math.max(16, rect.height - topPad - bottomPad);
	// Ratio eases linearly from 0.68 at 84px to 0.62 at 228px; w * ratio(w) has positive slope everywhere.
	const ratioT = Math.min(1, Math.max(0, (rect.width - 84) / (228 - 84)));
	const dieRatio = 0.68 - 0.06 * ratioT;
	const dieW = Math.max(32, Math.min(dieRatio * rect.width, rect.width - 20));
	const dieX = rect.x + (rect.width - dieW) / 2;
	const dieY = rect.y + topPad;
	const dieBottom = dieY + dieH;
	const die: Rect = { x: dieX, y: dieY, width: dieW, height: dieH };
	const traces: string[] = [];
	const vias: Point[] = [];
	const round2 = (v: number) => Math.round(v * 100) / 100;

	const addTrace = (points: readonly Point[]) => {
		const rounded = points.map((p) => ({ x: round2(p.x), y: round2(p.y) }));
		traces.push(rounded.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" "));
		vias.push(rounded.at(-1)!);
	};

	const rich = rect.height >= 112;
	// Integer offsets from 2-decimal rounded base points keep dx and dy exactly equal after rounding.
	const r = Math.max(2, Math.round(rise));
	const fanFracs = rich ? [0.12, 0.3, 0.5, 0.7, 0.88] : [0.22, 0.5, 0.78];
	const stub = rich ? 3 : 2;
	const topY = round2(dieY);
	const botY = round2(dieBottom);
	for (const frac of fanFracs) {
		const x = round2(dieX + dieW * frac);
		const dir = frac <= 0.5 ? -1 : 1;
		// Fan upward and downward with 45° elbows (|dx| === |dy|) followed by horizontal stubs.
		addTrace([
			{ x, y: topY },
			{ x: x + dir * r, y: topY - r },
			{ x: x + dir * (r + stub), y: topY - r },
		]);
		addTrace([
			{ x, y: botY },
			{ x: x + dir * r, y: botY + r },
			{ x: x + dir * (r + stub), y: botY + r },
		]);
	}
	const sideFracs = rich ? [0.18, 0.38, 0.62, 0.82] : [0.35, 0.65];
	const sideOut = rich ? 7 : 5;
	const leftX = round2(dieX);
	const rightX = round2(dieX + dieW);
	for (const frac of sideFracs) {
		const y = round2(dieY + dieH * frac);
		addTrace([
			{ x: leftX, y },
			{ x: leftX - r, y: y + r },
			{ x: leftX - sideOut, y: y + r },
		]);
		addTrace([
			{ x: rightX, y },
			{ x: rightX + r, y: y + r },
			{ x: rightX + sideOut, y: y + r },
		]);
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
	haloRadius,
}: {
	readonly x: number;
	readonly y: number;
	readonly visual: StatusVisual;
	readonly large?: boolean;
	readonly haloRadius?: number;
}): ReactElement {
	const halo = large ? 6 : (haloRadius ?? 4.6);
	const core = large ? 3.4 : halo * 0.65;
	return (
		<g>
			<circle className={visual.halo} cx={x} cy={y} r={halo} />
			<circle className={visual.led} cx={x} cy={y} r={core} />
		</g>
	);
}

function useChipClipIds(): { name: string; die: string } {
	const raw = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	return { name: `ac-name-${raw}`, die: `ac-die-${raw}` };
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
	const interior = chipInterior(rect);
	const { die, traces, vias } = dieGeometry(rect);
	const dieFontSize = dieTokenFontSize(die, tokensText);
	const dieTokenY = dieTokenBaseline(die, dieFontSize);
	const { bottomTextY } = interior;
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
					<rect
						height={interior.nameClip.height}
						width={interior.nameClip.width}
						x={interior.nameClip.x}
						y={interior.nameClip.y}
					/>
				</clipPath>
				<clipPath id={clipIds.die}>
					<rect height={die.height} width={die.width} x={die.x} y={die.y} />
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

			<text className={styles.chipTitle} fontSize={interior.titleFont} x={rect.x + 8} y={interior.titleY}>
				{`T${placement.code}`}
			</text>
			<text
				className={styles.chipName}
				clipPath={`url(#${clipIds.name})`}
				data-chip-name=""
				fontSize={interior.nameFont}
				x={rect.x + 8}
				y={interior.nameY}
			>
				{truncateLabel(node.name, nameChars)}
			</text>
			<StatusLed haloRadius={interior.ledRadius} visual={visual} x={rect.x + rect.width - 10} y={interior.ledY} />

			{/* Central token die and its deterministic micro-circuit fanout (rendered at every chip size). */}
			<rect className={styles.dieBody} height={die.height} width={die.width} x={die.x} y={die.y} />
			{traces.map((d) => (
				<path className={styles.dieTrace} d={d} key={d} />
			))}
			{vias.map((via) => (
				<circle className={styles.dieVia} cx={via.x} cy={via.y} key={`via-${via.x}-${via.y}`} r={1} />
			))}
			<text
				className={`${styles.dieLabel} ${styles.dieTokens}`}
				clipPath={`url(#${clipIds.die})`}
				data-chip-tokens=""
				fontSize={dieFontSize}
				textAnchor="middle"
				x={die.x + die.width / 2}
				y={dieTokenY}
			>
				{tokensText}
			</text>

			<text
				className={visual.text}
				data-chip-status=""
				fontSize={interior.statusFont}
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
