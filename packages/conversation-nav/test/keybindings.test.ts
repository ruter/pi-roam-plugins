import assert from "node:assert/strict";
import test from "node:test";
import {
	bindingConflict,
	chordOf,
	displayChord,
	isAlternateSearch,
	isMacPlatform,
	matchesChord,
	validChord,
} from "../keybindings.ts";
import { DEFAULT_BINDINGS, parseSettings } from "../preferences.ts";

const key = (value: string, extra = {}) => ({
	key: value,
	ctrlKey: false,
	altKey: false,
	shiftKey: false,
	metaKey: false,
	...extra,
});

test("recorded shortcut matches exact modifiers, including customized search", () => {
	const event = key("F", { ctrlKey: true, shiftKey: true, code: "KeyF" });
	assert.equal(chordOf(event), "ctrl+shift+f");
	assert.equal(matchesChord("ctrl+shift+f", event), true);
	assert.equal(matchesChord("ctrl+f", event), false);
	assert.equal(displayChord("ctrl+shift+f"), "Ctrl + Shift + F");
	assert.equal(chordOf(key("Control", { ctrlKey: true })), undefined);
});

test("plain typing cannot accidentally become an editing shortcut", () => {
	assert.equal(validChord(key("a")), false);
	assert.equal(validChord(key("A", { shiftKey: true })), false);
	assert.equal(validChord(key("a", { altKey: true })), true);
	assert.equal(validChord(key("F7")), true);
	assert.equal(matchesChord("ctrl+s", key("s", { metaKey: true })), false);
});

test("physical letter codes keep Alt shortcuts stable across keyboard layouts", () => {
	assert.equal(chordOf(key("ß", { altKey: true, code: "KeyS" })), "alt+s");
});

test("Mac uses Control labels while Windows uses Ctrl; actual bindings do not change", () => {
	assert.equal(displayChord("ctrl+s", "MacIntel"), "Control + S");
	assert.equal(displayChord("ctrl+f", "Win32"), "Ctrl + F");
	assert.equal(displayChord("meta+k", "MacIntel"), "Command + K");
	assert.equal(isMacPlatform("MacIntel"), true);
	assert.equal(isMacPlatform("Win32"), false);
});

test("shortcut conflicts are checked across all five bindings and reserved chords", () => {
	const bindings = { ...DEFAULT_BINDINGS, search: "ctrl+shift+k" };
	assert.equal(bindingConflict(bindings, "stash", "ctrl+s"), false);
	assert.equal(bindingConflict(bindings, "line", "ctrl+s"), true);
	assert.equal(bindingConflict(bindings, "stash", "ctrl+shift+k"), true);
	assert.equal(bindingConflict(bindings, "stash", "alt+s"), false);
	// The fixed alternate search shortcut Alt+K is reserved.
	assert.equal(bindingConflict(bindings, "line", "alt+k"), true);
	assert.equal(bindingConflict(bindings, "search", "alt+k"), true);
});

test("Alt+K alternate search excludes Shift and other modifiers", () => {
	assert.equal(
		isAlternateSearch({ altKey: true, code: "KeyK", ctrlKey: false, metaKey: false, shiftKey: false }),
		true,
	);
	assert.equal(
		isAlternateSearch({ altKey: true, code: "KeyK", ctrlKey: false, metaKey: false, shiftKey: true }),
		false,
	);
	assert.equal(
		isAlternateSearch({ altKey: true, code: "KeyK", ctrlKey: true, metaKey: false, shiftKey: false }),
		false,
	);
	assert.equal(
		isAlternateSearch({ altKey: false, code: "KeyK", ctrlKey: false, metaKey: false, shiftKey: false }),
		false,
	);
	assert.equal(
		isAlternateSearch({ altKey: true, code: "KeyJ", ctrlKey: false, metaKey: false, shiftKey: false }),
		false,
	);
});

test("window limits accept whole numbers 3..120 with maximum >= minimum", () => {
	assert.deepEqual(parseSettings("3", "120"), { minimum: 3, maximum: 120 });
	assert.deepEqual(parseSettings("10", "10"), { minimum: 10, maximum: 10 });
	assert.equal(parseSettings("2", "40"), undefined);
	assert.equal(parseSettings("10", "121"), undefined);
	assert.equal(parseSettings("40", "20"), undefined);
	assert.equal(parseSettings("1.5", "20"), undefined);
	assert.equal(parseSettings("abc", "20"), undefined);
});
