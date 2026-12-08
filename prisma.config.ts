import { config as loadDotenv } from "dotenv";
import { defineConfig } from "prisma/config";

// Prisma 7 does not read .env files on its own. Locally the owner URL comes
// from `.env.db` — deliberately not `.env`, which Next.js, OpenNext and
// Wrangler would load and bundle into the Worker. In CI it comes from the job
// environment.
loadDotenv({ path: ".env.db", quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Owner role over a direct (unpooled) connection: migrations only, never
    // used by the Worker (ADR 0003, ADR 0005). Optional so `prisma generate`
    // works without a database.
    url: process.env.DATABASE_URL_OWNER ?? "",
  },
});
