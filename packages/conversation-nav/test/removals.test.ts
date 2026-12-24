import assert from "node:assert/strict";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("..", import.meta.url);

test("removed features and dead code are absent from the repository", () => {
	for (const file of [
		"background.module.css",
		"background-assets.ts",
		"background-editor.tsx",
		"background-host.tsx",
		"background-model.ts",
		"help-panel.tsx",
		"help-model.ts",
		"help-updates.ts",
		"reload-confirmation.tsx",
		"reload-page.ts",
		"settings-entry.tsx",
		"scroll-model.ts",
		"editing-commands.ts",
		"assets",
	])
		assert.equal(existsSync(new URL(file, root)), false, `${file} should not exist`);
	const web = readFileSync(new URL("web.tsx", root), "utf8");
	assert.ok(!web.includes("CodingRailSections"));
	assert.ok(!web.includes("settings-entry"));
	const css = readFileSync(new URL("navigator.module.css", root), "utf8");
	assert.ok(!css.includes("pageReload"));
	assert.ok(!css.includes("helpPanel"));
	const contract = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
	assert.deepEqual(contract.exports, { "./contract": "./contract.ts" });
	assert.equal(contract.peerDependencies["@earendil-works/pi-roam"], "^1.10.0");
	assert.ok(!JSON.stringify(contract.devDependencies).includes("file:"));
});

test("package license keeps MIT with our copyright and READMEs carry the credits section", () => {
	const license = readFileSync(new URL("LICENSE", root), "utf8");
	assert.match(license, /^MIT License\n\nCopyright \(c\) 2026 Ruter\n/);
	const readme = readFileSync(new URL("README.md", root), "utf8");
	assert.match(readme, /## Credits[\s\S]*MIT License/);
	const readmeZh = readFileSync(new URL("README.zh-CN.md", root), "utf8");
	assert.match(readmeZh, /## 致谢[\s\S]*MIT/);
});

function findInstalledPackage(name: string): string {
	let dir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
	for (;;) {
		const candidate = path.join(dir, "node_modules", ...name.split("/"));
		if (existsSync(candidate)) return candidate;
		const parent = path.dirname(dir);
		if (parent === dir) throw new Error(`Cannot find ${name} in node_modules`);
		dir = parent;
	}
}

test("test preloads never rewrite the installed node_modules/@earendil-works/pi-roam", () => {
	// Workspace installs hoist dependencies to the monorepo root; standalone installs keep them in the package.
	const sdk = findInstalledPackage("@earendil-works/pi-roam");
	assert.equal(lstatSync(sdk).isSymbolicLink(), false, "pi-roam must stay a real npm-installed directory");
});
