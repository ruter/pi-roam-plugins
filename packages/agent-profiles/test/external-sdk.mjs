// Runs before the tests import `@earendil-works/pi-roam`.
// Pi Roam's package ships its built-in plugins in `<pi-roam>/plugins`. When npm installs pi-roam as ordinary files
// inside a plugin repository, those built-ins lie physically inside the plugin folder and Chord's discovery refuses
// overlapping plugin folders. Instead of touching the project's `node_modules`, this preload copies the plugin's own
// top-level files (and its test preloads) to a fresh temporary folder outside the repository (with a `node_modules`
// junction to the installed packages, whether they are hoisted to the monorepo root or live inside the package) and
// makes that copy the process's working directory, so `plugins: ["."]` in tests resolves to the copy while the
// built-ins stay outside it. The installed `node_modules` is only read, never changed.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Pi spawns workers and sandboxes that inherit this process's `--import` flags, whose `./test/...` paths resolve
// relative to the working directory. Inside the copy those paths resolve to the copied preloads; skip copying again.
if (process.env.PI_ROAM_PLUGIN_COPY !== "1") {
	const projectDir = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
	const originalCwd = process.cwd();
	const tmpBase = fs.realpathSync.native(os.tmpdir());
	const runRoot = fs.mkdtempSync(path.join(tmpBase, "pi-roam-plugin-copy-"));
	const modulesLink = path.join(runRoot, "node_modules");

	// Workspace installs hoist dependencies to the monorepo root; standalone installs keep node_modules in the package.
	function findNodeModules(start) {
		let dir = start;
		for (;;) {
			const candidate = path.join(dir, "node_modules");
			if (fs.existsSync(candidate)) return fs.realpathSync.native(candidate);
			const parent = path.dirname(dir);
			if (parent === dir) throw new Error(`Cannot find node_modules above ${start}`);
			dir = parent;
		}
	}
	const nodeModules = findNodeModules(projectDir);

	// Registered right after creation: even a failure below cleans the copy, and chdir back first so Windows does not
	// keep the directory busy as the process's current directory.
	process.on("exit", () => {
		try {
			process.chdir(originalCwd);
		} catch {
			// the original cwd may be gone
		}
		try {
			fs.unlinkSync(modulesLink);
		} catch {
			// already gone
		}
		try {
			fs.rmSync(runRoot, { recursive: true, force: true });
		} catch {
			// best effort: a temporary folder
		}
	});

	for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
		if (!entry.isFile() || entry.name.startsWith(".")) continue;
		fs.copyFileSync(path.join(projectDir, entry.name), path.join(runRoot, entry.name));
	}
	fs.cpSync(path.join(projectDir, "test"), path.join(runRoot, "test"), { recursive: true });

	fs.symlinkSync(nodeModules, modulesLink, "junction");

	process.env.PI_ROAM_PLUGIN_COPY = "1";
	process.chdir(runRoot);
}
