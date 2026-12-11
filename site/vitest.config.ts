import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  cacheDir: "site/node_modules/.vite",
  test: {
    environment: "node",
    fsModuleCachePath: "site/node_modules/.vitest-cache",
    include: ["site/src/**/*.test.ts"],
    setupFiles: ["site/src/test/setup.ts"],
    coverage: {
      provider: "v8",
      reportsDirectory: "site/coverage",
      include: [
        "site/src/lib/**/*.ts",
        "builder/env-file.js",
        "builder/webhook-auth.js",
      ],
      // feed-builder is endpoint orchestration moved out of pages only so the
      // three RSS routes can share it; route files were already outside this
      // unit-coverage scope. Its pure serializer has focused tests.
      exclude: [
        "site/src/**/*.test.ts",
        "site/src/test/**",
        "site/src/lib/feed-builder.ts",
      ],
      reporter: ["text", "cobertura"],
    },
    env: {
      DIRECTUS_URL: "http://directus.test",
      DIRECTUS_TOKEN: "test-token",
      ASSETS_BASE_URL: "https://assets.test",
      SITE_TIMEZONE: "America/Los_Angeles",
      TZ: "UTC",
    },
  },
});
