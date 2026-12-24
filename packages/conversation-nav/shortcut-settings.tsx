import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useRef, useState } from "react";
import { Icon } from "./icons.tsx";
import { bindingConflict, chordOf, displayChord, isMacPlatform, validChord } from "./keybindings.ts";
import { messages } from "./messages.ts";
import styles from "./navigator.module.css";
import { DEFAULT_BINDINGS, type EditingBindings, EditingBindingsPreference } from "./preferences.ts";

export function ShortcutSettings() {
	const { t } = useMessages(messages);
	const [bindings, setBindings] = usePreference(EditingBindingsPreference);
	const [editing, setEditing] = useState<keyof EditingBindings>();
	const [candidate, setCandidate] = useState("");
	const [invalid, setInvalid] = useState<"duplicate" | "modifier" | undefined>();
	const recorder = useRef<HTMLInputElement>(null);
	const action = useAction();
	const rows = [
		{ id: "stash", title: t("stashCommand") },
		{ id: "line", title: t("deleteLineCommand") },
		{ id: "word", title: t("deleteWordCommand") },
		{ id: "yank", title: t("yankCommand") },
		{ id: "search", title: t("searchCommand") },
	] as const;
	function save() {
		if (!editing || !candidate || invalid) return;
		if (bindingConflict(bindings, editing, candidate)) {
			setInvalid("duplicate");
			return;
		}
		const next = { ...bindings, [editing]: candidate };
		void action.run(async (ctx) => {
			await setBindings(next, ctx);
			setEditing(undefined);
		});
	}
	return (
		<section className={styles.shortcutSettings}>
			<h3>{t("editingTitle")}</h3>
			<p>{t("editingHint")}</p>
			{rows.map((row) => (
				<div key={row.id} className={styles.shortcutRow}>
					<span>{row.title}</span>
					{editing === row.id ? (
						<div className={styles.shortcutRecorder}>
							<input
								ref={recorder}
								readOnly
								aria-label={t("recordKeys")}
								placeholder={t("recordKeys")}
								value={candidate ? displayChord(candidate) : ""}
								onKeyDown={(event) => {
									event.preventDefault();
									event.stopPropagation();
									if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
									if (event.key === "Escape") {
										setEditing(undefined);
										return;
									}
									if (
										event.key === "Enter" &&
										!event.ctrlKey &&
										!event.altKey &&
										!event.metaKey &&
										!event.shiftKey
									) {
										save();
										return;
									}
									const chord = chordOf(event.nativeEvent);
									if (!chord) return;
									if (!validChord(event.nativeEvent)) {
										setInvalid("modifier");
										return;
									}
									setCandidate(chord);
									setInvalid(bindingConflict(bindings, row.id, chord) ? "duplicate" : undefined);
								}}
							/>
							<button type="button" disabled={action.pending || !candidate || Boolean(invalid)} onClick={save}>
								{t("saveKey")}
							</button>
							<button type="button" onClick={() => setEditing(undefined)}>
								{t("cancel")}
							</button>
						</div>
					) : (
						<>
							<kbd>{displayChord(bindings[row.id]) || t("noKey")}</kbd>
							<button
								type="button"
								disabled={action.pending}
								onClick={() => {
									setEditing(row.id);
									setCandidate("");
									setInvalid(undefined);
									requestAnimationFrame(() => recorder.current?.focus());
								}}
							>
								{t("changeKey")}
							</button>
						</>
					)}
				</div>
			))}
			{invalid && editing && (
				<p role="alert" className={styles.settingsHint}>
					{t(invalid === "duplicate" ? "duplicateKey" : "requireModifier")}
				</p>
			)}
			<ErrorLine text={action.error} />
			<button
				type="button"
				className={`${styles.resetButton} ${styles.shortcutResetButton}`}
				disabled={action.pending}
				onClick={() => {
					void action.run(async (ctx) => {
						await setBindings(DEFAULT_BINDINGS, ctx);
						setEditing(undefined);
					});
				}}
			>
				<Icon name="reset" />
				{t("resetKeys")}
			</button>
			{!isMacPlatform() && <p className={styles.settingsHint}>{t("browserKeysWarning")}</p>}
		</section>
	);
}
