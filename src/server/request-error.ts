import { errorFields, log } from "./log";

/** What Next.js passes to `onRequestError` that we may log: the route pattern, never the path (it can hold tokens). */
export interface RequestErrorContextLike {
  routePath: string;
  routeType: string;
}

/**
 * Logs a server error that reached an error boundary, with the digest the
 * user sees as "K-…", the route pattern and the safe error fields — so a code
 * reported from the UI can be found in Workers Logs (M1 review m14). The
 * request path is not logged: invitation links carry their token in it.
 */
export function logRequestError(error: unknown, method: string, context: RequestErrorContextLike): void {
  const digest =
    typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  log.error("request.error", {
    route: context.routePath,
    routeType: context.routeType,
    method,
    digest,
    ...errorFields(error),
  });
}
