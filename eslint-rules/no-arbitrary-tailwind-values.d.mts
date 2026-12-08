import type { Rule } from "eslint";

declare const rule: Rule.RuleModule;
export default rule;
export function utilityOf(token: string): string;
export function isDisallowedClass(token: string): boolean;
