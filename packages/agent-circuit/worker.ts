import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveAgentCircuitMetrics } from "./metrics-worker.ts";

export default defineFacet((host) => {
	serveAgentCircuitMetrics(host);
});
