import assert from "node:assert/strict";
import { test } from "node:test";
import { upgradeSeed } from "../catalog-v1.ts";
import { messages } from "../messages.ts";
import { defaultProfiles } from "../profile.ts";

test("only exact v1 seed fields are replaced; independent customizations survive", () => {
	const seed = defaultProfiles.find((p) => p.id === "developer")!;
	const old = {
		...seed,
		description: "实现功能并执行验证，说明代码改动和剩余风险。",
		rolePrompt:
			"你是开发工程师。阅读相关代码并遵循项目约定，按需求完成最小且完整的改动，补充测试并实际执行验证，说明影响范围、测试结果和剩余风险。",
	};
	assert.deepEqual(upgradeSeed(old), seed);
	const edits = {
		name: "My Dev",
		rolePrompt: "保留我的自定义提示词",
		enabled: false,
		model: { provider: "p", model: "m" },
		tools: ["read"],
	};
	assert.deepEqual(upgradeSeed({ ...old, ...edits }), { ...seed, ...edits });
	assert.deepEqual(upgradeSeed({ ...old, description: "edited" }), { ...seed, description: "edited" });
	const custom = { ...old, id: "personal" };
	assert.equal(upgradeSeed(custom), custom);
	for (const p of defaultProfiles) {
		assert.doesNotMatch(p.description + p.rolePrompt, /\p{Script=Han}/u);
		assert.deepEqual(upgradeSeed(p), p);
	}
});
test("the English and Simplified Chinese catalogs expose matching keys", () => {
	const [en, zh] = messages.translations;
	assert.equal(en?.locale, "en");
	assert.equal(zh?.locale, "zh-Hans");
	assert.deepEqual(Object.keys(en!.messages).sort(), Object.keys(zh!.messages).sort());
	for (const catalog of messages.translations) assert.equal(catalog.messages.profilesTitle, "Agent Profiles");
	assert.notEqual(en!.messages.settingsDefault, zh!.messages.settingsDefault);
	for (const value of Object.values(en!.messages))
		if (typeof value === "string") assert.doesNotMatch(value, /\p{Script=Han}/u);
});
