// Real Pi page, native settings rows and picker in jsdom; the server data is local to this test.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Pi may be linked from a different node_modules tree. Its optional page-test deps belong to this project.
const dependencies = new Set(["jsdom", "@testing-library/dom", "@testing-library/user-event"]);
registerHooks({
	resolve(id, context, next) {
		return next(id, dependencies.has(id) ? { ...context, parentURL: import.meta.url } : context);
	},
});
const { pageStandIns, standIn, standInValue, standInRows } = await import("@earendil-works/pi-roam/v1/testing/page");
const { ids } = await import("@earendil-works/pi-roam/v1/testing");
const { allow, BACKGROUND_CONTEXT: ctx, constant, defineFacet, ordered } = await import("@earendil-works/pi-roam/v1");
const { ThingPart } = await import("@earendil-works/pi-roam/v1/web");
const { KindMake } = await import("@earendil-works/pi-roam/v1/web/kit");
const { ListedProvider, SessionModels } = await import("@earendil-works/pi-roam/v1/providers");
const { createElement: h } = await import("react");
const { waitFor, configure, within } = await import("@testing-library/dom");
const { ProfilesKind } = await import("../contract.ts");
const { defaultProfiles } = await import("../profile.ts");
const { registerSettings } = await import("../settings.tsx");
const { ProfilePicker } = await import("../picker.tsx");

configure({ asyncUtilTimeout: 5000 });
const workspace = ids.workspace("pi");
const thing = ids.thing("profiles", ProfilesKind);

