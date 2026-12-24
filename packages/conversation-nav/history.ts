import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type ConversationView, type EntryRecord, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { historyIndex, historyKey } from "./history-index.ts";
import { messagesOf, turnsOf, vocabulary } from "./model.ts";

const VIEW = ["view"] as const;

export function useHistory(session: SessionId, conversation: ConversationKey, person: string | undefined) {
	const hold = useHeld(AgentConversation, { session, conversation }, VIEW);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const { overlap } = useAction(held);
	const run = useEffectEvent(overlap);
	const [entries, setEntries] = useState<readonly EntryRecord[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [attempt, setAttempt] = useState(0);
	const [baselineReady, setBaselineReady] = useState(false);
	const merge = useEffectEvent((incoming: readonly EntryRecord[]) => {
		setEntries((old) => {
			const all = new Map(old.map((e) => [e.id, e]));
			for (const e of incoming) if (e && Number.isSafeInteger(e.id)) all.set(e.id, e);
			return all.size === old.length ? old : [...all.values()].sort((a, b) => a.id - b.id);
		});
	});
	const view = held?.data.view as ConversationView | undefined;
	const windowEntries = view?.entries;
	useEffect(() => {
		if (windowEntries) merge(windowEntries);
	}, [windowEntries]);
	useEffect(() => {
		if (view !== undefined && view !== null) setBaselineReady(true);
	}, [view]);
	useEffect(() => {
		if (!read || attempt < 0) return;
		const abort = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let maximum: EntryRecord["id"] | undefined;
		setLoading(true);
		setError("");
		const page = async () => {
			const result = await run((ctx) =>
				read.entries(
					{ limit: 100, order: "descending", ...(maximum === undefined ? {} : { maxEntry: maximum }) },
					withAbortSignal(abort.signal, ctx),
				),
			);
			if (abort.signal.aborted) return;
			if (result.kind === "failed") {
				setError("read-failed");
				setLoading(false);
				return;
			}
			const data = result.value;
			const items = data.items as EntryRecord[];
			setBaselineReady(true);
			merge(items);
			const oldest = items.reduce<number>((min, e) => Math.min(min, e.id), Infinity);
			if (data.more && oldest > 1 && oldest !== Infinity && (maximum === undefined || oldest <= maximum)) {
				maximum = (oldest - 1) as EntryRecord["id"];
				timer = setTimeout(() => {
					void page();
				}, 100);
			} else setLoading(false);
		};
		void page();
		return () => {
			abort.abort();
			clearTimeout(timer);
		};
	}, [read, attempt]);
	const messages = useMemo(() => messagesOf(entries), [entries]);
	const latestEntryId = useMemo(() => {
		let max = 0;
		for (const entry of entries) if (entry.id > max) max = entry.id;
		for (const entry of windowEntries ?? []) if (entry.id > max) max = entry.id;
		return max;
	}, [entries, windowEntries]);
	const key = historyKey(person, session, conversation);
	const index = useMemo(() => (key ? historyIndex(key) : undefined), [key]);
	const [token] = useState(() => Symbol("history-publisher"));
	useEffect(() => {
		if (!index) return;
		const release = index.retain();
		index.addPublisher(token);
		return () => {
			// Only this pane's publisher leaves; another pane's snapshot stays until the last publisher leaves.
			index.removePublisher(token);
			release();
		};
	}, [index, token]);
	useEffect(() => {
		index?.publish({ messages, latestEntryId, ready: baselineReady }, token);
	}, [index, token, messages, latestEntryId, baselineReady]);
	const turns = useMemo(() => turnsOf(messages), [messages]);
	const words = useMemo(() => vocabulary(messages), [messages]);
	const available = hold.kind === "ready" && read !== undefined;
	return {
		messages,
		turns,
		words,
		latestEntryId,
		baselineReady,
		loading,
		error,
		available,
		holdError: hold.kind === "failed" ? hold.error : undefined,
		retry: () => setAttempt((n) => n + 1),
	};
}
