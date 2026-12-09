/**
 * After `complete`, the workbench follows the import's matching job by
 * polling `GET /api/imports/{id}` (ADR 0011, architecture §7.2): every
 * second for the first five seconds, then every two, for at most a minute,
 * with `If-None-Match` so an unchanged status costs a 304. Matching that
 * takes longer carries on in the background; the library shows its result.
 */

export interface MatchProgress {
  step: number;
  of: number;
}

export interface MatchSummary {
  totalLines: number;
  matchedCount: number;
  exceptionCount: number;
  groupKeys: string[];
}

export type MatchOutcome = { kind: "ready"; summary: MatchSummary } | { kind: "failed" } | { kind: "timeout" };

export interface PollDeps {
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): number;
  onProgress(progress: MatchProgress): void;
}

export const POLL_FAST_MS = 1_000;
export const POLL_SLOW_MS = 2_000;
const FAST_FOR_MS = 5_000;
export const POLL_LIMIT_MS = 60_000;

interface StatusBody {
  status?: unknown;
  job?: { status?: unknown; progress?: { step?: unknown; of?: unknown } | null } | null;
  summary?: Partial<MatchSummary> | null;
}

function summaryOf(body: StatusBody): MatchSummary | null {
  const summary = body.summary;
  if (summary === null || summary === undefined) {
    return null;
  }
  const { totalLines, matchedCount, exceptionCount, groupKeys } = summary;
  if (typeof totalLines !== "number" || typeof matchedCount !== "number" || typeof exceptionCount !== "number" || !Array.isArray(groupKeys)) {
    return null;
  }
  return { totalLines, matchedCount, exceptionCount, groupKeys: groupKeys.filter((key): key is string => typeof key === "string") };
}

export async function pollMatching(orgId: string, importId: string, deps: PollDeps): Promise<MatchOutcome> {
  const started = deps.now();
  const url = `/api/imports/${importId}?orgId=${encodeURIComponent(orgId)}`;
  let etag: string | null = null;
  for (;;) {
    const elapsed = deps.now() - started;
    if (elapsed >= POLL_LIMIT_MS) {
      return { kind: "timeout" };
    }
    await deps.sleep(elapsed < FAST_FOR_MS ? POLL_FAST_MS : POLL_SLOW_MS);
    let response: Response;
    try {
      response = await deps.fetch(url, { credentials: "same-origin", headers: etag === null ? {} : { "If-None-Match": etag } });
    } catch {
      continue;
    }
    if (response.status === 304 || !response.ok) {
      continue;
    }
    etag = response.headers.get("etag");
    const body = (await response.json().catch(() => ({}))) as StatusBody;
    if (body.status === "ready") {
      const summary = summaryOf(body);
      if (summary !== null) {
        return { kind: "ready", summary };
      }
    }
    if (body.status === "failed" || body.job?.status === "dead") {
      return { kind: "failed" };
    }
    const progress = body.job?.progress;
    if (progress !== null && progress !== undefined && typeof progress.step === "number" && typeof progress.of === "number") {
      deps.onProgress({ step: progress.step, of: progress.of });
    }
  }
}

/** Share of matched lines, 0–1 (0 for an empty import). */
export function matchedShare(summary: MatchSummary): number {
  return summary.totalLines === 0 ? 0 : summary.matchedCount / summary.totalLines;
}

/** The workbench's success line over several imports: lines, matched share, exceptions and distinct inbox groups. */
export function combineSummaries(summaries: readonly MatchSummary[]): MatchSummary {
  return {
    totalLines: summaries.reduce((total, summary) => total + summary.totalLines, 0),
    matchedCount: summaries.reduce((total, summary) => total + summary.matchedCount, 0),
    exceptionCount: summaries.reduce((total, summary) => total + summary.exceptionCount, 0),
    groupKeys: [...new Set(summaries.flatMap((summary) => summary.groupKeys))].sort(),
  };
}
