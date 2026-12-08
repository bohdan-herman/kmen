import type { Instrumentation } from "next";

import { logRequestError } from "@/server/request-error";

/** Every server error Next.js reports, logged with its digest (see src/server/request-error.ts). */
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  logRequestError(error, request.method, context);
};
