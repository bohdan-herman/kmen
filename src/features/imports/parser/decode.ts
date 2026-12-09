import type { Encoding } from "@/features/imports/schemas";

export interface DecodedText {
  text: string;
  encoding: Encoding;
  /** True when the bytes were not valid UTF-8 and Windows-1250 was assumed. */
  guessed: boolean;
}

function hasUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

/**
 * CSV bytes to text (ADR 0008): a UTF-8 BOM means UTF-8; otherwise strict
 * UTF-8, and Windows-1250 when that fails — Czech exports without a BOM are
 * almost always one of the two. The user can override the choice. SheetJS's
 * codepage tables are never loaded: `TextDecoder` knows Windows-1250.
 */
export function decodeText(bytes: Uint8Array, override?: Encoding): DecodedText {
  if (override !== undefined) {
    return { text: new TextDecoder(override).decode(bytes), encoding: override, guessed: false };
  }
  if (hasUtf8Bom(bytes)) {
    return { text: new TextDecoder("utf-8").decode(bytes), encoding: "utf-8", guessed: false };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8", guessed: false };
  } catch {
    return { text: new TextDecoder("windows-1250").decode(bytes), encoding: "windows-1250", guessed: true };
  }
}
