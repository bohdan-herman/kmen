import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { clearToasts } from "@/shared/ui/toast";

// jsdom has no layout: scrolling is a no-op there, but the components call it.
Element.prototype.scrollIntoView = function scrollIntoView() {};
window.scrollTo = () => {};
// jsdom has no media queries either: tests render the desktop layout (every `min-width` query matches)
// unless a test sets `window.__viewportWidth`.
window.matchMedia = (query: string) => {
  const width = (window as { __viewportWidth?: number }).__viewportWidth ?? 1440;
  const min = /min-width:\s*([\d.]+)(rem|px)/.exec(query);
  const minPx = min === null ? 0 : Number(min[1]) * (min[2] === "rem" ? 16 : 1);
  return {
    matches: width >= minPx,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  } satisfies MediaQueryList;
};

afterEach(() => {
  delete (window as { __viewportWidth?: number }).__viewportWidth;
  cleanup();
  clearToasts();
});
