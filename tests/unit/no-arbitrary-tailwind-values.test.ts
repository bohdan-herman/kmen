import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import rule from "../../eslint-rules/no-arbitrary-tailwind-values.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run("no-arbitrary-tailwind-values", rule, {
  valid: [
    { code: `<div className="bg-canvas p-4 text-fg-muted md:px-6" />` },
    { code: `<div className="h-(--k-control-md) duration-(--k-dur-2) translate-y-px -translate-y-px" />` },
    { code: `<div className="grid grid-cols-[minmax(0,1fr)_30rem]" />` },
    { code: `<div className="pb-[env(safe-area-inset-bottom)] md:pt-[env(safe-area-inset-top)]" />` },
    { code: `<h1 className="text-[clamp(1.875rem,1.2rem+2.5vw,2.75rem)]" />` },
    { code: `<div className={active ? "bg-selected" : "bg-canvas"} />` },
    { code: `<div style={{ transform: "translateY(32px)" }} />` },
  ],
  invalid: [
    { code: `<div className="p-[13px]" />`, errors: [{ messageId: "arbitrary", data: { token: "p-[13px]" } }] },
    { code: `<div className="hover:bg-[#fff] text-fg" />`, errors: [{ messageId: "arbitrary" }] },
    { code: `<div className="[mask-type:luminance]" />`, errors: [{ messageId: "arbitrary" }] },
    { code: `<div className={\`p-2 \${x} w-[37rem]\`} />`, errors: [{ messageId: "arbitrary" }] },
    { code: `<div className={open ? "z-[999]" : "z-(--k-z-nav)"} />`, errors: [{ messageId: "arbitrary" }] },
    { code: `<div className={ready && "!mt-[3px]"} />`, errors: [{ messageId: "arbitrary" }] },
    { code: `<div className="text-[clamp(1rem,2vw,3rem)]" />`, errors: [{ messageId: "arbitrary" }] },
  ],
});
