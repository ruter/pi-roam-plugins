import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useId, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./navigator.module.css";
import { DEFAULT_SETTINGS, NavigationPreference, PromptHistoryPreference, parseSettings } from "./preferences.ts";
import { ShortcutSettings } from "./shortcut-settings.tsx";

export function GeneralSettings() {
	const { t } = useMessages(messages);
	const [settings, setSettings] = usePreference(NavigationPreference);
	const [recall, setRecall] = usePreference(PromptHistoryPreference);
	const [minimum, setMinimum] = useState(String(settings.minimum));
	const [maximum, setMaximum] = useState(String(settings.maximum));
	const [invalid, setInvalid] = useState(false);
	const [saved, setSaved] = useState(false);
	const action = useAction();
	const id = useId();
	useEffect(() => {
		setMinimum(String(settings.minimum));
		setMaximum(String(settings.maximum));
	}, [settings.minimum, settings.maximum]);
	const changed = minimum !== String(settings.minimum) || maximum !== String(settings.maximum);
	return (
		<form
			className={styles.settings}
			onSubmit={(e) => {
				e.preventDefault();
				const next = parseSettings(minimum, maximum);
				if (!next) {
					setInvalid(true);
					return;
				}
				setInvalid(false);
				void action.run(async (ctx) => {
					await setSettings(next, ctx);
					setSaved(true);
				});
			}}
		>
			<div className={styles.historySetting}>
				<label htmlFor={`${id}-recall`}>
					<span>{t("historyToggle")}</span>
					<small>{t("historyToggleHint")}</small>
				</label>
				<input
					id={`${id}-recall`}
					type="checkbox"
					role="switch"
					aria-checked={recall}
					checked={recall}
					disabled={action.pending}
					onChange={(e) => {
						const value = e.target.checked;
						void action.run((ctx) => setRecall(value, ctx));
					}}
				/>
			</div>

			<h3>{t("windowTitle")}</h3>
			<p>{t("windowDescription")}</p>
			<div className={styles.settingsFields}>
				<label htmlFor={`${id}-min`}>
					<span>{t("minimum")}</span>
					<input
						id={`${id}-min`}
						type="number"
						min={3}
						max={120}
						step={1}
						required
						value={minimum}
						onChange={(e) => {
							setMinimum(e.target.value);
							setSaved(false);
						}}
					/>
				</label>
				<label htmlFor={`${id}-max`}>
					<span>{t("maximum")}</span>
					<input
						id={`${id}-max`}
						type="number"
						min={3}
						max={120}
						step={1}
						required
						value={maximum}
						onChange={(e) => {
							setMaximum(e.target.value);
							setSaved(false);
						}}
					/>
				</label>
			</div>
			<p className={styles.settingsHint}>{t("windowHint")}</p>
			{invalid && (
				<p className={styles.error} role="alert">
					{t("invalidLimits")}
				</p>
			)}
			<ErrorLine text={action.error} />
			<div className={styles.settingsActions}>
				<button
					type="button"
					className={styles.resetButton}
					onClick={() => {
						setMinimum(String(DEFAULT_SETTINGS.minimum));
						setMaximum(String(DEFAULT_SETTINGS.maximum));
						setSaved(false);
					}}
				>
					{t("reset")}
				</button>
				<output>{saved && !changed ? t("saved") : ""}</output>
				<button type="submit" className={styles.saveButton} disabled={action.pending || !changed}>
					{action.pending ? t("saving") : changed ? t("save") : t("saved")}
				</button>
			</div>
			<p className={styles.settingsHint}>{t("settingsHint")}</p>
			<ShortcutSettings />
		</form>
	);
}

export function SettingsEditor() {
	return <GeneralSettings />;
}

/** The section in the account's Preferences modal route (`preferenceSection`). */
export function NavigationPreferences() {
	return (
		<div className={styles.scope}>
			<GeneralSettings />
		</div>
	);
}
