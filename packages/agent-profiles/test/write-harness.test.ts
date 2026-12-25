import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { ProfilesKind, SessionBindings } from "../contract.ts";
import { defaultProfiles } from "../profile.ts";

type Harness = Awaited<ReturnType<typeof testHarness>>;

function outputJson(text: string): unknown {
	const marker = "Output:\n";
	const index = text.lastIndexOf(marker);
	assert.ok(index >= 0, `missing script output: ${text.slice(0, 500)}`);
	return JSON.parse(text.slice(index + marker.length).trim());
}

async function runCode(h: Harness, script: string) {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code: script })], { stopReason: "toolUse" }),
		fauxAssistantMessage("done"),
	]);
	await h.ask("run code", ctx);
	const result = h.results().at(-1);
	assert.ok(result, "missing codemode result");
	return result;
}

async function waitFor(h: Harness, script: string, expected: string) {
	let last = "";
	for (let i = 0; i < 40; i++) {
		const result = await runCode(h, script);
		last = result.text;
		if (!result.isError && last.includes(expected)) return result;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.fail(`timed out waiting for ${expected}; last result: ${last}`);
}

test("real worker: writes need admin, CRUD and disabled discovery work, snapshots survive, nearest list and revocation are enforced", async () => {
	const server = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [".", builtInPlugin("subagents")], settings: "agent thing" }, ctx);
		try {
			const by = await owner(server, ctx);
			const things = await thingsStore(server.host, ctx);
			const pi = things.pi;
			const catalogThing = (await things.placesIn(pi, ctx)).find((r) => r.kind === ProfilesKind.name)!.thing;
			const client = await server.client(by, ctx);
			const ws = await client.get(Workspace, { workspace: pi }, ctx);
			const share = withTicks(ws, "share");
			assert.ok(share, "owner must have Share on Pi");
			try {
				// Default own-session agents get use/read from the catalog above, but not edit (agents need admin).
				const initial = await runCode(
					h,
					`const p = tools.ruter__agent_profiles__profiles;
					 const list = await p.list({});
					 let disabled = "accepted";
					 try { await p.list({ includeDisabled: true }); } catch (e) { disabled = "rejected"; }
					 return JSON.stringify({ tools: Object.keys(p), count: list.profiles.length, disabled });`,
				);
				assert.equal(initial.isError, false, initial.text);
				assert.ok(!initial.text.includes("create"));
				assert.match(initial.text, /"disabled":"rejected"/);

				// Bind the original architect snapshot before editing the catalog.
				const architect = defaultProfiles.find((p) => p.id === "architect")!;
				const bindings = await client.get(SessionBindings, { session: h.session }, ctx);
				const bind = withTicks(bindings, "edit");
				assert.ok(bind);
				try {
					await bind.switchProfile(
						{ conversation: ROOT_MAIN, profile: architect, baseline: null, revision: 0 },
						ctx,
					);
				} finally {
					bindings.release();
				}

				// Set the list default as a person editor; agent writes must preserve it until developer is removed.
				const defaultRef = await client.get(ProfilesKind.contract, { workspace: pi, thing: catalogThing }, ctx);
				try {
					const edit = withTicks(defaultRef, "edit");
					assert.ok(edit);
					await edit.setProfiles(
						{
							profiles: edit.profiles.value,
							defaultId: "developer",
							expectedDefaultId: edit.defaultId.value,
						},
						ctx,
					);
				} finally {
					defaultRef.release();
				}

				// Grant Admin on the catalog thing through the documented Workspace Share API.
				await share.setRole(
					{ party: { kind: "agent", session: h.session }, role: "admin", thing: catalogThing },
					ctx,
				);
				await waitFor(
					h,
					`return String(Object.keys(tools.ruter__agent_profiles__profiles).includes("create"));`,
					"true",
				);

				const crud = await runCode(
					h,
					`const p = tools.ruter__agent_profiles__profiles;
					 const created = await p.create({ profile: { id: "agent_made", name: "Agent Made", description: "Created by agent", rolePrompt: "Do agent work.", main: true, subagent: true, context: "fresh", policy: "allow-switch", enabled: true, tools: [] } });
					 let dupError = null; try { await p.create({ profile: created }); } catch (e) { dupError = String(e && e.message || e); }
					 const updated = await p.update({ id: "agent_made", changes: { enabled: false, tools: null } });
					 const afterDisable = await p.list({});
					 const all = await p.list({ includeDisabled: true });
					 let getDisabledDefault = null; try { await p.get({ id: "agent_made" }); } catch (e) { getDisabledDefault = String(e && e.message || e); }
					 const gotDisabled = await p.get({ id: "agent_made", includeDisabled: true });
					 const editedArchitect = await p.update({ id: "architect", changes: { rolePrompt: "CATALOG EDITED ROLE PROMPT" } });
					 const deletedArchitect = await p.delete({ id: "architect" });
					 let unknownDelete = null; try { await p.delete({ id: "architect" }); } catch (e) { unknownDelete = String(e && e.message || e); }
					 return JSON.stringify({ created, dupError, updated, afterDisable: afterDisable.profiles.map(x => x.id), all: all.profiles.map(x => [x.id, x.enabled]), getDisabledDefault, gotDisabled, editedArchitect, deletedArchitect, unknownDelete });`,
				);
				assert.equal(crud.isError, false, crud.text);
				const result = outputJson(crud.text) as {
					created: { id: string; tools: string[] };
					dupError: string;
					updated: { enabled: boolean; tools?: string[] };
					afterDisable: string[];
					all: [string, boolean][];
					getDisabledDefault: string;
					gotDisabled: { id: string; enabled: boolean };
					editedArchitect: { rolePrompt: string };
					deletedArchitect: { id: string };
					unknownDelete: string;
				};
				assert.equal(result.created.id, "agent_made");
				assert.deepEqual(result.created.tools, []);
				assert.match(result.dupError, /already exists/i);
				assert.equal(result.updated.enabled, false);
				assert.equal("tools" in result.updated, false);
				assert.ok(!result.afterDisable.includes("agent_made"));
				assert.deepEqual(
					result.all.find(([id]) => id === "agent_made"),
					["agent_made", false],
				);
				assert.match(result.getDisabledDefault, /No enabled profile/i);
				assert.equal(result.gotDisabled.enabled, false);
				assert.equal(result.editedArchitect.rolePrompt, "CATALOG EDITED ROLE PROMPT");
				assert.deepEqual(result.deletedArchitect, { id: "architect" });
				assert.match(result.unknownDelete, /No profile/i);
				const afterCrud = await client.get(ProfilesKind.contract, { workspace: pi, thing: catalogThing }, ctx);
				try {
					assert.equal(afterCrud.defaultId?.value, "developer");
				} finally {
					afterCrud.release();
				}

				// Durable validates and coerces arguments before execute; strict pre-validation must reject malformed
				// values (which would otherwise clear settings, coerce null to omission/string, or create a profile).
				const malformed = await runCode(
					h,
					`const p = tools.ruter__agent_profiles__profiles;
					 await p.create({ profile: { id: "malformed_target", name: "Target", description: "Target role", rolePrompt: "Keep original prompt.", model: { provider: "prov", model: "model-1" }, thinking: "high", main: true, subagent: true, context: "fresh", tools: ["read"], policy: "allow-switch", enabled: true } });
					 const beforeTarget = await p.get({ id: "malformed_target" });
					 const before = await p.list({ includeDisabled: true });
					 const calls = [
					   ["delete id null", () => p.delete({ id: null })],
					   ["update name null", () => p.update({ id: "malformed_target", changes: { name: null } })],
					   ["update model empty", () => p.update({ id: "malformed_target", changes: { model: "" } })],
					   ["update thinking false", () => p.update({ id: "malformed_target", changes: { thinking: false } })],
					   ["update tools empty", () => p.update({ id: "malformed_target", changes: { tools: "" } })],
					   ["create tools empty", () => p.create({ profile: { id: "bad_create", name: "Bad", description: "", rolePrompt: "x", main: true, subagent: false, context: "fresh", policy: "allow-switch", enabled: true, tools: "" } })],
					   ["list include string", () => p.list({ includeDisabled: "true" })],
					   ["list include null", () => p.list({ includeDisabled: null })],
					   ["get id null", () => p.get({ id: null })],
					 ];
					 const results = [];
					 for (const [label, call] of calls) {
					   let error = null;
					   try { await call(); } catch (e) { error = String(e && e.message || e); }
					   results.push({ label, rejected: error !== null, error });
					 }
					 const afterTarget = await p.get({ id: "malformed_target" });
					 const after = await p.list({ includeDisabled: true });
					 return JSON.stringify({ target: beforeTarget, results, unchanged: JSON.stringify(beforeTarget) === JSON.stringify(afterTarget) && JSON.stringify(before) === JSON.stringify(after) });`,
				);
				assert.equal(malformed.isError, false, malformed.text);
				const malformedResult = outputJson(malformed.text) as {
					target: {
						model?: { provider: string; model: string };
						thinking?: string;
						tools?: string[];
						rolePrompt: string;
					};
					results: { label: string; rejected: boolean; error: string | null }[];
					unchanged: boolean;
				};
				assert.deepEqual(malformedResult.target.model, { provider: "prov", model: "model-1" });
				assert.equal(malformedResult.target.thinking, "high");
				assert.deepEqual(malformedResult.target.tools, ["read"]);
				assert.equal(malformedResult.target.rolePrompt, "Keep original prompt.");
				assert.equal(malformedResult.unchanged, true);
				const expectedErrors: Record<string, RegExp> = {
					"delete id null": /\/id: expected string/,
					"update name null": /\/changes\/name: expected string/,
					"update model empty": /\/changes\/model: expected object/,
					"update thinking false": /\/changes\/thinking: expected string/,
					"update tools empty": /\/changes\/tools: expected array/,
					"create tools empty": /\/profile\/tools: expected array/,
					"list include string": /\/includeDisabled: expected boolean/,
					"list include null": /\/includeDisabled: expected boolean/,
					"get id null": /\/id: expected string/,
				};
				for (const row of malformedResult.results) {
					assert.equal(row.rejected, true, `${row.label} must be rejected`);
					assert.match(row.error ?? "", expectedErrors[row.label]!, `${row.label} error`);
				}

				// Bound snapshot still carries the original profile after catalog update and delete.
				const readBindings = await client.get(SessionBindings, { session: h.session }, ctx);
				try {
					assert.equal(readBindings.bindings.value[0]?.profile?.rolePrompt, architect.rolePrompt);
				} finally {
					readBindings.release();
				}
				h.respond([fauxAssistantMessage("still architect")]);
				await h.ask("next turn", ctx);
				assert.ok(h.sections().get("agent_profile")?.includes(architect.rolePrompt));
				assert.ok(!h.sections().get("agent_profile")?.includes("CATALOG EDITED ROLE PROMPT"));

				const removeDefault = await runCode(
					h,
					`return JSON.stringify(await tools.ruter__agent_profiles__profiles__delete({ id: "developer" }));`,
				);
				assert.equal(removeDefault.isError, false, removeDefault.text);
				const afterDeleteDefault = await client.get(
					ProfilesKind.contract,
					{ workspace: pi, thing: catalogThing },
					ctx,
				);
				try {
					assert.equal(afterDeleteDefault.defaultId?.value, "");
				} finally {
					afterDeleteDefault.release();
				}

				// A nearer override list in the session (worker has own-session editor role, no edit) hides writes
				// even though the parent catalog still grants admin: no fallback.
				const overrideThing = await things.make(
					{
						kind: ProfilesKind.name,
						name: "Session profiles",
						workspace: h.workspace,
						input: {},
						by: { kind: "person", person: by.person },
					},
					ctx,
				);
				await waitFor(
					h,
					`return String(Object.keys(tools.ruter__agent_profiles__profiles).includes("create"));`,
					"false",
				);
				// Grant admin on the override list: writes now go to the nearest list only.
				const sessionWs = await client.get(Workspace, { workspace: h.workspace }, ctx);
				const sessionShare = withTicks(sessionWs, "share");
				assert.ok(sessionShare, "owner must have Share on the session workspace");
				try {
					await sessionShare.setRole(
						{ party: { kind: "agent", session: h.session }, role: "admin", thing: overrideThing },
						ctx,
					);
				} catch (error) {
					sessionWs.release();
					throw error;
				}
				await waitFor(
					h,
					`return String(Object.keys(tools.ruter__agent_profiles__profiles).includes("create"));`,
					"true",
				);
				const overrideWrite = await runCode(
					h,
					`const p = tools.ruter__agent_profiles__profiles;
					 const made = await p.create({ profile: { id: "override_only", name: "Override Only", description: "In session list", rolePrompt: "Session only.", main: true, subagent: false, context: "fresh", policy: "allow-switch", enabled: true } });
					 return JSON.stringify(made.id);`,
				);
				assert.equal(overrideWrite.isError, false, overrideWrite.text);
				assert.match(overrideWrite.text, /override_only/);
				// Parent catalog was not written (it still has no override_only profile).
				const parentList = await things.placesIn(pi, ctx);
				assert.ok(parentList.some((row) => row.thing === catalogThing));
				const parentClientRef = await client.get(
					ProfilesKind.contract,
					{ workspace: pi, thing: catalogThing },
					ctx,
				);
				try {
					assert.ok(!parentClientRef.profiles?.value.some((p) => p.id === "override_only"));
				} finally {
					parentClientRef.release();
				}

				// Revoking edit on the nearer list hides writes again without falling back to the parent admin grant.
				await sessionShare.setRole(
					{ party: { kind: "agent", session: h.session }, role: "editor", thing: overrideThing },
					ctx,
				);
				sessionWs.release();
				await waitFor(
					h,
					`return String(Object.keys(tools.ruter__agent_profiles__profiles).includes("create"));`,
					"false",
				);
				const afterRevoke = await runCode(
					h,
					`const p = tools.ruter__agent_profiles__profiles;
					 let disabled = "accepted";
					 try { await p.list({ includeDisabled: true }); } catch (e) { disabled = "rejected"; }
					 const list = await p.list({});
					 return JSON.stringify({ tools: Object.keys(p), disabled, count: list.profiles.length });`,
				);
				assert.equal(afterRevoke.isError, false, afterRevoke.text);
				assert.ok(!afterRevoke.text.includes("create"));
				assert.match(afterRevoke.text, /"disabled":"rejected"/);
				assert.deepEqual(h.errors, []);
			} finally {
				ws.release();
			}
		} finally {
			await h.close(ctx);
		}
	} finally {
		await server.close(ctx);
	}
});
