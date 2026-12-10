import { z } from "zod";

/**
 * Zod for modules that reach the browser (schemas, shared helpers). The CSP
 * has no 'unsafe-eval' (ADR 0015); zod probes `Function("")` on the first
 * object parse to decide whether to compile parsers, and although it catches
 * the refusal, the browser still reports a CSP violation. Jitless parsing is
 * fast enough for form-sized input. On Workers zod skips the probe itself.
 */
z.config({ jitless: true });

export { z };
