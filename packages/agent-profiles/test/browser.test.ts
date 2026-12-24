import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	targetPath,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { ProfilesKind } from "../contract.ts";
import { defaultProfiles } from "../profile.ts";

test(
	"Coding: first message uses profile, policy gates, reset and independent session",
	{ skip: BROWSER_SKIP, timeout: 100000 },
	async () => {
		const page = await openPage(
			{
				plugins: [".", TEST_MODEL_PROVIDER],
				as: async (server, c) => {
					const by = await owner(server, c);
					const things = await thingsStore(server.host, c);
					const workspace = things.pi;
					const provider = await testModelProvider(server, { workspace, by }, c);
					const thing = (await things.placesIn(workspace, c)).find((r) => r.kind === ProfilesKind.name)!.thing;
					const catalog = await (await server.client(by, c)).get(ProfilesKind.contract, { workspace, thing }, c);
					try {
						await catalog.setProfiles!(
							{
								profiles: defaultProfiles.map((p) =>
									p.id === "developer"
										? { ...p, model: { provider, model: "faux-thinking" }, thinking: "high" }
										: p.id === "architect"
											? { ...p, policy: "fresh-only" }
											: p,
								),
							},
							c,
						);
					} finally {
						catalog.release();
					}
					return by;
				},
				viewport: DESKTOP,
			},
			ctx,
		);
		const b = page.browser;
		const trigger = "button[data-profile-trigger]";
		const option = (id: string) => `button[data-profile-option="${id}"]`;
		const role = (name: string) =>
			b.wait(`document.querySelector('${trigger}')?.getAttribute('data-current-profile')==='${name}'`);
		try {
			// A project using its default folder shows the native work sentence, not the absolute path.
			const root = (await thingsStore(page.server.host, ctx)).pi;
			const project = await page.server.host.root(
				async (c) =>
					makeWorkspace(
						await c.get(Things, {}),
						Project,
						{
							workspace: root,
							name: "misc",
							input: { folder: process.cwd() },
							by: { kind: "person", person: page.as.person },
						},
						c,
					),
				ctx,
			);
			await page.open(
				targetPath([root], { kind: "workspace", workspace: root }, { kind: "app", app: CodingApp }, [
					"~new",
					project.workspace,
				]),
			);
			await b.wait(`document.querySelector('[data-coding-start-change-folder]')`);
			const work = await b.evaluate<string>(`document.querySelector('[data-coding-start-places]').innerText`);
			assert.match(work, /misc/);
			assert.ok(!work.includes(process.cwd()));
			assert.equal(await b.evaluate(`document.querySelectorAll('[data-coding-where] svg').length`), 2);
			await b.click("[data-coding-start-change-folder]");
			await b.wait(`document.querySelector('[role="dialog"]')`);
			await b.escape();
			await b.click("[data-coding-start-reset]");
			await b.wait(`document.querySelector('[data-coding-start-scratch]')`);
			await page.open("/?app=pi.coding.app");
			// Even after the catalog loads, an ordinary new draft starts with no role selected.
			await role("");
			await b.click(trigger);
			await b.wait(`document.querySelector('${option("orchestrator")}')`);
			assert.equal(
				await b.evaluate(`document.querySelector('${option("orchestrator")}').getAttribute('aria-pressed')`),
				"false",
			);
			await b.click(option("orchestrator"));
			await role("orchestrator");
			await b.click(trigger);
			await b.click(option("default"));
			await role("");
			await b.click(trigger);
			await b.click(option("developer"));
			await role("developer");
			await b.wait(`document.body.innerText.includes('faux-thinking')`);
			// Save a default outside the draft; subsequent drafts pick its model and level.
			const store = await thingsStore(page.server.host, ctx);
			const global = store.pi;
			const item = (await store.placesIn(global, ctx)).find((r) => r.kind === SessionDefaultsKind.name)!;
			await page.open(
				targetPath([global], { kind: "thing", workspace: global, thing: item.thing }, { kind: "settings" }),
			);
			await b.wait(`document.querySelector('[data-sessions-defaults]')`);
			assert.equal(await b.evaluate(`document.querySelector('[data-profile-default-trigger]')===null`), true);
			const profiles = (await store.placesIn(global, ctx)).find((r) => r.kind === ProfilesKind.name)!;
			await page.open(
				targetPath([global], { kind: "thing", workspace: global, thing: profiles.thing }, { kind: "settings" }),
			);
			await b.wait(`document.querySelector('[data-profiles-default=""]')`);
			await b.click('[data-profiles-default] [role="combobox"]');
			await b.click('[data-pick-option="developer"]');
			await b.wait(`document.querySelector('[data-profiles-default="developer"]')`);
			await page.open("/?app=pi.coding.app");

			await role("developer");
			await b.wait(`document.body.innerText.includes('faux-thinking')`);
			await b.click(trigger);
			await b.click(option("default"));
			await role("");
			await b.wait(`document.body.innerText.includes('faux-1')`);
			await b.reload();
			await role("developer");
			await b.type("[contenteditable=true]", "Role check");
			await b.enter();
			await b.wait(`document.querySelector('[data-subagents-bar]') && document.body.innerText.includes('ok')`);
			await role("developer");
			await b.click(trigger);
			await b.wait(`document.querySelector('${option("reviewer")}')?.disabled===false`);
			assert.equal(await b.evaluate(`document.querySelector('${option("architect")}').disabled`), true);
			await b.click(option("reviewer"));
			await b.click("[data-profile-confirm]");
			await role("reviewer");
			await b.reload();
			await role("reviewer");
			await b.click(trigger);
			await b.click(option("default"));
			await role("");
			await b.wait(`document.body.innerText.includes('faux-1')`);
			await b.click(trigger);
			await b.click('[data-profile-new="architect"]');
			await role("architect");
			assert.deepEqual(b.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);
