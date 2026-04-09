import { defineConfig } from "vitest/config";
import { resolveVitestProjectConfigs } from "./vitest.project-config-loader.ts";
import { sharedVitestConfig } from "./vitest.shared.config.ts";

export default defineConfig({
  ...sharedVitestConfig,
  test: {
    ...sharedVitestConfig.test,
    runner: undefined,
    projects: resolveVitestProjectConfigs(["vitest.unit-fast.config.ts"]),
  },
});
