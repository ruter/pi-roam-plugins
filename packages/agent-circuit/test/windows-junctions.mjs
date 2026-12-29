// SDK 1.10 discovers test plugins via temporary directory links. Windows without
// Developer Mode allows directory junctions, but denies ordinary symlinks.
// Only adapt SDK scratch links within this test/CLI process, never the running Pi.
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, relative, sep } from "node:path";

if (process.platform === "win32") {
	const link = fs.symlink;
	fs.symlink = async (target, dest, type) => {
		try {
			return await link(target, dest, type);
		} catch (e) {
			if (
				e.code !== "EPERM" ||
				type !== "dir" ||
				typeof dest !== "string" ||
				typeof target !== "string" ||
				!isAbsolute(target)
			)
				throw e;
			const parts = relative(await fs.realpath(tmpdir()), await fs.realpath(dirname(dest))).split(sep);
			if (!/^pi-roam-(repository|tested|test)-[\w-]+$/.test(parts[0])) throw e;
			return link(target, dest, "junction");
		}
	};
	syncBuiltinESMExports();
}