test(
	"Profiles: inline defaults, editing, picker, overrides, read-only access and live language changes",
	{ timeout: 120000 },
	async () => {
		const profiles = standInValue(defaultProfiles);
		const defaultId = standInValue("");
		const providers = standInRows("available-providers", ordered(ListedProvider, { key: ["provider"] }), []);
		const page = await pageStandIns(
			{
				tree: {
					workspace,
					kind: ids.kind("pi.things.pi"),
					name: "Root",
					things: [{ thing, kind: ProfilesKind.name, name: "Agent Profiles", ticks: ["read", "edit"] }],
				},
				kinds: [ProfilesKind],
				serve: [
					standIn(ProfilesKind, ({ self }) => ({
						profiles: () => profiles.watch(self),
						defaultId: () => defaultId.watch(self),
						setProfiles: async ({ expected, profiles: next, defaultId: id, expectedDefaultId }) => {
							assert.deepEqual(expected, profiles.value);
							assert.equal(expectedDefaultId, defaultId.value);
							assert.ok(id === "" || next.some((p) => p.id === id && p.main && p.enabled));
							profiles.set(next);
							defaultId.set(id);
							return null;
						},
					})),
					providers,
					{
						serve(host) {
							host.serve(
								SessionModels,
								(_params, _principal, _admission, self) => ({
									complete: constant(true),
									providers: constant([]),
									listed: providers.list(self, "listed").value,
									definition: async () => null,
									list: async () => [],
									typed: async () => [],
								}),
								{ admit: () => constant(allow({})) },
							);
						},
					},
				],
				builtIns: ["things", "transcript", "mentions", "preferences", "providers"],
				facets: [{ name: "ruter.agent-profiles", facet: defineFacet((_host, self) => registerSettings(self)) }],
			},
			ctx,
		);
		const { screen, user } = page;
		const click = async (name) => user.click(await screen.findByRole("button", { name }));
		const element = (selector) =>
			waitFor(() => {
				const item = document.querySelector(selector);
				assert.ok(item, selector);
				return item;
			});
		const openProfile = async (id) => user.click(await element(`[data-profiles-id="${id}"]`));
		const dropdown = (label) => screen.findByRole("combobox", { name: `New session default profile ${label}` });
		const chooseDefault = async (from, to) => {
			await user.click(await dropdown(from));
			await user.click(await screen.findByRole("option", { name: to }));
			await dropdown(to);
		};
		try {
			let first;
			page.render(
				h(KindMake, {
					workspace,
					kind: ProfilesKind.name,
					blocked: false,
					onState: (s) => {
						first = s;
					},
				}),
			);
			await waitFor(() => assert.equal(first?.input?.defaultId, ""));
			await chooseDefault("No profile", "Architect");
			await waitFor(() => assert.equal(first.input.defaultId, "architect"));
			assert.equal(defaultId.value, "");
			page.render(h(ThingPart, { workspace, thing, part: "Settings" }));
			await dropdown("No profile");
			await screen.findByText(/default model and thinking level/);
			await click("Add profile");
			await user.type(await screen.findByLabelText("Name"), "QA");
			await user.type(screen.getByLabelText("ID"), "qa");
			await user.type(screen.getByLabelText("Role instructions"), "Check quality");
			await user.click(screen.getByText("Restrict optional tools"));
			await user.type(await screen.findByLabelText("Allowed tools"), "read,read");
			await click("Add");
			await screen.findByText(/unique tool names/);
			assert.equal(profiles.value.length, defaultProfiles.length);
			await user.clear(screen.getByLabelText("Allowed tools"));
			await click("Add");
			await waitFor(() => assert.equal(profiles.value.at(-1).id, "qa"));
			assert.deepEqual(profiles.value.at(-1).tools, []);
			await chooseDefault("No profile", "QA");
			assert.equal(defaultId.value, "qa");
			await openProfile("qa");
			await user.click(await screen.findByText("Enable profile"));
			await click("Save");
			await waitFor(() => assert.equal(profiles.value.at(-1).enabled, false));
			assert.equal(defaultId.value, "");
			await user.click(await dropdown("No profile"));
			await screen.findByRole("option", { name: "Developer" });
			assert.ok(!screen.queryByRole("option", { name: "QA" }));
			await user.click(screen.getByRole("option", { name: "Developer" }));
			await chooseDefault("Developer", "No profile");
			assert.equal(defaultId.value, "");
			await chooseDefault("No profile", "Developer");
			assert.equal(defaultId.value, "developer");
			let picked;
			page.render(
				h(ProfilePicker, {
					workspace,
					value: null,
					model: null,
					state: { started: true, running: 0 },
					onChange: (p) => {
						picked = p;
					},
				}),
			);
			await user.click(await element("[data-profile-trigger]"));
			await screen.findByText("Developer");
			assert.ok(!screen.queryByText("QA"));
			await user.click(await element('[data-profile-option="developer"]'));
			await waitFor(() => assert.equal(picked?.id, "developer"));
			await user.click(await element("[data-profile-trigger]"));
			await user.click(await element('[data-profile-option="reviewer"]'));
			await screen.findByText("Keep history and switch");
			assert.equal(picked.id, "developer");
			await user.click(await element("[data-profile-confirm]"));
			await waitFor(() => assert.equal(picked.id, "reviewer"));

			let draft;
			page.render(
				h(KindMake, {
					workspace,
					kind: ProfilesKind.name,
					overrides: thing,
					blocked: false,
					onState: (state) => {
						draft = state;
					},
				}),
			);
			await waitFor(() => assert.deepEqual(draft?.input?.profiles, profiles.value));
			assert.equal(draft.input.defaultId, "developer");
			// Removing a replacement default must not restore the inherited selection.
			await chooseDefault("Developer", "Architect");
			await openProfile("architect");
			await click("Delete");
			const removeOverride = await screen.findByRole("dialog", { name: "Delete profile?" });
			await user.click(within(removeOverride).getByRole("button", { name: "Delete" }));
			await dropdown("No profile");
			assert.equal(draft.input.defaultId, "");
			assert.equal(defaultId.value, "developer");
			assert.ok(profiles.value.some((p) => p.id === "architect"));
			await chooseDefault("No profile", "Developer");
			await openProfile("developer");
			await user.click(await screen.findByText("Main agent", { selector: "label, label *" }));
			await click("Save");
			await waitFor(() => assert.equal(draft.input.defaultId, ""));
			await user.click(await dropdown("No profile"));
			await screen.findByRole("option", { name: "Orchestrator" });
			assert.ok(!screen.queryByRole("option", { name: "Developer" }));
			await user.click(screen.getByRole("option", { name: "Orchestrator" }));
			await waitFor(() => assert.equal(draft.input.defaultId, "orchestrator"));
			assert.equal(defaultId.value, "developer");
			defaultId.set("orchestrator");
			page.render(h(ThingPart, { workspace, thing, part: "Settings" }));
			await dropdown("Orchestrator");
			await click(/QA/);
			await click("Delete");
			const question = await screen.findByRole("dialog", { name: "Delete profile?" });
			assert.equal(profiles.value.at(-1).id, "qa");
			await user.click(within(question).getByRole("button", { name: "Delete" }));
			await waitFor(() => assert.deepEqual(profiles.value, defaultProfiles));

			// Preinstalled roles are editable and removable like any other role.
			await openProfile("orchestrator");
			const name = await screen.findByLabelText("Name");
			await user.clear(name);
			await user.type(name, "Coordinator");
			await click("Save");
			await waitFor(() => assert.equal(profiles.value.find((p) => p.id === "orchestrator")?.name, "Coordinator"));
			assert.equal(defaultId.value, "orchestrator");
			await dropdown("Coordinator");
			await openProfile("orchestrator");
			await click("Delete");
			const removePreset = await screen.findByRole("dialog", { name: "Delete profile?" });
			await user.click(within(removePreset).getByRole("button", { name: "Delete" }));
			await waitFor(() => assert.ok(!profiles.value.some((p) => p.id === "orchestrator")));
			assert.equal(defaultId.value, "");
			// Changing language updates the native row, not the stored ID or name.
			page.behavior.setLanguage("zh-Hans");
			await user.click(await screen.findByRole("combobox", { name: "新会话默认角色 不使用角色" }));
			await user.click(await screen.findByRole("option", { name: "Developer" }));
			await waitFor(() => assert.equal(defaultId.value, "developer"));
			await screen.findByRole("combobox", { name: "新会话默认角色 Developer" });
			await screen.findByText("不使用角色时，新会话沿用默认模型和思考级别。");
			await screen.findByText("添加角色");
			page.behavior.setLanguage("en");
			await dropdown("Developer");
			page.behavior.setTicks(thing, ["read"]);
			await waitFor(() => assert.ok(!screen.queryByText("Add profile")));

			await waitFor(() => assert.ok(!screen.queryByRole("combobox")));
			assert.ok(screen.getByText("New session default profile"));
			await click(/Developer/);
			await screen.findByText("Profile details · Read only");
			assert.ok(!screen.queryByText("Save"));
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);
