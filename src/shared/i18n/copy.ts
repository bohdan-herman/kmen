/**
 * Client components on the auth pages get their copy as props rendered on
 * the server, so those pages ship no i18n runtime (ADR 0016). Runtime values
 * stay as `{name}` placeholders; plural copy is rendered once per count.
 */

/** Fills the `{name}` placeholders of server-rendered copy. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Plural copy rendered on the server for every count 0…n the component can
 * show, indexed by count.
 */
export type CountedCopy = readonly string[];

export function counted(copy: CountedCopy, count: number): string {
  return copy[count] ?? "";
}
