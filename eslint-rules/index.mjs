import noArbitraryTailwindValues from "./no-arbitrary-tailwind-values.mjs";

/** Project-specific lint rules. */
const plugin = {
  meta: { name: "kmen" },
  rules: {
    "no-arbitrary-tailwind-values": noArbitraryTailwindValues,
  },
};

export default plugin;
