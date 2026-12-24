import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, PluginTexts } from "@earendil-works/pi-roam/v1/web";
import { StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import { profilesPlugin } from "./plugin.ts";
import { SessionBar } from "./session-bar.tsx";
import { registerSettings } from "./settings.tsx";
import { StartWithProfile } from "./start.tsx";

export default defineFacet((_host, self) => {
	registerSettings(self);
	self.contribute(PluginTexts, [
		{
			locale: "zh-Hans",
			plugins: {
				[profilesPlugin.name]: {
					description: "为对话和子 Agent 预设角色指令、模型、思考级别与切换策略。",
				},
			},
		},
	]);
	self.contribute(Components, [
		componentOf(StartComposer, StartWithProfile, { replaces: true }),
		componentOf(SubagentsBar, SessionBar, { replaces: true }),
	]);
});
