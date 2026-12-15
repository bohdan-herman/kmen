import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Next.js renders a `loading.tsx` with no props: a skeleton that reads
 * `params` throws during every client navigation, which the browser reports
 * as React error #441 (M9 review m20, the book's skeleton). Route values a
 * skeleton needs come from `useParams()` in a client leaf.
 */
const APP = join(__dirname, "../../src/app");

function loadingFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return loadingFiles(path);
    }
    return entry.name === "loading.tsx" ? [path] : [];
  });
}

describe("loading boundaries", () => {
  const files = loadingFiles(APP);

  it("exist", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files.map((file) => [relative(APP, file), file]))("%s takes no props", (_name, file) => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(/export default (async )?function \w+\(\)/);
  });
});
