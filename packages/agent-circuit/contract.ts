// The plugin's public wire contract (`./contract`): data only, importable by any host or other plugin.

import { arr, EpochMs, int, nul, obj, Session, SessionId, type Static, union } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { agentCircuitPlugin } from "./plugin.ts";

/** Token spend and first own-entry time of one conversation on the session's main bus. */
export const CircuitMetric = obj({
	conversation: ConversationKey,
	tokens: union([int({ min: 0 }), nul()]),
	spawnTime: union([EpochMs, nul()]),
});
export type CircuitMetric = Static<typeof CircuitMetric>;

/** One live metrics frame for a session: its current main key and every tracked conversation's row. */
export const CircuitSnapshot = obj({
	main: ConversationKey,
	rows: arr(CircuitMetric),
});
export type CircuitSnapshot = Static<typeof CircuitSnapshot>;

export const MetricsState = union([CircuitSnapshot, nul()]);
export type MetricsState = Static<typeof MetricsState>;

/**
 * Per-session worker metrics (`ruter.agent-circuit.session-metrics`), on the session's own worker. Held only while
 * a pane reads it (`linger: false`); admitted from the caller's live session access.
 */
export const SessionCircuitMetrics = agentCircuitPlugin.remote(
	"session-metrics",
	{
		version: 1,
		params: { session: SessionId },
		hostAddress: ({ session }) => Session({ session }),
		admission: obj({}),
		state: { metrics: MetricsState },
		ticks: { read: { gives: ["metrics"] } },
	},
	{ linger: false },
);
