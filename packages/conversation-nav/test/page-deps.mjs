// Page stand-ins' jsdom and Testing Library belong to this repository's node_modules, even when Pi Roam itself
// is resolved through a junction outside the repository (see external-sdk.mjs).
import { registerHooks } from "node:module";

const dependencies = new Set(["jsdom", "@testing-library/dom", "@testing-library/user-event"]);
registerHooks({
	resolve(id, context, next) {
		return next(id, dependencies.has(id) ? { ...context, parentURL: import.meta.url } : context);
	},
});
