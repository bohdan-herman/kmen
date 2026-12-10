import { defineConfig } from "vitest/config";

import base from "./vitest.config.ts";

/**
 * The QA suite (`tests/qa`): CRUD, filter, search, sort, pagination, role and
 * tenant checks against a real Postgres, written by an independent QA pass.
 * Tests named `QA-nn` pin a reported bug and fail until it is fixed
 * (docs/qa/crud-and-filters.md), so the suite runs on its own config and
 * never inside `npm test`, `test:integration` or `test:coverage`.
 * Plugins and aliases are the main config's, so the code under test is the same.
 */
export default defineConfig({
  plugins: base.plugins,
  resolve: base.resolve,
  test: {
    name: "qa",
    environment: "node",
    include: ["tests/qa/**/*.test.ts"],
    setupFiles: ["tests/support/integration-setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
