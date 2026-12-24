import { Heading } from "@earendil-works/elanor-react";
import {
	awaitWithContext,
	type Context,
	type Host,
	hostLanguage,
	mayMake,
	type SessionId,
	sessionOf,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CodingApp, messages as coding } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { FIRST_DEFAULTS, type LocationChoice, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	PiMark,
	useHost,
	useLinks,
	useMessages,
	usePageView,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { StartComposerProps } from "@earendil-works/pi-roam/v1/web/coding";
import {
	firstOffered,
	ModelCommands,
	ModelPicker,
	useModelNotice,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { FirstLogin, MakeDefaultCommand, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	Composer,
	type ComposerHandle,
	type ComposerProps,
	TranscriptColumn,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { bind } from "./binding.ts";
import { messages } from "./messages.ts";
import { ProfilePicker, useProfiles } from "./picker.tsx";
import { sameProfile } from "./policy.ts";
import { applyModel, defaultMain, type Profile } from "./profile.ts";
import styles from "./start-view.module.css";
import { NoAccess, StartWhere } from "./start-where.tsx";

type SessionOptions = {
	host: Host;
	workspace: WorkspaceId;
	model: ModelChoice;
	baseline: ModelChoice | null;
	profile: Profile | null;
	location?: LocationChoice;
	keepPrivate?: boolean;
	nameFromFirstMessage?: boolean;
};

/** Compensate only for an untouched, newly made session. Never delete user data. */
async function archiveUnused(host: Host, workspace: WorkspaceId, session: SessionId, ctx: Context) {
	const made = await host.get(Workspace, { workspace: session }, ctx);
	try {
		const facts = made.activity?.value;
		if (!facts || facts.attention !== "none" || facts.summary !== null || made.info.value.parent !== workspace)
			return false;
		const parent = await host.get(Workspace, { workspace }, ctx);
		try {
			if (!parent.archiveWorkspace || made.activity.value.summary !== null) return false;
			await parent.archiveWorkspace({ workspace: session, archived: true }, ctx);
			return true;
		} finally {
			parent.release();
		}
	} finally {
		made.release();
	}
}

/** Both the start screen and the session picker must finish binding before handing the session to anyone. */
export async function newSession(options: SessionOptions, ctx: Context): Promise<SessionId> {
	const { host, workspace, profile, baseline, model, location } = options;
	const t = messages.reading(hostLanguage(host).read);
	const parent = await host.get(Workspace, { workspace }, ctx);
	let session: SessionId;
	try {
		if (!parent.makeWorkspace || !parent.makes || !mayMake(parent.makes.value, SessionWorkspace))
			throw new Error(t("chromeCannotStart"));
		const made = await parent.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				name: t("chromeNewSession"),
				input: {
					model,
					nameFromFirstMessage: options.nameFromFirstMessage ?? true,
					// Never force sharing: the server may know a nearer, private default.
					...(options.keepPrivate ? { shared: false } : {}),
					...(location ? { location } : {}),
				},
			},
			ctx,
		);
		session = sessionOf(made.workspace);
	} finally {
		parent.release();
	}
	if (profile) {
		try {
			await bind(host, session, profile, baseline, ctx, t);
		} catch (error) {
			// Creation and binding are distinct RPCs. Never send or silently fall back to an unbound role.
			const reason = error instanceof Error ? error.message : t("chromeCheckPermissions");
			const archived = await archiveUnused(host, workspace, session, ctx).catch(() => false);
			throw new Error(t(archived ? "chromeBindArchived" : "chromeBindFailed", reason), {
				cause: error,
			});
		}
	}
	return session;
}

type Picks = {
	workspace: WorkspaceId;
	location?: LocationChoice;
	model?: ModelChoice;
	// undefined follows this workspace’s default. null explicitly opts out for this draft.
	role?: { profile: Profile; baseline: ModelChoice | null } | null;
};

type Request = { error: string } | { options: SessionOptions };

/** A send during initial loading waits for the same selection. Closing or changing it returns the draft. */
function useStartSend(
	picks: Picks,
	request: Request | undefined,
	started: (id: SessionId) => void,
): ComposerProps["send"] {
	const { t } = useMessages(messages);
	const pending = useRef(new Map<(next?: Request) => void, Picks>());
	const mounted = useRef(false);
	useLayoutEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			for (const wake of pending.current.keys()) wake();
		};
	}, []);
	useLayoutEffect(() => {
		for (const [wake, original] of pending.current) {
			if (original !== picks) wake({ error: t("chromeSettingsChanged") });
			else if (request) wake(request);
		}
	}, [request, picks, t]);
	return async (_parts, _how, ctx, handOver) => {
		if (!handOver) throw new Error(t("chromeNoHandover"));
		let ready = request;
		if (!ready && mounted.current) {
			const next = Promise.withResolvers<Request | undefined>();
			pending.current.set(next.resolve, picks);
			try {
				ready = await awaitWithContext(next.promise, ctx);
			} finally {
				pending.current.delete(next.resolve);
			}
		}
		if (!ready || !mounted.current) throw new Error(t("chromeStartClosed"));
		if ("error" in ready) throw new Error(ready.error);
		const session = await newSession(ready.options, ctx);
		handOver(session);
		if (mounted.current) started(session);
	};
}

