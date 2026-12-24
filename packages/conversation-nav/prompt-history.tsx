import { Composer, type ComposerValue } from "@earendil-works/elanor-react";
import { createPortal, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { composerPromptOf, useComposerSurface } from "./composer-surface.ts";
import { sameSegments, valueLength } from "./editing-model.ts";
import { historyKey, moveHistory, useIndexedMessages } from "./history-index.ts";
import { messages as texts } from "./messages.ts";
import { type Message, ownPrompts } from "./model.ts";
import styles from "./navigator.module.css";
import { PromptHistoryPreference } from "./preferences.ts";

type Recall = { messages: readonly Message[]; index: number; draft: ComposerValue; shown: ComposerValue };

/** Inside Composer.Root via the official footer slot. All draft writes go through the host editor's public actions. */
export function PromptHistory({ where }: ComposerButtonProps) {
	const { t } = useMessages(texts);
	const [enabled] = usePreference(PromptHistoryPreference);
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const indexKey = historyKey(person, where.session, where.conversation);
	const messages = useIndexedMessages(indexKey);
	const own = useMemo(() => ownPrompts(messages, person), [messages, person]);
	const actions = Composer.useActions();
	const status = Composer.useStatus();
	const value = Composer.useValue((current: ComposerValue) => current);
	const marker = useRef<HTMLSpanElement>(null);
	const recall = useRef<Recall | undefined>(undefined);
	const [label, setLabel] = useState<{ index: number; total: number }>();
	const applying = useRef(false);

	function replace(next: ComposerValue, event?: KeyboardEvent) {
		applying.current = true;
		actions.insert(next, { at: { start: 0, end: valueLength(actions.getValue()) }, event });
		actions.focus({ at: "end" });
		applying.current = false;
	}
	const leave = useEffectEvent((restore: boolean) => {
		const state = recall.current;
		recall.current = undefined;
		setLabel(undefined);
		if (restore && state) replace(state.draft);
	});
	const onKey = useEffectEvent((event: KeyboardEvent) => {
		if (
			!enabled ||
			status.disabled ||
			status.readOnly ||
			event.defaultPrevented ||
			event.isComposing ||
			event.keyCode === 229 ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		)
			return;
		if (!composerPromptOf(event.target, surface.field)) return;
		let state = recall.current;
		if (state && !sameSegments(actions.getValue(), state.shown)) {
			leave(false);
			state = undefined;
		}
		if (event.key === "Escape" && state) {
			event.preventDefault();
			event.stopPropagation();
			leave(true);
			return;
		}
		const direction = event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : undefined;
		if (!direction || !actions.atEdge(direction)) return;
		const current = actions.getValue();
		// Never overwrite an existing draft on the first Up; rich chips count as content, too.
		if (!state && (direction !== "up" || valueLength(current) !== 0 || !own.length)) return;
		const source = state?.messages ?? own;
		const next = moveHistory(source.length, state?.index ?? null, direction);
		event.preventDefault();
		event.stopPropagation();
		if (next === null) {
			leave(true);
			return;
		}
		const draft = state?.draft ?? current;
		replace([source[next]!.text], event);
		recall.current = { messages: source, index: next, draft, shown: actions.getValue() };
		setLabel({ index: next + 1, total: source.length });
	});
	const surface = useComposerSurface(marker, indexKey ?? "", onKey);
	// biome-ignore lint/correctness/useExhaustiveDependencies: ends browsing when the toggle or conversation changes.
	useEffect(() => {
		leave(false);
	}, [enabled, indexKey]);
	useEffect(() => {
		if (!applying.current && recall.current && !sameSegments(value, recall.current.shown)) leave(false);
	}, [value]);
	return (
		<span ref={marker} hidden data-prompt-history-marker="">
			{enabled &&
				label &&
				surface.field &&
				createPortal(
					<div className={`${styles.scope} ${styles.historyBadge}`} data-prompt-history="" aria-live="polite">
						<span>{t("history", label.index, label.total)}</span>
						<span className={styles.historyKeys}>
							{t("historyKeys")}{" "}
							<button
								type="button"
								aria-label={t("exitHistoryLabel")}
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => leave(true)}
							>
								{t("exitHistory")}
							</button>
						</span>
					</div>,
					surface.field,
				)}
		</span>
	);
}
