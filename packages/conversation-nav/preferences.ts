// The plugin's personal preferences, stored and served by Pi Roam's preferences plugin.

import { bool, int, obj, str } from "@earendil-works/pi-roam/v1";
import { conversationNavPlugin } from "./plugin.ts";

export type NavigationSettings = { minimum: number; maximum: number };
export const DEFAULT_SETTINGS: NavigationSettings = { minimum: 10, maximum: 40 };
export const SETTINGS_MIN = 3;
export const SETTINGS_MAX = 120;

export type EditingBindings = { stash: string; line: string; word: string; yank: string; search: string };
export const DEFAULT_BINDINGS: EditingBindings = {
	stash: "ctrl+s",
	line: "ctrl+u",
	word: "ctrl+w",
	yank: "ctrl+y",
	search: "ctrl+f",
};
export const BINDING_KEYS = ["stash", "line", "word", "yank", "search"] as const;

export const EditingBindingsPreference = conversationNavPlugin.preference<EditingBindings>("editing-bindings", {
	version: 1,
	schema: obj({
		stash: str({ max: 80 }),
		line: str({ max: 80 }),
		word: str({ max: 80 }),
		yank: str({ max: 80 }),
		search: str({ max: 80 }),
	}),
	default: DEFAULT_BINDINGS,
});

export const NavigationPreference = conversationNavPlugin.preference<NavigationSettings>("navigation", {
	version: 1,
	schema: obj({
		minimum: int({ min: SETTINGS_MIN, max: SETTINGS_MAX }),
		maximum: int({ min: SETTINGS_MIN, max: SETTINGS_MAX }),
	}),
	default: DEFAULT_SETTINGS,
});

export const PromptHistoryPreference = conversationNavPlugin.preference<boolean>("prompt-history", {
	version: 1,
	schema: bool(),
	default: true,
});

/** The settings a form's text fields make, or `undefined` when they break the limits (whole numbers 3..120, max >= min). */
export function parseSettings(minimum: string, maximum: string): NavigationSettings | undefined {
	const min = Number(minimum);
	const max = Number(maximum);
	if (!Number.isInteger(min) || !Number.isInteger(max) || min < SETTINGS_MIN || max > SETTINGS_MAX || max < min)
		return undefined;
	return { minimum: min, maximum: max };
}
