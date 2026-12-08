import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental cache, tag cache or queue overrides: every route renders
// dynamically and nothing is cached by Next (ADR 0002).
export default defineCloudflareConfig({});
