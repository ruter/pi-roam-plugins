// Runs `pi-roam plugin check .` with the installed CLI, resolving `@earendil-works/pi-roam` through normal Node
// module resolution so it works with hoisted workspace node_modules and standalone package installs alike.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const entry = fileURLToPath(import.meta.resolve("@earendil-works/pi-roam/v1"));
let cli;
let dir = path.dirname(entry);
for (;;) {
	const manifestPath = path.join(dir, "package.json");
	if (fs.existsSync(manifestPath)) {
		try {
			const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
			if (manifest.name === "@earendil-works/pi-roam") {
				cli = path.join(dir, "dist/pi-roam.js");
				break;
			}
		} catch {
			// Keep walking past unreadable manifests.
		}
	}
	const parent = path.dirname(dir);
	if (parent === dir) break;
	dir = parent;
}
if (!cli || !fs.existsSync(cli)) throw new Error("Could not locate the @earendil-works/pi-roam CLI");
const result = spawnSync(
	process.execPath,
	["--import", pathToFileURL(path.join(packageDir, "test/windows-junctions.mjs")).href, cli, "plugin", "check", "."],
	{ cwd: packageDir, stdio: "inherit" },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
