// The DOM adapter of a composer surface: finds the composer's panel and field around a slot marker,
// hands key events to the composer shortcuts and cleans every listener and observer up on unmount, conversation
// change and Apply.

import { type RefObject, useEffect, useEffectEvent, useState } from "react";

export type ComposerSurface = { readonly panel: HTMLElement | null; readonly field: HTMLElement | null };

export function findComposerPanel(anchor: Element | null): HTMLElement | null {
	return anchor?.closest<HTMLElement>("[data-composer]") ?? null;
}

export function findComposerField(panel: HTMLElement | null): HTMLElement | null {
	return panel?.querySelector<HTMLElement>("[data-composer-field]") ?? null;
}

/** The editor of the event, when it is this field's composer prompt and not composing, in a popup or another panel. */
export function composerPromptOf(target: EventTarget | null, field: HTMLElement | null): HTMLElement | null {
	if (!field) return null;
	const el = target as Element | null;
	if (!el || typeof el.closest !== "function") return null;
	const prompt = el.closest<HTMLElement>("[data-message][contenteditable='true']");
	if (
		!prompt ||
		!field.contains(prompt) ||
		prompt.hasAttribute("data-composing") ||
		prompt.hasAttribute("data-popup-open")
	)
		return null;
	return prompt;
}

/**
 * Binds a composer shortcut slot to its panel's keydown (capture) and tracks its field for badges.
 * `onKey` may be a fresh function on every render (as `useEffectEvent` returns): it is wrapped in an effect event
 * here, so the effect depends only on the conversation key and anchor and never re-subscribes while mounted.
 */
export function useComposerSurface(
	anchor: RefObject<HTMLElement | null>,
	key: string,
	onKey: (event: KeyboardEvent) => void,
): ComposerSurface {
	const [surface, setSurface] = useState<ComposerSurface>({ panel: null, field: null });
	const handleKey = useEffectEvent((event: KeyboardEvent) => onKey(event));
	useEffect(() => {
		const panel = findComposerPanel(anchor.current);
		if (!panel || !key) {
			setSurface((prev) => (prev.panel === null && prev.field === null ? prev : { panel: null, field: null }));
			return;
		}
		let field = findComposerField(panel);
		setSurface((prev) => (prev.panel === panel && prev.field === field ? prev : { panel, field }));
		const listen = (event: KeyboardEvent) => handleKey(event);
		panel.addEventListener("keydown", listen, true);
		const observer = new MutationObserver(() => {
			const next = findComposerField(panel);
			if (next !== field) {
				field = next;
				setSurface((prev) => (prev.panel === panel && prev.field === next ? prev : { panel, field: next }));
			}
		});
		observer.observe(panel, { childList: true, subtree: true });
		return () => {
			panel.removeEventListener("keydown", listen, true);
			observer.disconnect();
		};
	}, [key, anchor]);
	return surface;
}
