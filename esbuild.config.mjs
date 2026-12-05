// Bundles src/main.ts into main.js (CommonJS, as Obsidian loads plugins). `node esbuild.config.mjs production` minifies
// without a source map; without the argument it watches and writes an inline source map.
import esbuild from "esbuild";
import { builtinModules } from "node:module";

const prod = process.argv[2] === "production";
const ctx = await esbuild.context({
  banner: { js: "/* delemin for Obsidian – https://github.com/delemin-dk/obsidian-delemin (MIT) */" },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtinModules, ...builtinModules.map(m => `node:${m}`)],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
});
if (prod) { await ctx.rebuild(); process.exit(0); } else { await ctx.watch(); }
