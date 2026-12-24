// One document-level shortcut router for every mounted Navigator, so several transcript panes (the main
// conversation and a subagent's pane inside the same session frame) never race on the same key. It routes by the
// focused pane, the focused transcript, the focused session frame, or the surface last interacted with, and calls
// `preventDefault()` only when a target navigator really handles the key.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

export type SearchTarget = {
	readonly root: HTMLElement;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** Whether this target's binding matches the event (its own customizable search key or Alt+K). */
	readonly matches: (event: KeyboardEvent) => boolean;
	/** Whether the navigator is currently shown (history ready, surface visible). */
	readonly available: () => boolean;
	readonly open: () => void;
};

const targets = new Map<symbol, SearchTarget>();
let lastActive: symbol | undefined;
let listening = false;

function usable(target: SearchTarget): boolean {
	return target.root.isConnected && target.available();
}

function tokenForTranscript(transcript: Element | null): symbol | undefined {
	if (!transcript) return undefined;
	for (const [token, target] of targets) {
		if (target.root === transcript && usable(target)) return token;
	}
	return undefined;
}

function tokenForPane(pane: Element): symbol | undefined {
	const transcript = pane.querySelector<HTMLElement>("[data-transcript]");
	const direct = tokenForTranscript(transcript);
	if (direct !== undefined) return direct;
	for (const [token, target] of targets) {
		if (pane.contains(target.root) && usable(target)) return token;
	}
	return undefined;
}

function pick(): SearchTarget | undefined {
	const focused = document.activeElement;
	if (focused && focused !== document.body) {
		const element = focused as Element;
		const editor = element.closest("input, textarea, [contenteditable='true']");
		if (editor && !element.closest("[data-message]")) return undefined;
		if (element.closest("dialog[open]")) return undefined;
		const pane = element.closest("[data-subagents-pane]");
		if (pane) {
			const token = tokenForPane(pane);
			if (token !== undefined) return targets.get(token);
		}
		const transcript = element.closest<HTMLElement>("[data-transcript]");
		if (transcript) {
			const token = tokenForTranscript(transcript);
			if (token !== undefined) return targets.get(token);
		}
		const frame = element.closest("[data-coding-session], [data-transcript-session]");
		if (frame) {
			// Inside a session frame outside any pane: its main transcript (the one not inside a subagent pane).
			const main = [...frame.querySelectorAll<HTMLElement>("[data-transcript]")].find(
				(el) => el.closest("[data-subagents-pane]") === null,
			);
			const token = tokenForTranscript(main ?? null);
			if (token !== undefined) return targets.get(token);
		}
	}
	if (lastActive !== undefined) {
		const target = targets.get(lastActive);
		if (target && usable(target)) return target;
	}
	for (const target of targets.values()) if (usable(target)) return target;
	return undefined;
}

function remember(target: EventTarget | null): void {
	if (!(target instanceof Element)) return;
	const pane = target.closest("[data-subagents-pane]");
	if (pane) {
		const token = tokenForPane(pane);
		if (token !== undefined) lastActive = token;
		return;
	}
	const transcript = target.closest<HTMLElement>("[data-transcript]");
	if (transcript) {
		const token = tokenForTranscript(transcript);
		if (token !== undefined) lastActive = token;
		return;
	}
	for (const [token, candidate] of targets) {
		if (candidate.root.contains(target)) {
			lastActive = token;
			return;
		}
	}
}

function onKeyDown(event: KeyboardEvent): void {
	if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
	const target = pick();
	if (!target || !target.matches(event)) return;
	event.preventDefault();
	target.open();
}

function onPointerDown(event: Event): void {
	remember(event.target);
}

function onFocusIn(event: Event): void {
	remember(event.target);
}

function start(): void {
	if (listening || typeof document === "undefined") return;
	listening = true;
	document.addEventListener("keydown", onKeyDown);
	document.addEventListener("pointerdown", onPointerDown, true);
	document.addEventListener("focusin", onFocusIn, true);
}

function stop(): void {
	if (!listening || typeof document === "undefined") return;
	listening = false;
	document.removeEventListener("keydown", onKeyDown);
	document.removeEventListener("pointerdown", onPointerDown, true);
	document.removeEventListener("focusin", onFocusIn, true);
	lastActive = undefined;
}

/** Registers a navigator as a search shortcut target; the returned function removes it and its listeners. */
export function registerSearchTarget(target: SearchTarget): () => void {
	const token = Symbol("conversation-nav-search-target");
	targets.set(token, target);
	start();
	return () => {
		targets.delete(token);
		if (lastActive === token) lastActive = undefined;
		if (targets.size === 0) stop();
	};
}
