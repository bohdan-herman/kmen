/**
 * What a file is, from its bytes rather than its name (ADR 0007): XLSX is a
 * zip (`PK\x03\x04`); CSV is text without NUL bytes in its first 64 KB.
 * Legacy `.xls` (OLE) and anything binary is refused.
 */
export type SniffResult = "xlsx" | "csv" | "unsupported" | "empty";

const CSV_PROBE_BYTES = 64 * 1024;

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export function hasNulByte(bytes: Uint8Array, limit = CSV_PROBE_BYTES): boolean {
  const end = Math.min(bytes.length, limit);
  for (let i = 0; i < end; i += 1) {
    if (bytes[i] === 0) {
      return true;
    }
  }
  return false;
}

export function sniff(bytes: Uint8Array): SniffResult {
  if (bytes.length === 0) {
    return "empty";
  }
  if (isZip(bytes)) {
    return "xlsx";
  }
  return hasNulByte(bytes) ? "unsupported" : "csv";
}
