import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { createPortal, pageHold, SearchIcon } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { EditingShortcuts } from "./editing-shortcuts.tsx";
import { messages } from "./messages.ts";
import { Navigator } from "./navigator.tsx";
import { conversationNavPlugin } from "./plugin.ts";
import { PromptHistory } from "./prompt-history.tsx";
import { NavigationPreferences } from "./settings.tsx";
import { type TranscriptSurface, watchTranscriptSurfaces } from "./transcript-surface.ts";

export default defineFacet((_host, self) => {
	pageHold(self, NavigationMount);
	composerPart(self, {
		slot: "footer",
		part: conversationNavPlugin.id("prompt-history"),
		component: PromptHistory,
	});
	composerPart(self, {
		slot: "footer",
		part: conversationNavPlugin.id("editing-shortcuts"),
		component: EditingShortcuts,
	});
	self.contribute(Translations, messages.translations);
	preferenceSection(self, {
		name: "conversation-nav",
		title: messages.message("settings"),
		icon: SearchIcon,
		component: NavigationPreferences,
	});
});

type Mount = TranscriptSurface & { readonly key: string };
const elementIds = new WeakMap<Element, number>();
let nextElementId = 1;
function elementId(element: Element): number {
	let id = elementIds.get(element);
	if (id === undefined) {
		id = nextElementId++;
		elementIds.set(element, id);
	}
	return id;
}

/**
 * Mounts one navigator per transcript surface on the page, keyed by session, conversation and surface element —
 * never by session alone, so a session and a subagent pane side by side each get their own scroller. Cleans the
 * surface watcher when unmounted (navigation, Apply).
 */
export function NavigationMount() {
	const [mounts, setMounts] = useState<readonly Mount[]>([]);
	useEffect(() => {
		return watchTranscriptSurfaces((surfaces) => {
			const next: Mount[] = surfaces.map((surface) => ({
				...surface,
				key: `${surface.session}/${surface.conversation}/${elementId(surface.element)}`,
			}));
			setMounts((previous) =>
				previous.length === next.length &&
				previous.every(
					(m, i) =>
						m.key === next[i]?.key &&
						m.element === next[i]?.element &&
						m.session === next[i]?.session &&
						m.conversation === next[i]?.conversation,
				)
					? previous
					: next,
			);
		});
	}, []);
	return (
		<>
			{mounts.map((mount) =>
				createPortal(
					<Navigator
						key={mount.key}
						session={mount.session}
						conversation={mount.conversation}
						root={mount.element}
					/>,
					document.body,
				),
			)}
		</>
	);
}
