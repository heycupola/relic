/**
 * Writes the copy of this extension that goes to raycast/extensions.
 * The store wants Raycast's own scripts and formatting, and none of the files that only serve this repository.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const FILES = ["assets", "metadata", "src", "CHANGELOG.md", "README.md", "eslint.config.mjs"];

const root = resolve(import.meta.dir, "..");
const argument = process.argv[2];
if (!argument) throw new Error("Usage: bun scripts/export-store.ts <new folder>");
const target = resolve(argument);
if (existsSync(target)) throw new Error(`${target} already exists.`);

function readJson(name: string) {
  return JSON.parse(readFileSync(join(root, name), "utf8"));
}

function writeJson(name: string, value: unknown) {
  writeFileSync(join(target, name), `${JSON.stringify(value, null, 2)}\n`);
}

for (const file of FILES) cpSync(join(root, file), join(target, file), { recursive: true });

const manifest = readJson("package.json");
manifest.scripts = {
  build: "ray build",
  dev: "ray develop",
  "fix-lint": "ray lint --fix",
  lint: "ray lint",
  publish: "npx @raycast/api@latest publish",
};
delete manifest.devDependencies["@types/bun"];
writeJson("package.json", manifest);

const tsconfig = readJson("tsconfig.json");
tsconfig.compilerOptions.types = ["node"];
tsconfig.include = ["src/**/*", "raycast-env.d.ts"];
writeJson("tsconfig.json", tsconfig);

writeJson(".prettierrc", { printWidth: 120, singleQuote: false });
writeFileSync(join(target, ".gitignore"), "node_modules\ndist\nraycast-env.d.ts\n");

const prettier = join(root, "node_modules/.bin/prettier");
const { status } = spawnSync(prettier, ["--write", "src", "*.json", "*.mjs"], {
  cwd: target,
  stdio: "inherit",
});
if (status !== 0) throw new Error("Prettier failed.");
