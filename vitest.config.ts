import path from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";

const root = import.meta.dirname;

/**
 * The generated Prisma client targets workerd and imports its query compiler
 * as `*.wasm?module` (a Workers module import). Under Node the same module is
 * compiled from the file, so tests run the exact client the Worker runs.
 */
function wasmModuleImports(): Plugin {
  const prefix = "\0wasm-module:";
  return {
    name: "kmen:wasm-module-imports",
    enforce: "pre",
    resolveId(source, importer) {
      if (!source.endsWith(".wasm?module") || importer === undefined) {
        return null;
      }
      return prefix + path.resolve(path.dirname(importer), source.slice(0, -"?module".length));
    },
    load(id) {
      if (!id.startsWith(prefix)) {
        return null;
      }
      const file = JSON.stringify(id.slice(prefix.length));
      return `import { readFileSync } from "node:fs";\nexport default new WebAssembly.Module(readFileSync(${file}));`;
    },
  };
}

export default defineConfig({
  plugins: [react(), wasmModuleImports()],
  resolve: {
    alias: {
      "@": path.join(root, "src"),
      // `server-only` throws outside the react-server condition; tests are not a client bundle.
      "server-only": path.join(root, "tests/support/server-only.ts"),
    },
  },
  test: {
    coverage: {
      provider: "v8",
      include: ["src/server/**", "src/features/*/server/**"],
      exclude: ["src/server/db/generated/**"],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
    projects: [
      {
        extends: true,
        test: { name: "unit", environment: "node", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        extends: true,
        test: {
          name: "component",
          environment: "jsdom",
          include: ["tests/component/**/*.test.tsx"],
          setupFiles: ["tests/support/component-setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          // One Postgres serves every file: run after the CPU-bound projects and
          // with fewer workers, so transactions do not time out waiting for it.
          sequence: { groupOrder: 1 },
          maxWorkers: 6,
          include: ["tests/integration/**/*.test.ts", "tests/isolation/**/*.test.ts"],
          setupFiles: ["tests/support/integration-setup.ts"],
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
