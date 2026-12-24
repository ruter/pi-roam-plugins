// The page's in-memory index of each conversation's messages, shared by the navigator, the
// prompt history and the composer shortcuts. Keyed by person, session and conversation; entries are created only
// when something holds, publishes or subscribes to them and leave the map once their last holder leaves, so
// switching people, sessions or conversations never leaks old messages.
//
// Each Navigator publishes under a token of its own. With several publishers for one key (for example two panes
// showing the same conversation), the index keeps every publisher's snapshot and exposes the most complete one: a
// newly mounted, still-empty pane never overwrites a loaded snapshot, and unmounting one pane only removes its own
// publisher; the shared messages are cleared only once the last publisher leaves.

import { useMemo, useSyncExternalStore } from "react";
import type { Message } from "./model.ts";

const EMPTY: readonly Message[] = [];

export type HistorySnapshot = {
	/** The conversation's indexed messages (user prompts and visible assistant replies). */
	readonly messages: readonly Message[];
	/** The largest committed entry id known for the conversation (0 while nothing is known). */
	readonly latestEntryId: number;
	/** Whether a reliable baseline of the conversation's entries has been received. */
	readonly ready: boolean;
};

export const EMPTY_SNAPSHOT: HistorySnapshot = { messages: EMPTY, latestEntryId: 0, ready: false };

type Slot = {
	readonly publishers: Map<symbol, HistorySnapshot>;
	readonly listeners: Set<() => void>;
	holders: number;
	snapshot: HistorySnapshot;
};

export type HistoryIndex = {
	read(): readonly Message[];
	readSnapshot(): HistorySnapshot;
	publish(snapshot: HistorySnapshot, token: symbol): void;
	addPublisher(token: symbol): void;
	removePublisher(token: symbol): void;
	subscribe(listener: () => void): () => void;
	retain(): () => void;
};

const slots = new Map<string, Slot>();

/** The index key of one person's conversation, or `undefined` when any part is missing. */
export function historyKey(
	person: string | undefined,
	session: string | undefined,
	conversation: string | undefined,
): string | undefined {
	if (!person || !session || !conversation) return undefined;
	return `${person}\u0000${session}\u0000${conversation}`;
}

function combine(publishers: ReadonlyMap<symbol, HistorySnapshot>): HistorySnapshot {
	if (publishers.size === 0) return EMPTY_SNAPSHOT;
	// Merge every publisher's messages by entry id (ascending), so the newest message is never left out when panes
	// publish interleaved windows.
	const byId = new Map<number, Message>();
	let latestEntryId = 0;
	let ready = false;
	for (const snapshot of publishers.values()) {
		if (snapshot.latestEntryId > latestEntryId) latestEntryId = snapshot.latestEntryId;
		if (snapshot.ready) ready = true;
		for (const message of snapshot.messages) {
			if (!byId.has(message.id)) byId.set(message.id, message);
			if (message.id > latestEntryId) latestEntryId = message.id;
		}
	}
	const messages = [...byId.values()].sort((a, b) => a.id - b.id);
	return { messages, latestEntryId, ready };
}

function sameMessage(a: Message, b: Message): boolean {
	return (
		a === b ||
		(a.id === b.id &&
			a.role === b.role &&
			a.text === b.text &&
			a.time === b.time &&
			a.person === b.person &&
			a.personName === b.personName)
	);
}

function sameMessages(a: readonly Message[], b: readonly Message[]): boolean {
	return a.length === b.length && a.every((message, at) => sameMessage(message, b[at]!));
}

function sameSnapshot(a: HistorySnapshot, b: HistorySnapshot): boolean {
	return a.messages === b.messages && a.latestEntryId === b.latestEntryId && a.ready === b.ready;
}

function refresh(slot: Slot): void {
	const next = combine(slot.publishers);
	const previous = slot.snapshot;
	if (sameSnapshot(previous, next)) return;
	if (sameMessages(previous.messages, next.messages)) {
		if (previous.latestEntryId === next.latestEntryId && previous.ready === next.ready) return;
		slot.snapshot = { messages: previous.messages, latestEntryId: next.latestEntryId, ready: next.ready };
	} else {
		slot.snapshot = next;
	}
	for (const listener of slot.listeners) listener();
}

function createSlot(key: string): Slot {
	const slot: Slot = { publishers: new Map(), listeners: new Set(), holders: 0, snapshot: EMPTY_SNAPSHOT };
	slots.set(key, slot);
	return slot;
}

function holdSlot(key: string): { slot: Slot; release: () => void } {
	const slot = slots.get(key) ?? createSlot(key);
	slot.holders += 1;
	let released = false;
	return {
		slot,
		release: () => {
			if (released) return;
			released = true;
			slot.holders -= 1;
			if (slot.holders <= 0 && slots.get(key) === slot) {
				slots.delete(key);
				slot.publishers.clear();
				slot.listeners.clear();
				slot.snapshot = EMPTY_SNAPSHOT;
			}
		},
	};
}

export function historyIndex(key: string): HistoryIndex {
	return {
		read: () => slots.get(key)?.snapshot.messages ?? EMPTY,
		readSnapshot: () => slots.get(key)?.snapshot ?? EMPTY_SNAPSHOT,
		publish: (snapshot, token) => {
			const slot = slots.get(key);
			// A late publish from an unregistered or removed publisher is ignored.
			if (!slot || !slot.publishers.has(token)) return;
			slot.publishers.set(token, snapshot);
			refresh(slot);
		},
		addPublisher: (token) => {
			const slot = slots.get(key);
			if (!slot) return;
			if (!slot.publishers.has(token)) slot.publishers.set(token, EMPTY_SNAPSHOT);
		},
		removePublisher: (token) => {
			const slot = slots.get(key);
			if (!slot) return;
			if (slot.publishers.delete(token)) refresh(slot);
		},
		subscribe: (listener) => {
			const { slot, release } = holdSlot(key);
			slot.listeners.add(listener);
			return () => {
				slot.listeners.delete(listener);
				release();
			};
		},
		retain: () => holdSlot(key).release,
	};
}

/** The number of live index entries (tests check that switching people, sessions or conversations releases them). */
export function historyIndexCount(): number {
	return slots.size;
}

export function useHistorySnapshot(key: string | undefined): HistorySnapshot {
	const index = useMemo(() => (key ? historyIndex(key) : undefined), [key]);
	const subscribe = useMemo(() => (listener: () => void) => (index ? index.subscribe(listener) : () => {}), [index]);
	const read = useMemo(() => () => index?.readSnapshot() ?? EMPTY_SNAPSHOT, [index]);
	return useSyncExternalStore(subscribe, read, read);
}

export function useIndexedMessages(key: string | undefined): readonly Message[] {
	return useHistorySnapshot(key).messages;
}

/** Null is the unsent draft; message indices are chronological and zero-based. */
export function moveHistory(total: number, index: number | null, direction: "up" | "down"): number | null {
	if (!total) return null;
	if (index === null) return direction === "up" ? total - 1 : null;
	return direction === "up" ? Math.max(0, index - 1) : index + 1 >= total ? null : index + 1;
}
