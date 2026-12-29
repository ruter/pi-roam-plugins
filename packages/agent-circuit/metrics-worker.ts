// Worker-side metrics pipeline: one shared `FollowedMetrics` local object per session on the worker, re-exposed by
// the admitted `SessionCircuitMetrics` remote. Runs only while a holder reads it; nothing contributes always-on work.

import {
	BACKGROUND_CONTEXT,
	type Context,
	type EpochMs,
	epochOf,
	type FacetHost,
	type PiRoamPrincipal,
	SessionId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, type EntryId, UsageDoc, type UsageState } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type CircuitMetric,
	MetricsState,
	SessionCircuitMetrics,
	type CircuitSnapshot as Snapshot,
} from "./contract.ts";
import { agentCircuitPlugin } from "./plugin.ts";
import { sumUsageTokens } from "./usage.ts";

/** Shared local source behind every `SessionCircuitMetrics` holder of the session. */
export const FollowedMetrics = agentCircuitPlugin.local("followed-metrics", {
	version: 1,
	params: { session: SessionId },
	members: { metrics: MetricsState },
});

type Durable = OpenHarness["durable"];
type CommitPublication = Parameters<Parameters<Durable["observeCommits"]>[0]["advance"]>[0];

/** Bounds one spawn-time scan page to a small page of entries. */
export const SPAWN_SCAN_LIMIT = 8;
/** Maximum pages scanned back-to-back for one conversation before yielding to the next drain pass. */
export const SPAWN_SCAN_MAX_PAGES = 10;

export type SpawnTimeScan = {
	readonly spawnTime: EpochMs | null;
	readonly nextFloor: number;
	readonly hasMore: boolean;
};

function positiveTimestamp(entry: { readonly model?: readonly unknown[] }): EpochMs | undefined {
	for (const message of entry.model ?? []) {
		const ts = (message as { readonly timestamp?: unknown } | null)?.timestamp;
		if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) return epochOf(ts);
	}
	return undefined;
}

/**
 * First own entry timestamp of conversation `key` (never an inherited fork-parent entry: entry ids below
 * `record.parent.at + 1` and entries whose `conversationId` is not `key`'s own id are excluded).
 * `floor` is the smallest entry id a later retry needs to inspect. Read-only transaction; writes nothing.
 */
export async function readOwnSpawnTime(
	durable: Pick<Durable, "commit">,
	key: ConversationKey,
	floor: number | undefined,
	ctx: Context = BACKGROUND_CONTEXT,
): Promise<SpawnTimeScan> {
	const cid = conversationId(key);
	const startFloor = floor ?? 1;
	const page = await durable.commit(async (tx) => {
		const record = await tx.conversation(cid);
		const ownStart = record?.parent ? Number(record.parent.at) + 1 : 1;
		const minEntryId = Math.max(ownStart, startFloor);
		const result = await tx.scanEntries(
			{ conversationId: cid, minEntryId: minEntryId as EntryId, order: "ascending" },
			SPAWN_SCAN_LIMIT,
		);
		return { items: result.items, next: result.next, minEntryId };
	}, ctx);
	let lastSeen = page.minEntryId - 1;
	for (const entry of page.items) {
		const id = Number(entry.id);
		// Advance the cursor past every returned row — including foreign/foreign-ancestor rows — so a window full
		// of non-own entries can never stall pagination.
		if (Number.isFinite(id) && id > lastSeen) lastSeen = id;
		if (Number(entry.conversationId) !== Number(cid)) continue;
		if (id < page.minEntryId) continue;
		const ts = positiveTimestamp(entry);
		if (ts !== undefined) return { spawnTime: ts, nextFloor: startFloor, hasMore: false };
	}
	return {
		spawnTime: null,
		nextFloor: Math.max(startFloor, lastSeen + 1),
		hasMore: page.next !== undefined || page.items.length >= SPAWN_SCAN_LIMIT,
	};
}

export function compareKeys(a: string, b: string): number {
	if (a === b) return 0;
	if (a.length !== b.length) return a.length - b.length;
	return a < b ? -1 : 1;
}

