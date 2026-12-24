// Optimistic bookmarks over the server's live list: a toggle shows at once, and rolls back to the
// server's answer when the write fails or hits the bookmark limit. Writes for one entry run in order (the latest
// intent last); errors are tracked per entry (another entry's success never hides a failed entry's message), and a
// finished entry's chain is released from memory.

import type { Context } from "@earendil-works/pi-roam/v1";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useRef, useState } from "react";
import type { BookmarkResult } from "./contract.ts";

export type BookmarkError = "failed" | "limit";

export function mergeBookmarks(server: readonly number[], optimistic: ReadonlyMap<number, boolean>): Set<number> {
	const next = new Set(server);
	for (const [entry, saved] of optimistic) {
		if (saved) next.add(entry);
		else next.delete(entry);
	}
	return next;
}

type Write = (args: { entry: number; saved: boolean }, ctx: Context) => Promise<BookmarkResult>;
type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: BookmarkError };

export function useBookmarks(server: readonly number[], write: Write | undefined) {
	const { overlap } = useAction();
	const [pending, setPending] = useState<ReadonlyMap<number, { saved: boolean; seq: number }>>(() => new Map());
	const [errors, setErrors] = useState<ReadonlyMap<number, BookmarkError>>(() => new Map());
	const seqRef = useRef(0);
	const latestSeq = useRef(new Map<number, number>());
	const chains = useRef(new Map<number, Promise<unknown>>());
	const overlay = useMemo(() => {
		const map = new Map<number, boolean>();
		for (const [entry, value] of pending) map.set(entry, value.saved);
		return map;
	}, [pending]);
	const shown = useMemo(() => mergeBookmarks(server, overlay), [server, overlay]);
	const toggle = (entry: number): void => {
		const saved = !shown.has(entry);
		const seq = ++seqRef.current;
		latestSeq.current.set(entry, seq);
		setPending((old) => new Map(old).set(entry, { saved, seq }));
		// A fresh intent for this entry clears only this entry's error; other entries keep theirs.
		setErrors((old) => {
			if (!old.has(entry)) return old;
			const next = new Map(old);
			next.delete(entry);
			return next;
		});
		const previous = chains.current.get(entry) ?? Promise.resolve();
		const task = previous.then(async (): Promise<Outcome> => {
			if (!write) return { ok: false, error: "failed" };
			const result = await overlap((ctx) => write({ entry, saved }, ctx));
			if (result.kind === "failed") return { ok: false, error: "failed" };
			if (result.value === "limit") return { ok: false, error: "limit" };
			return { ok: true };
		});
		const tail = task.then(
			() => undefined,
			() => undefined,
		);
		chains.current.set(entry, tail);
		void tail.then(() => {
			if (chains.current.get(entry) !== tail) return;
			chains.current.delete(entry);
			if (latestSeq.current.get(entry) === seq) latestSeq.current.delete(entry);
		});
		void task.then((outcome) => {
			// Only the latest intent for this entry settles its overlay and error.
			if (latestSeq.current.get(entry) !== seq) return;
			setPending((old) => {
				if (old.get(entry)?.seq !== seq) return old;
				const next = new Map(old);
				next.delete(entry);
				return next;
			});
			setErrors((old) => {
				const current = old.get(entry);
				if (outcome.ok) {
					if (current === undefined) return old;
					const next = new Map(old);
					next.delete(entry);
					return next;
				}
				if (current === outcome.error) return old;
				return new Map(old).set(entry, outcome.error);
			});
		});
	};
	return { shown, toggle, errors };
}
