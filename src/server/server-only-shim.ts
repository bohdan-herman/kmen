/**
 * Stand-in for the `server-only` package in the Wrangler bundle of worker.ts
 * (wrangler.jsonc `alias`). That package throws unless it is resolved with
 * the react-server condition, which only Next.js sets; the queue and cron
 * handlers are server code by definition and share the data layer with the
 * routes, so the guard has nothing to guard there. Next.js builds keep the
 * real package, so client bundles stay protected.
 */
export {};