function sameSnapshot(a: Snapshot | null, b: Snapshot): boolean {
	if (a === null) return false;
	if (a.main !== b.main || a.rows.length !== b.rows.length) return false;
	for (let i = 0; i < a.rows.length; i++) {
		if (a.rows[i] !== b.rows[i]) return false;
	}
	return true;
}

/**
 * Coalesces dirty conversation refreshes into one drain pass at a time. The commit observer is strictly synchronous
 * and side-effect-only on local sets; all Durable reads happen in the async drain pass guarded by a generation counter.
 */
export class MetricsController {
	static readonly MAX_OBSERVE_RETRIES = 4;
	readonly #coalesceMs: number;
	readonly #onChange: (snapshot: Snapshot | null) => void;
	readonly #onError: ((error: unknown) => void) | undefined;
	readonly #externalSignal: AbortSignal | undefined;
	#abortController = new AbortController();
	#open: OpenHarness | undefined;
	#settings: SessionSettings | undefined;
	#observation: { detach(): void } | undefined;
	#observedDurable: Durable | undefined;
	#keys = new Set<ConversationKey>();
	#main: ConversationKey | undefined;
	#generation = 0;
	#stopped = false;
	#dirty = new Set<ConversationKey>();
	#entryDirty = new Set<ConversationKey>();
	#allDirty = true;
	#membershipDirty = false;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#timerGen: number | undefined;
	#observeTimer: ReturnType<typeof setTimeout> | undefined;
	#observeAttempts = 0;
	#observerExhausted = false;
	#drainingGen: number | undefined;
	#cache = new Map<ConversationKey, CircuitMetric>();
	#scanFloor = new Map<ConversationKey, number>();
	#published: Snapshot | null = null;

	constructor(options: {
		coalesceMs?: number;
		onChange: (snapshot: Snapshot | null) => void;
		onError?: (error: unknown) => void;
		signal?: AbortSignal;
	}) {
		this.#coalesceMs = options.coalesceMs ?? 12;
		this.#onChange = options.onChange;
		this.#onError = options.onError;
		this.#externalSignal = options.signal;
	}

	/** Current last-published snapshot (for tests and inspection). */
	get snapshot(): Snapshot | null {
		return this.#published;
	}

	get active(): boolean {
		return this.#open !== undefined && this.#settings?.known === true && !this.#settings.ended;
	}

