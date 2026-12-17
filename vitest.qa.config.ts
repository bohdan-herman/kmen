import { defineConfig } from "vitest/config";

import base from "./vitest.config.ts";

/**
 * The QA suite (`tests/qa`): CRUD, filter, search, sort, pagination, role and
 * tenant checks against a real Postgres, written by an independent QA pass.
 * Tests named `QA-nn` pinned a reported bug (docs/qa/crud-and-filters.md);
 * all are fixed and stay as regression tests. The suite runs on its own
 * config against its own database (`kmen_qa`), outside `npm test`,
 * `test:integration` and `test:coverage`.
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
