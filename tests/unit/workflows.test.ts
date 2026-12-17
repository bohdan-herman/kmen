import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/*
 * A job that uses a GitHub environment gets that environment's secrets (the
 * Neon owner URL, the Cloudflare token). Such a job must run from main only,
 * whatever triggered the workflow (SEC-14, T-SC-03).
 */

const DIR = join(process.cwd(), ".github", "workflows");
const MAIN_ONLY = "github.ref == 'refs/heads/main'";

interface Job {
  name: string;
  lines: string[];
}

/** The top-level jobs of a workflow, each with its own lines (indentation-based, no YAML parser needed). */
function jobsOf(source: string): Job[] {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line === "jobs:");
  const jobs: Job[] = [];
  for (const line of lines.slice(start + 1)) {
    const header = /^ {2}([\w-]+):\s*$/.exec(line);
    if (header?.[1] !== undefined) {
      jobs.push({ name: header[1], lines: [] });
    } else if (/^\S/.test(line)) {
      break;
    } else {
      jobs.at(-1)?.lines.push(line);
    }
  }
  return jobs;
}

describe("workflows with environment secrets", () => {
  const files = readdirSync(DIR).filter((file) => file.endsWith(".yml"));

  it.each(files)("%s: every job with an environment runs from main only", (file) => {
    for (const job of jobsOf(readFileSync(join(DIR, file), "utf8"))) {
      if (job.lines.some((line) => /^ {4}environment:/.test(line))) {
        const condition = job.lines.find((line) => /^ {4}if:/.test(line));
        expect(condition, `${file} › ${job.name}`).toContain(MAIN_ONLY);
      }
    }
  });

  it("finds the deploy job (the check is not vacuous)", () => {
    const jobs = jobsOf(readFileSync(join(DIR, "deploy-preview.yml"), "utf8"));
    expect(jobs.filter((job) => job.lines.some((line) => /^ {4}environment:/.test(line))).map((job) => job.name)).toEqual(["deploy"]);
  });
});