	update(open: OpenHarness | undefined, settings: SessionSettings | undefined): void {
		if (this.#stopped) return;
		const openChanged = open !== this.#open;
		this.#open = open;
		this.#settings = settings;
		if (open !== undefined && this.#observation !== undefined && this.#observedDurable !== open.durable) {
			this.#detachObservation();
		}
		if (openChanged) {
			this.#detachObservation();
			this.#bumpGeneration();
			this.#clearTimers();
			this.#observeAttempts = 0;
			this.#observerExhausted = false;
			this.#cache.clear();
			this.#scanFloor.clear();
			this.#dirty.clear();
			this.#entryDirty.clear();
			this.#allDirty = true;
		}

		if (!this.active) {
			this.#detachObservation();
			this.#bumpGeneration();
			this.#clearTimers();
			this.#dirty.clear();
			this.#entryDirty.clear();
			this.#cache.clear();
			this.#scanFloor.clear();
			this.#keys.clear();
			this.#main = undefined;
			this.#allDirty = true;
			this.#membershipDirty = false;
			if (this.#published !== null) {
				this.#published = null;
				this.#onChange(null);
			}
			return;
		}

		// While a retry timer is pending (or after retries are exhausted), let the bounded timer drive reattachment
		// rather than bypassing backoff on every settings/harness notification.
		if (this.#observation === undefined && this.#observeTimer === undefined && !this.#observerExhausted) {
			this.#attachObservation(open!);
		}

		const known = settings as Extract<SessionSettings, { known: true }>;
		const nextMain = known.main;
		const nextKeys = new Set<ConversationKey>([nextMain]);
		for (const [key, entry] of known.conversations) {
			if (entry.name !== undefined) nextKeys.add(key);
		}

		let membershipChanged = nextKeys.size !== this.#keys.size || nextMain !== this.#main;
		if (!membershipChanged) {
			for (const key of nextKeys) {
				if (!this.#keys.has(key)) {
					membershipChanged = true;
					break;
				}
			}
		}

		if (membershipChanged) {
			this.#bumpGeneration();
			for (const key of this.#keys) {
				if (!nextKeys.has(key)) {
					this.#dirty.delete(key);
					this.#entryDirty.delete(key);
					this.#cache.delete(key);
					this.#scanFloor.delete(key);
				}
			}
			for (const key of nextKeys) {
				if (!this.#keys.has(key)) this.#dirty.add(key);
			}
			this.#allDirty = true;
			this.#membershipDirty = true;
		} else if (this.#published === null) {
			this.#allDirty = true;
		}
		this.#main = nextMain;
		this.#keys = nextKeys;
		if (this.#allDirty || this.#dirty.size > 0) this.#schedule();
	}

	stop(): void {
		if (this.#stopped) return;
		this.#stopped = true;
		this.#generation++;
		this.#abortController.abort();
		this.#clearTimers();
		this.#detachObservation();
		this.#dirty.clear();
		this.#entryDirty.clear();
		this.#cache.clear();
		this.#scanFloor.clear();
		this.#keys.clear();
		this.#published = null;
	}

	#bumpGeneration(): void {
		this.#generation++;
		// Cancel in-flight Durable reads belonging to the previous generation (harness swap, close, membership change).
		this.#abortController.abort();
		this.#abortController = new AbortController();
	}

	#readContext(): Context {
		const internal = this.#abortController.signal;
		const external = this.#externalSignal;
		const signal = external === undefined ? internal : AbortSignal.any([internal, external]);
		return withAbortSignal(signal, BACKGROUND_CONTEXT);
	}

	#clearTimers(): void {
		if (this.#timer !== undefined) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		this.#timerGen = undefined;
		if (this.#observeTimer !== undefined) {
			clearTimeout(this.#observeTimer);
			this.#observeTimer = undefined;
		}
	}

	#attachObservation(open: OpenHarness): void {
		if (
			this.#stopped ||
			!this.active ||
			open.closing ||
			this.#observation !== undefined ||
			this.#abortController.signal.aborted ||
			this.#externalSignal?.aborted
		) {
			return;
		}
		try {
			const durable = open.durable;
			let attached = false;
			let endedSync = false;
			const observation = durable.observeCommits({
				advance: (publication) => this.#onCommit(publication),
				end: () => {
					if (!attached) {
						endedSync = true;
						return;
					}
					if (this.#observation !== observation) return;
					this.#handleObservationEnd(open);
				},
			});
			attached = true;
			if (this.#stopped || open.closing || this.#abortController.signal.aborted || endedSync) {
				try {
					observation.detach();
				} catch {
					// already detached
				}
				if (endedSync) this.#handleObservationEnd(open);
				return;
			}
			this.#observedDurable = durable;
			this.#observation = observation;
			this.#observeAttempts = 0;
			this.#observerExhausted = false;
			// Commits may have landed while detached (initial failure backoff or observer `end`): refresh usage
			// for every tracked conversation and retry unresolved spawn times without waiting for a new commit.
			for (const key of this.#keys) {
				this.#dirty.add(key);
				this.#entryDirty.add(key);
			}
			this.#schedule();
		} catch (error) {
			this.#observation = undefined;
			this.#observedDurable = undefined;
			// Expected shutdown (closing harness / stopped controller / aborted context) is silent; an unexpected
			// registration failure is reported and retried with bounded exponential backoff.
			if (this.#stopped || !this.active || open.closing || this.#abortController.signal.aborted) return;
			this.#onError?.(error);
			this.#scheduleObserveRetry(open);
		}
	}

	#handleObservationEnd(open: OpenHarness): void {
		this.#detachObservation();
		if (
			this.#stopped ||
			!this.active ||
			open.closing ||
			this.#open !== open ||
			this.#abortController.signal.aborted
		) {
			return;
		}
		this.#scheduleObserveRetry(open);
	}

	#scheduleObserveRetry(open: OpenHarness): void {
		if (this.#observeTimer !== undefined || this.#stopped || !this.active || open.closing) {
			return;
		}
		if (this.#observeAttempts >= MetricsController.MAX_OBSERVE_RETRIES) {
			this.#observerExhausted = true;
			return;
		}
		const delayMs = 25 * 2 ** this.#observeAttempts;
		this.#observeAttempts++;
		this.#observeTimer = setTimeout(
			() => {
				this.#observeTimer = undefined;
				if (
					this.#stopped ||
					!this.active ||
					this.#open !== open ||
					open.closing ||
					this.#observation !== undefined
				) {
					return;
				}
				this.#attachObservation(open);
			},
			Math.max(this.#coalesceMs, delayMs),
		);
	}

	#detachObservation(): void {
		const observation = this.#observation;
		this.#observation = undefined;
		this.#observedDurable = undefined;
		try {
			observation?.detach();
		} catch {
			// already detached
		}
	}

	/** Synchronous, never awaits, never calls Durable APIs, never throws. */
	#onCommit(publication: CommitPublication): void {
		try {
			if (this.#stopped || !this.active) return;
			let marked = false;
			for (const change of publication.changes) {
				let rawId: unknown;
				let isEntry = false;
				if (change.type === "entry") {
					rawId = change.value.conversationId;
					isEntry = true;
				} else if (change.type === "conversation") {
					rawId = change.value.id;
				} else if ("conversationId" in change) {
					rawId = change.conversationId;
				}
				if (rawId === undefined || rawId === null) continue;
				const key = String(rawId) as ConversationKey;
				if (!this.#keys.has(key)) continue;
				this.#dirty.add(key);
				if (isEntry) this.#entryDirty.add(key);
				marked = true;
			}
			if (marked) this.#schedule();
		} catch {
			// never throw out of Durable's synchronous commit observer
		}
	}

	#schedule(): void {
		const gen = this.#generation;
		if (this.#stopped || !this.active || this.#drainingGen === gen) return;
		if (this.#timer !== undefined) {
			if (this.#timerGen === gen) return;
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		this.#timerGen = gen;
		this.#timer = setTimeout(
			() => {
				this.#timer = undefined;
				this.#timerGen = undefined;
				if (this.#stopped || gen !== this.#generation) return;
				void this.#drainLoop(gen);
			},
			Math.max(0, this.#coalesceMs),
		);
	}

	async #drainLoop(gen: number): Promise<void> {
		if (this.#drainingGen === gen || this.#stopped || !this.active || gen !== this.#generation) return;
		this.#drainingGen = gen;
		try {
			while (
				!this.#stopped &&
				this.active &&
				gen === this.#generation &&
				!this.#abortController.signal.aborted &&
				(this.#allDirty || this.#membershipDirty || this.#dirty.size > 0)
			) {
				const open = this.#open!;
				const durable = open.durable;
				const readCtx = this.#readContext();
				const readSignal = readCtx.abortSignal ?? this.#abortController.signal;
				const wanted = new Set(this.#keys);
				const mainKey = this.#main!;
				const full = this.#allDirty;
				this.#allDirty = false;
				this.#membershipDirty = false;
				const batch = full ? new Set(wanted) : new Set(this.#dirty);
				this.#dirty.clear();
				const spawnBatch = new Set(this.#entryDirty);
				this.#entryDirty.clear();

				const nextCache = new Map<ConversationKey, CircuitMetric>();
				const orderedKeys = [...wanted].sort(compareKeys);
				for (const key of orderedKeys) {
					const prev = this.#cache.get(key);
					if (!batch.has(key) && prev !== undefined) {
						nextCache.set(key, prev);
						continue;
					}

					let tokens = prev?.tokens ?? null;
					try {
						const usage = (await durable.snapshot(UsageDoc, conversationId(key), readCtx)) as
							| UsageState
							| undefined;
						tokens = sumUsageTokens(usage);
					} catch (error) {
						if (this.#stopped || gen !== this.#generation || readSignal.aborted) return;
						// Keep last known tokens; closing harness reads are expected shutdown noise.
						if (!open.closing) this.#onError?.(error);
					}
					if (this.#stopped || gen !== this.#generation || readSignal.aborted) return;

					let spawnTime = prev?.spawnTime ?? null;
					const wantSpawn = spawnTime === null && (prev === undefined || full || spawnBatch.has(key));
					if (wantSpawn) {
						try {
							let floor = this.#scanFloor.get(key);
							for (let pageIndex = 0; pageIndex < SPAWN_SCAN_MAX_PAGES; pageIndex++) {
								if (this.#stopped || gen !== this.#generation || readSignal.aborted) return;
								const found = await readOwnSpawnTime(durable, key, floor, readCtx);
								if (this.#stopped || gen !== this.#generation || readSignal.aborted) return;
								if (found.spawnTime !== null) {
									spawnTime = found.spawnTime;
									this.#scanFloor.delete(key);
									break;
								}
								floor = found.nextFloor;
								this.#scanFloor.set(key, floor);
								if (!found.hasMore) break;
								if (pageIndex === SPAWN_SCAN_MAX_PAGES - 1) {
									// Bounded batch: resume remaining pages in the next drain pass without waiting for a commit.
									this.#dirty.add(key);
									this.#entryDirty.add(key);
								}
							}
						} catch (error) {
							if (this.#stopped || gen !== this.#generation || readSignal.aborted) return;
							if (!open.closing) this.#onError?.(error);
							// Leave spawnTime null and retry on the next entry commit.
						}
					}

					if (prev !== undefined && prev.tokens === tokens && prev.spawnTime === spawnTime) {
						nextCache.set(key, prev);
					} else {
						nextCache.set(key, { conversation: key, tokens, spawnTime });
					}
				}

				if (this.#stopped || gen !== this.#generation) return;
				this.#cache = nextCache;
				const rows = orderedKeys.map((key) => nextCache.get(key)!);
				const snapshot: Snapshot = { main: mainKey, rows };
				if (!sameSnapshot(this.#published, snapshot)) {
					this.#published = snapshot;
					this.#onChange(snapshot);
				}

				if (this.#dirty.size > 0) {
					await new Promise<void>((resolve) => setTimeout(resolve, Math.max(1, this.#coalesceMs)));
				}
			}
		} finally {
			if (this.#drainingGen === gen) this.#drainingGen = undefined;
			if (!this.#stopped && this.active && (this.#allDirty || this.#membershipDirty || this.#dirty.size > 0)) {
				this.#schedule();
			}
		}
	}
}

/** Serves `FollowedMetrics` and the session-access-admitted `SessionCircuitMetrics` on `host`. */
export function serveAgentCircuitMetrics(host: FacetHost<PiRoamPrincipal>): void {
	// No serve-level linger: the local follow lives only while a remote holder reads it, and never keeps a worker idle-awake.
	host.serve(FollowedMetrics, (_params, self) => {
		const source = self.writable<Snapshot | null>(null);
		const harnessRegistry = self.registry(SessionHarness);
		const settingsRegistry = self.registry(SessionSettings);
		self.onLive(async (ctx) => {
			const [harnessWatch, settingsWatch] = await Promise.all([
				harnessRegistry.watch(ctx),
				settingsRegistry.watch(ctx),
			]);
			let open = harnessWatch.value;
			let settings = settingsWatch.value ?? undefined;
			const controller = new MetricsController({
				coalesceMs: 12,
				onChange: (snapshot) => source.set(snapshot),
				...(ctx.abortSignal !== undefined ? { signal: ctx.abortSignal } : {}),
			});
			controller.update(open, settings);

			harnessWatch.start(async (call) => {
				if (call.kind !== "value") return;
				open = call.value;
				controller.update(open, settings);
			});
			settingsWatch.start(async (call) => {
				if (call.kind !== "value") return;
				settings = call.value ?? undefined;
				controller.update(open, settings);
			});

			try {
				await new Promise<void>((resolve) => {
					const signal = ctx.abortSignal;
					if (signal === undefined || signal.aborted) {
						resolve();
						return;
					}
					signal.addEventListener("abort", () => resolve(), { once: true });
				});
			} finally {
				controller.stop();
				await Promise.all([harnessWatch.stop(), settingsWatch.stop()]);
			}
		});
		return { metrics: self.derive([source], ([value]) => value) };
	});

	host.serve(
		SessionCircuitMetrics,
		({ session }, _principal, _admitted, self) => {
			const followed = self.get(FollowedMetrics, { session });
			return { metrics: () => followed.metrics };
		},
		{ admit: admitBySessionAccess(SessionCircuitMetrics), linger: 0 },
	);
}
