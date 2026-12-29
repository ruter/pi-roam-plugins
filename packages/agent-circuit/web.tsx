import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, MemoryIcon, PluginTexts } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { CircuitCommands, CircuitHeaderButton, CircuitPane, OpenCircuit } from "./circuit-pane.tsx";
import { messages } from "./messages.ts";
import { CircuitPaneToken } from "./pane-token.ts";
import { agentCircuitPlugin } from "./plugin.ts";

export { OpenCircuit };

export default defineFacet((_host, self) => {
	command(self, OpenCircuit);
	self.contribute(SessionParts, [
		sidePart({
			token: CircuitPaneToken,
			title: messages.message("paneTitle"),
			icon: MemoryIcon,
			component: CircuitPane,
			placement: "beside",
			tabs: "one",
			opens: "menu",
			keepMounted: false,
			commands: CircuitCommands,
		}),
		{
			slot: "header",
			part: agentCircuitPlugin.id("circuit-header"),
			component: CircuitHeaderButton,
		},
	]);
	self.contribute(Translations, messages.translations);
	self.contribute(PluginTexts, [
		{
			locale: "zh-Hans",
			plugins: {
				[agentCircuitPlugin.name]: {
					title: "Agent 电路图",
					description: "以纵向电路蓝图 / PCB 总线原理图展示会话的主 Agent、子 Agent、Token 用量与实时状态。",
				},
			},
		},
	]);
});
