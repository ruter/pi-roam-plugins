// The DOM adapter of a transcript surface. Locates the transcript by its conversation
// (`[data-transcript]`) before its scroller (`[data-transcript-scroller]`), so a subagent pane beside the main
// conversation never lends its scroller to the wrong navigator.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

export type TranscriptSurface = {
	readonly element: HTMLElement;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
};

/** The session of a transcript element, from the session frame or the session view around it. */
export function sessionOfTranscript(element: Element): SessionId | undefined {
	const frame = element.closest<HTMLElement>("[data-coding-session], [data-transcript-session]");
	const value = frame?.dataset.codingSession ?? frame?.dataset.transcriptSession;
	return value ? (value as SessionId) : undefined;
}

/** The scroller inside this transcript (never a sibling pane's). */
export function findTranscriptScroller(transcript: HTMLElement): HTMLElement | null {
	return transcript.querySelector<HTMLElement>("[data-transcript-scroller]");
}

/** Every transcript surface in `root` with a conversation, a session and a scroller. */
export function scanTranscriptSurfaces(root: ParentNode = document): TranscriptSurface[] {
	const out: TranscriptSurface[] = [];
	for (const element of root.querySelectorAll<HTMLElement>("[data-transcript]")) {
		const conversation = element.dataset.transcript;
		const session = sessionOfTranscript(element);
		if (!conversation || !session || !findTranscriptScroller(element)) continue;
		out.push({ element, session, conversation: conversation as ConversationKey });
	}
	return out;
}

/** Follows the transcript surfaces of `root`: runs once now, then after DOM changes, until its return ends it. */
export function watchTranscriptSurfaces(
	onChange: (surfaces: readonly TranscriptSurface[]) => void,
	root?: ParentNode,
): () => void {
	let frame = 0;
	const scan = () => {
		frame = 0;
		onChange(scanTranscriptSurfaces(root));
	};
	const schedule = () => {
		if (!frame) frame = requestAnimationFrame(scan);
	};
	const observer = new MutationObserver(schedule);
	observer.observe(root ?? document.body, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ["data-transcript", "data-coding-session", "data-transcript-session"],
	});
	scan();
	return () => {
		observer.disconnect();
		if (frame) cancelAnimationFrame(frame);
	};
}

/** Keeps a navigator on its own transcript's current scroller (a list remount replaces it) until disposed. */
export function watchTranscriptScroller(
	transcript: HTMLElement,
	onChange: (scroller: HTMLElement | null) => void,
): () => void {
	let current: HTMLElement | null = null;
	const read = () => {
		const next = findTranscriptScroller(transcript);
		if (next === current) return;
		current = next;
		onChange(next);
	};
	const observer = new MutationObserver(read);
	observer.observe(transcript, { childList: true, subtree: true });
	read();
	return () => {
		observer.disconnect();
	};
}
