type KeyEvent = Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"> & { code?: string };
const MODIFIERS = new Set(["Control", "Alt", "Shift", "Meta", "AltGraph"]);

export function chordOf(event: KeyEvent): string | undefined {
	if (MODIFIERS.has(event.key)) return;
	const key = /^Key[A-Z]$/.test(event.code ?? "")
		? event.code!.slice(3).toLowerCase()
		: /^Digit[0-9]$/.test(event.code ?? "")
			? event.code!.slice(5)
			: event.key === " "
				? "space"
				: event.key.toLowerCase();
	return [event.ctrlKey && "ctrl", event.altKey && "alt", event.shiftKey && "shift", event.metaKey && "meta", key]
		.filter(Boolean)
		.join("+");
}

export function validChord(event: KeyEvent): boolean {
	return Boolean(chordOf(event)) && (event.ctrlKey || event.altKey || event.metaKey || /^F\d{1,2}$/i.test(event.key));
}

export function matchesChord(binding: string, event: KeyEvent): boolean {
	return Boolean(binding) && binding === chordOf(event);
}

export function isMacPlatform(platform?: string): boolean {
	const current = platform ?? (typeof window === "undefined" ? "" : navigator.platform || navigator.userAgent);
	return /Mac|iPhone|iPad/i.test(current);
}

export function displayChord(binding: string, platform?: string): string {
	const mac = isMacPlatform(platform);
	return binding
		.split("+")
		.map(
			(part) =>
				({
					ctrl: mac ? "Control" : "Ctrl",
					alt: mac ? "Option" : "Alt",
					shift: "Shift",
					meta: mac ? "Command" : "Win",
					space: "Space",
				})[part] ?? (part.length === 1 ? part.toUpperCase() : part),
		)
		.join(" + ");
}

/** Chords fixed by the plugin besides the customizable search key; the settings refuse assigning them. */
export const RESERVED_CHORDS: readonly string[] = ["alt+k"];

/** The fixed alternate search shortcut: Alt+K with no other modifier (Shift+Alt+K is not the shortcut). */
export function isAlternateSearch(
	event: Pick<KeyEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "code">,
): boolean {
	return Boolean(event.altKey && event.code === "KeyK" && !event.ctrlKey && !event.metaKey && !event.shiftKey);
}

/** Whether `chord` is already assigned to another action (a binding of another key, or a reserved fixed chord). */
export function bindingConflict(bindings: Record<string, string>, editing: string, chord: string): boolean {
	if (RESERVED_CHORDS.includes(chord)) return true;
	return Object.entries(bindings).some(([name, value]) => name !== editing && value === chord);
}
