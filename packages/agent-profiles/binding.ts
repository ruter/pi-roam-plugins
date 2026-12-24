import { type Context, type SessionId, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import type { useHost } from "@earendil-works/pi-roam/v1/web";
import { SessionBindings } from "./contract.ts";
import type { Translate } from "./messages.ts";
import type { Profile } from "./profile.ts";

/** First send is handed to Pi only after this call commits, never on an unbound fallback. */
export async function bind(
	host: ReturnType<typeof useHost>,
	session: SessionId,
	profile: Profile,
	baseline: ModelChoice | null,
	ctx: Context,
	t: Translate,
): Promise<void> {
	const ref = await host.get(SessionBindings, { session }, ctx);
	try {
		const edit = withTicks(ref, "edit");
		if (!edit) throw new Error(t("chromeNoBindPermission"));
		await edit.switchProfile({ conversation: ROOT_MAIN, profile, baseline, revision: 0 }, ctx);
	} finally {
		ref.release();
	}
}
