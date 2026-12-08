/**
 * Flags Tailwind arbitrary values (`p-[13px]`, `bg-[#fff]`, `[mask:none]`) in
 * `className`. Components use design tokens only; the exceptions are the ones
 * listed in docs/design/02-design-system.md §12. Inline `style` values computed
 * at runtime (virtual rows, progress, column widths) are not class names and
 * are not checked here.
 */

const ALLOWED = [
  // Grid templates documented per screen (inbox split, book layout).
  /^grid-cols-\[[^\]]+\]$/,
  // Device safe areas on phones.
  /^-?[a-z]+(?:-[a-z]+)*-\[env\(safe-area-inset-(?:top|right|bottom|left)\)\]$/,
  // The only fluid type: the landing headline.
  /^text-\[clamp\(1\.875rem,1\.2rem\+2\.5vw,2\.75rem\)\]$/,
];

/** Drops variants (`md:hover:`) and the important / negative prefixes. */
export function utilityOf(token) {
  let depth = 0;
  let lastColon = -1;
  for (let i = 0; i < token.length; i += 1) {
    const char = token[i];
    if (char === "[" || char === "(") depth += 1;
    else if (char === "]" || char === ")") depth -= 1;
    else if (char === ":" && depth === 0) lastColon = i;
  }
  return token.slice(lastColon + 1).replace(/^!/, "").replace(/!$/, "");
}

export function isDisallowedClass(token) {
  const utility = utilityOf(token);
  if (!utility.includes("[")) return false;
  return !ALLOWED.some((pattern) => pattern.test(utility.replace(/^-/, "")) || pattern.test(utility));
}

function classStrings(node) {
  if (!node) return [];
  if (node.type === "Literal" && typeof node.value === "string") return [{ node, text: node.value }];
  if (node.type === "JSXExpressionContainer") return classStrings(node.expression);
  if (node.type === "TemplateLiteral") return node.quasis.map((quasi) => ({ node: quasi, text: quasi.value.cooked ?? "" }));
  if (node.type === "ConditionalExpression") return [...classStrings(node.consequent), ...classStrings(node.alternate)];
  if (node.type === "LogicalExpression") return classStrings(node.right);
  return [];
}

const rule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow Tailwind arbitrary values outside the documented exceptions" },
    schema: [],
    messages: {
      arbitrary: "Arbitrary Tailwind value '{{token}}': use a design token (docs/design/02-design-system.md §12).",
    },
  },
  create(context) {
    return {
      JSXAttribute(attribute) {
        if (attribute.name.type !== "JSXIdentifier" || attribute.name.name !== "className") return;
        for (const { node, text } of classStrings(attribute.value)) {
          for (const token of text.split(/\s+/).filter(Boolean)) {
            if (isDisallowedClass(token)) {
              context.report({ node, messageId: "arbitrary", data: { token } });
            }
          }
        }
      },
    };
  },
};

export default rule;
