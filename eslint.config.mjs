import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import boundaries from "eslint-plugin-boundaries";

import kmen from "./eslint-rules/index.mjs";

/**
 * Module boundaries (architecture §5): app → features → server | shared.
 * A feature may import another feature's `schemas` only — except `legal`,
 * which every feature may use, `demo`, which drives the whole pipeline,
 * `overview`, which summarises the others, and `statements`, whose discard
 * re-matches the imports that repeated the discarded lines (QA-53);
 * the isomorphic statement parser never imports server code (it runs in the
 * browser).
 * The first matching element wins, so specific patterns come first.
 */
const elements = [
  { type: "parser", pattern: "src/features/imports/parser" },
  { type: "feature-schemas", pattern: "src/features/*/schemas", capture: ["feature"] },
  { type: "feature", pattern: "src/features/*", capture: ["feature"] },
  { type: "app", pattern: "src/app" },
  { type: "server", pattern: "src/server" },
  { type: "shared", pattern: "src/shared" },
  { type: "i18n", pattern: "src/i18n" },
  { type: "styles", pattern: "src/styles" },
];

const allow = (from, to) => ({ from: { element: { type: from } }, allow: { to: { element: { types: to } } } });

const boundaryPolicies = [
  allow("app", ["app", "feature", "feature-schemas", "server", "shared", "i18n", "styles"]),
  allow("feature", ["server", "shared", "i18n", "feature-schemas"]),
  // The import feature runs the parser (worker, previews); nothing else does.
  {
    from: { element: { type: "feature", captured: { feature: "imports" } } },
    allow: { to: { element: { types: ["parser"] } } },
  },
  {
    from: { element: { type: "feature" } },
    allow: { to: { element: { type: "feature", captured: { feature: "{{ from.element.captured.feature }}" } } } },
  },
  // Legal dates and rules (ADR 0013) are a library every feature computes with.
  {
    from: { element: { type: "feature" } },
    allow: { to: { element: { type: "feature", captured: { feature: "legal" } } } },
  },
  // The demo generator drives the real pipeline: parser, ingest, matching (M3.7).
  {
    from: { element: { type: "feature", captured: { feature: "demo" } } },
    allow: { to: { element: { types: ["parser", "feature"] } } },
  },
  // The overview summarises the other features' data (04-screens §2).
  {
    from: { element: { type: "feature", captured: { feature: "overview" } } },
    allow: { to: { element: { types: ["feature"] } } },
  },
  // Discarding a statement re-matches the imports that repeated it (QA-53).
  {
    from: { element: { type: "feature", captured: { feature: "statements" } } },
    allow: { to: { element: { type: "feature", captured: { feature: "matching" } } } },
  },
  allow("feature-schemas", ["feature-schemas", "shared"]),
  allow("parser", ["parser", "feature-schemas", "shared"]),
  allow("server", ["server", "feature-schemas", "shared"]),
  allow("shared", ["shared"]),
  allow("i18n", ["i18n"]),
];

const rawSqlBan = [
  "error",
  {
    selector: "MemberExpression[property.name=/^\\$(queryRaw|executeRaw)Unsafe$/]",
    message: "Use $queryRaw / $executeRaw tagged templates; the Unsafe variants allow SQL injection (T-DB-09).",
  },
  {
    selector: "Property[key.name=/^\\$(queryRaw|executeRaw)Unsafe$/]",
    message: "Use $queryRaw / $executeRaw tagged templates; the Unsafe variants allow SQL injection (T-DB-09).",
  },
];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    ".open-next/**",
    ".wrangler/**",
    "out/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
    "cloudflare-env.d.ts",
    "src/server/db/generated/**",
    // Static design prototypes and their tooling (owned by design).
    "docs/design/**",
    // Local agent state, including other git worktrees of this repository.
    ".claude/**",
  ]),
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  {
    files: ["**/*.{js,mjs,ts,tsx,mts}"],
    rules: {
      "no-restricted-syntax": rawSqlBan,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "xlsx",
              message:
                "SheetJS is read only through the parser's SheetReader (src/features/imports/parser/sheetjs-reader.ts) and written only by the seed (ADR 0008).",
            },
            { name: "@prisma/client", message: "Import the generated client from src/server/db (ADR 0003)." },
          ],
        },
      ],
    },
  },
  {
    // Browser-reachable modules take the jitless zod (src/shared/zod.ts): the
    // CSP refuses the eval probe of the default build.
    files: ["src/features/*/schemas/**/*.ts", "src/features/*/schemas.ts", "src/features/legal/citation.ts", "src/shared/**/*.{ts,tsx}"],
    ignores: ["src/shared/zod.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "zod", allowTypeImports: true, message: "Import z from @/shared/zod: it is configured for the CSP." },
            { name: "@prisma/client", message: "Import the generated client from src/server/db (ADR 0003)." },
          ],
        },
      ],
    },
  },
  {
    // The one reader of SheetJS (CE 0.20.3 from cdn.sheetjs.com, checked by
    // `npm run check:sheetjs`) and the demo generator's statement writer.
    files: ["src/features/imports/parser/sheetjs-reader.ts", "src/features/demo/seed/statements.ts", "scripts/seed/**/*.ts", "tests/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [{ name: "@prisma/client", message: "Import the generated client from src/server/db (ADR 0003)." }] },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { boundaries, kmen },
    settings: {
      "boundaries/elements": elements,
      "import/resolver": { typescript: { alwaysTryTypes: true, project: "./tsconfig.json" } },
    },
    rules: {
      "boundaries/dependencies": ["error", { default: "disallow", policies: boundaryPolicies }],
      "kmen/no-arbitrary-tailwind-values": "error",
    },
  },
]);
