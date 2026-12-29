import { plugin } from "@earendil-works/pi-roam/v1/web";

const circuitWeb = plugin("ruter.agent-circuit");

/** The Agent Circuit side entry's token (no piece of its own in the address). */
export const CircuitPaneToken = circuitWeb.sidePart<undefined>("pane");