export function StartWithProfile(props: StartComposerProps) {
	return <Start key={props.place} {...props} />;
}

function Start({ place, onStarted }: StartComposerProps) {
	const { t: hostText } = useMessages(coding);
	const { t } = useMessages(messages);
	const host = useHost();
	const links = useLinks();
	const page = usePageView();
	const root =
		page.kind === "app" && page.app.id === CodingApp ? (page.root ?? page.path[0]?.workspace ?? place) : place;
	const [picks, set] = useState<Picks>({ workspace: place });
	const { workspace } = picks;
	const catalog = useProfiles(workspace);
	const parent = useWorkspace(workspace, ["info", "makes"]);
	const nearest = useNearestDefaults(workspace);
	const offered = useSessionModels(workspace, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const defaults = nearest.kind === "ready" ? (nearest.defaults ?? FIRST_DEFAULTS) : undefined;
	const baselineModel = defaults?.model ?? firstOffered(models);
	const auto = picks.role === undefined ? defaultMain(catalog.profiles, catalog.defaultId) : undefined;
	const role = picks.role ?? (auto ? { profile: auto, baseline: baselineModel } : undefined);
	let model = picks.model ?? baselineModel;
	let presetError: string | undefined;
	if (auto && !picks.model && models && defaults) {
		try {
			model = applyModel(auto, baselineModel, models, t);
		} catch (e) {
			presetError = e instanceof Error ? e.message : t("chromeDefaultUnavailable");
		}
	}
	const modelNotice = useModelNotice(models, model);
	const location = picks.location ?? defaults?.location;
	const info = parent.kind === "ready" ? parent.held.data.info : undefined;
	const denied =
		parent.kind === "unavailable" ||
		(parent.kind === "ready" && (!mayMake(parent.held.data.makes, SessionWorkspace) || !parent.held.can.make));
	const failure = [parent, nearest, offered].find((answer) => answer.kind === "failed");
	const error =
		failure?.error ?? (offered.kind === "unavailable" ? offered.why : undefined) ?? catalog.failure ?? presetError;
	const ready = parent.kind === "ready" && defaults !== undefined && models !== undefined && !catalog.loading;
	const request = (): Request | undefined => {
		if (denied) return { error: t("chromeCannotStart") };
		if (error) return { error };
		if (!ready) return undefined;
		if (role && !catalog.profiles.some((p) => sameProfile(p, role.profile))) return { error: t("chromeRoleChanged") };
		if (!model || modelNotice) return { error: modelNotice ?? t("chooseModel") };
		return {
			options: {
				host,
				workspace,
				model,
				baseline: role ? role.baseline : model,
				profile: role?.profile ?? null,
				location: picks.location,
				keepPrivate: !defaults.shared,
			},
		};
	};
	const send = useStartSend(
		picks,
		request(),
		onStarted ?? ((session) => links.open({ kind: "workspace", workspace: session })),
	);
	const composer = useRef<ComposerHandle>(null);
	const where = useMemo(() => ({ workspace }), [workspace]);
	const choosePlace = (workspace: WorkspaceId) => set({ workspace });
	const chooseModel = (model: ModelChoice) => set({ ...picks, model });
	const chooseProfile = (profile: Profile | null) => {
		const baseline = role ? role.baseline : model;
		if (!profile) {
			set({ ...picks, model: baseline ?? undefined, role: null });
			return;
		}
		if (!ready) throw new Error(error ?? t("chromeSettingsLoading"));
		set({ ...picks, model: applyModel(profile, model, models, t) ?? undefined, role: { profile, baseline } });
	};
	if (denied) return <NoAccess root={root} workspace={workspace} onPick={choosePlace} />;
	return (
		<AttachDrop to={composer}>
			<TranscriptColumn>
				<div className={styles.start} data-coding-start-composer={place}>
					<ModelCommands models={models} value={model} onChange={chooseModel} />
					<MakeDefaultCommand workspace={workspace} models={models} value={model} />
					<div className={styles.heading}>
						<PiMark size={52} />
						<Heading level={2}>{hostText("whatToDo")}</Heading>
						<StartWhere
							root={root}
							workspace={workspace}
							info={info}
							onPick={choosePlace}
							preset={defaults?.location}
							choice={picks.location}
							onLocation={(location) => set({ ...picks, location })}
							onFolder={(location) =>
								set(workspace === root ? { ...picks, location } : { workspace: root, location })
							}
						/>
						<ErrorLine text={error ?? modelNotice} />
					</div>
					{ready && !model ? <FirstLogin workspace={workspace} /> : null}
					<Composer
						draft={`start/${place}`}
						ref={composer}
						where={where}
						send={send}
						location={location?.kind === "folder" ? location.location : location === undefined ? undefined : null}
						footer={
							<>
								<ProfilePicker
									key={workspace}
									workspace={workspace}
									value={role?.profile ?? null}
									onChange={chooseProfile}
									model={model}
								/>
								<ModelPicker
									variant="ghost"
									addProvidersAt={workspace}
									models={models}
									value={model}
									onChange={chooseModel}
								/>
							</>
						}
					/>
				</div>
			</TranscriptColumn>
		</AttachDrop>
	);
}
