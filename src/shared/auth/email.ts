/**
 * E-mail as the auth server expects it: trimmed, with an internationalised
 * domain in its ASCII (punycode) form, so `petra@javor-partneři.cz` signs up
 * and signs in (04-screens §1 "Edge content"). The local part is left as
 * typed; the server rejects what it cannot accept and the form says so.
 */
export function toAsciiEmail(input: string): string {
  const email = input.trim();
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) {
    return email;
  }
  try {
    const domain = new URL(`http://${email.slice(at + 1)}`).hostname;
    return `${email.slice(0, at)}@${domain}`;
  } catch {
    return email;
  }
}
