import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, until, withTicks } from "@earendil-works/pi-roam/v1";
import { ConversationChoice, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	builtInPlugin,
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { SessionBindings } from "../contract.ts";
import { defaultProfiles } from "../profile.ts";

// Test server and worker in temporary storage, never the live Pi. No model credentials needed.
test("first request, switch, stale update, persistence and reset on a real Pi harness", async () => {
	const server = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [".", builtInPlugin("subagents")], settings: "agent thing" }, ctx);
		try {
			const client = await server.client(await owner(server, ctx), ctx);
			const session = h.session,
				conversation = ROOT_MAIN;
			const visitor = await server.client(
				await person(server, { name: "Reader", in: [h.workspace], role: "viewer" }, ctx),
				ctx,
			);
			const their = await visitor.get(SessionBindings, { session }, ctx);
			assert.equal(withTicks(their, "edit"), undefined);
			their.release();
			const ref = await client.get(SessionBindings, { session }, ctx);
			const choice = await client.get(ConversationChoice, { session, conversation }, ctx);
			try {
				const write = withTicks(ref, "edit");
				assert.ok(write);
				const baseline = choice.model.value;
				const architect = defaultProfiles.find((p) => p.id === "architect")!;
				const developer = defaultProfiles.find((p) => p.id === "developer")!;
				const first = { profile: architect, baseline, conversation, revision: 0 };
				await write.switchProfile(first, ctx);
				await until(ref.bindings, (items) => items[0]?.revision === 1, ctx);
				h.respond([fauxAssistantMessage("ok"), fauxAssistantMessage("ok")]);
				await h.ask("begin", ctx);
				assert.ok(
					h.sections().get("agent_profile")?.includes(architect.rolePrompt),
					`Missing role: ${[...h.sections().keys()]} ${JSON.stringify(h.errors).slice(0, 600)}`,
				);
				await assert.rejects(write.switchProfile(first, ctx));
				assert.ok(baseline);
				const nextModel = { ...baseline, model: ids.model("faux-thinking"), thinking: "high" } as const;
				const change = { ...first, revision: 1, profile: developer, model: nextModel };
				await assert.rejects(
					write.switchProfile({ ...change, profile: { ...developer, rolePrompt: "not in directory" } }, ctx),
				);
				await write.switchProfile(change, ctx);
				assert.deepEqual(choice.model.value, nextModel);
				await h.restart(ctx);
				h.respond([fauxAssistantMessage("done"), fauxAssistantMessage("done")]);
				await h.ask("develop", ctx);
				assert.ok(h.sections().get("agent_profile")?.includes(developer.rolePrompt));
				assert.ok(!h.sections().get("agent_profile")?.includes(architect.rolePrompt));
				await write.switchProfile({ ...change, profile: null, revision: 2, model: baseline }, ctx);
				await h.ask("normal", ctx);
				assert.ok(!h.sections().get("agent_profile")?.includes(developer.rolePrompt));
				assert.equal(ref.bindings.value[0]?.history.length, 3);
				assert.deepEqual(choice.model.value, baseline);
				assert.match(h.sections().get("subagent_profiles") ?? "", /reviewer/);
				const code = `const args=await tools.ruter__agent_profiles__profiles__resolve({id:"developer",task:"verify"});return await tools.pi__subagents__tools__spawn({...args,once:true});`;
				h.respond([
					fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage("subagent-result"),
					fauxAssistantMessage("finished"),
				]);
				await h.ask("delegate", ctx);
				assert.match(h.results().at(-1)?.text ?? "", /subagent-result/);
			} finally {
				choice.release();
				ref.release();
			}
		} finally {
			await h.close(ctx);
		}
	} finally {
		await server.close(ctx);
	}
});
