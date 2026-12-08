import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  // React Compiler (ADR 0014). No Cache Components and no ISR: OpenNext does
  // not fully support Cache Components yet, and every page renders per
  // request for the CSP nonce (ADR 0002, ADR 0015).
  reactCompiler: true,
  poweredByHeader: false,
  // No user images; no image optimisation binding (ADR 0002).
  images: { unoptimized: true },
  // Turbopack's Node wasm loader resolves chunk paths at runtime, so file
  // tracing pulls in every file under node_modules. OpenNext turns every traced
  // `.wasm` into a Worker module, which would ship the wasm of dev tools
  // (Prisma CLI, PGlite, Playwright…) — tens of MB. The only wasm the Worker
  // needs is Prisma's query compiler, emitted into `.next/server/chunks`.
  // Turbopack's matcher has no extglob, so the dev tools are listed; the CI
  // Worker size check fails if a new one slips in.
  outputFileTracingExcludes: {
    "/*": [
      "node_modules/@*/**/*.wasm",
      "node_modules/miniflare/**/*.wasm",
      "node_modules/next-intl-swc-plugin-extractor/**/*.wasm",
      "node_modules/playwright-core/**/*.wasm",
      "node_modules/prisma/**/*.wasm",
    ],
  },
  // Shown by /api/health so a deploy can be matched to its commit.
  env: { KMEN_BUILD_ID: process.env.GITHUB_SHA?.slice(0, 7) ?? "local" },
  // Project memory lives in CLAUDE.md; keep `next dev` from writing AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);

// Bindings (Hyperdrive, R2, Queues, rate limits) in `next dev` via Miniflare.
void initOpenNextCloudflareForDev();
