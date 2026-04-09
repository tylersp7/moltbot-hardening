import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const coreTargets = ["src", "ui", "packages", "test", "scripts"];
const rootLintableFiles = readdirSync(process.cwd())
  .filter((entry) => entry.endsWith(".ts") || entry.endsWith(".mjs"))
  .filter((entry) => !entry.startsWith("eslint.config."));

const result = spawnSync(
  "pnpm",
  [
    "exec",
    "oxlint",
    "--type-aware",
    "--tsconfig",
    "tsconfig.oxlint.json",
    ...coreTargets,
    ...rootLintableFiles,
  ],
  {
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
