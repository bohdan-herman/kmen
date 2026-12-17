/**
 * Text → Windows-1250 bytes, for the CSV layouts Czech insurers still export
 * that way (Rosnička, Mlýnská). The table is the inverse of the platform's own
 * decoder, so writer and parser agree by construction.
 */
const decoder = new TextDecoder("windows-1250");
const TABLE = new Map<string, number>();
for (let byte = 0; byte < 256; byte += 1) {
  const char = decoder.decode(Uint8Array.of(byte));
  if (char !== "�" && !TABLE.has(char)) {
    TABLE.set(char, byte);
  }
}

export function encodeWindows1250(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  let length = 0;
  for (const char of text) {
    const byte = TABLE.get(char);
    if (byte === undefined) {
      throw new Error(`U+${(char.codePointAt(0) ?? 0).toString(16).padStart(4, "0")} has no Windows-1250 byte`);
    }
    bytes[length] = byte;
    length += 1;
  }
  return bytes.slice(0, length);
}
