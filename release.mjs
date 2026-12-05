// Packs the files of a GitHub release (main.js, manifest.json, styles.css) into release/delemin-obsidian-<version>.zip –
// the zip a reader unpacks into <vault>/.obsidian/plugins/delemin/ before the plugin is in Obsidian's catalogue.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const { version } = JSON.parse(readFileSync("manifest.json", "utf8"));
for (const f of ["main.js", "manifest.json", "styles.css"]) if (!existsSync(f)) throw new Error(`${f} is missing – run npm run build first`);
mkdirSync("release", { recursive: true });
const out = `release/delemin-obsidian-${version}.zip`;
rmSync(out, { force: true });
// the files sit in a folder named after the plugin id, as Obsidian expects under .obsidian/plugins/
mkdirSync("release/delemin", { recursive: true });
for (const f of ["main.js", "manifest.json", "styles.css"]) execFileSync("cp", [f, `release/delemin/${f}`]);
execFileSync("zip", ["-q", "-r", `delemin-obsidian-${version}.zip`, "delemin"], { cwd: "release" });
rmSync("release/delemin", { recursive: true, force: true });
console.log(out);
