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

export interface TaggedSegment {
  /** The tag name of `<name>…</name>`, or null for plain text. */
  tag: string | null;
  text: string;
}

/**
 * Splits copy with next-intl-style rich tags (`<orgName>…</orgName>`) into
 * segments a client can render, without shipping the i18n runtime. Tags do
 * not nest; an unclosed tag stays plain text.
 */
export function taggedSegments(text: string): TaggedSegment[] {
  const segments: TaggedSegment[] = [];
  const pattern = /<(\w+)>(.*?)<\/\1>/gs;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const [whole, tag, inner] = match;
    if (match.index > last) {
      segments.push({ tag: null, text: text.slice(last, match.index) });
    }
    segments.push({ tag: tag ?? null, text: inner ?? "" });
    last = match.index + whole.length;
  }
  if (last < text.length) {
    segments.push({ tag: null, text: text.slice(last) });
  }
  return segments;
}
