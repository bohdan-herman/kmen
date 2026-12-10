import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { clearToasts } from "@/shared/ui/toast";

// jsdom has no layout: scrolling is a no-op there, but the components call it.
Element.prototype.scrollIntoView = function scrollIntoView() {};
window.scrollTo = () => {};

afterEach(() => {
  cleanup();
  clearToasts();
});
