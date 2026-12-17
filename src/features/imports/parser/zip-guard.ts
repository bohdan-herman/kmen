import { MAX_SHEETS, MAX_UNCOMPRESSED_BYTES } from "@/features/imports/schemas";

/**
 * Zip-bomb guard for XLSX (T-IN-10): reads the central directory before any
 * inflating and refuses archives that declare more than 150 MiB uncompressed
 * or more than 50 worksheets. Zip64 archives are refused outright — a
 * statement never needs one. Sizes in a hostile archive can lie; the 30 s
 * watchdog and the worker's own memory bound what is left.
 */
export type ZipCheck = { ok: true; uncompressedBytes: number; sheets: number } | { ok: false; code: "zip_invalid" | "zip_too_large" | "too_many_sheets" };

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;
const MAX_ENTRIES = 10_000;
const WORKSHEET = /^xl\/worksheets\/[^/]+\.xml$/;

function findEndOfCentralDirectory(view: DataView): number {
  const last = view.byteLength - EOCD_MIN;
  const first = Math.max(0, last - MAX_COMMENT);
  for (let offset = last; offset >= first; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      return offset;
    }
  }
  return -1;
}

export function checkZip(bytes: Uint8Array): ZipCheck {
  if (bytes.byteLength < EOCD_MIN) {
    return { ok: false, code: "zip_invalid" };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view);
  if (eocd === -1) {
    return { ok: false, code: "zip_invalid" };
  }
  const entries = view.getUint16(eocd + 10, true);
  const size = view.getUint32(eocd + 12, true);
  const start = view.getUint32(eocd + 16, true);
  if (entries === 0xffff || size === 0xffffffff || start === 0xffffffff) {
    return { ok: false, code: "zip_invalid" };
  }
  if (entries > MAX_ENTRIES || start + size > eocd) {
    return { ok: false, code: "zip_invalid" };
  }

  const decoder = new TextDecoder();
  let offset = start;
  let total = 0;
  let sheets = 0;
  for (let i = 0; i < entries; i += 1) {
    if (offset + 46 > eocd || view.getUint32(offset, true) !== CENTRAL_SIGNATURE) {
      return { ok: false, code: "zip_invalid" };
    }
    const uncompressed = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    if (uncompressed === 0xffffffff) {
      return { ok: false, code: "zip_invalid" };
    }
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    total += uncompressed;
    if (WORKSHEET.test(name)) {
      sheets += 1;
    }
    if (total > MAX_UNCOMPRESSED_BYTES) {
      return { ok: false, code: "zip_too_large" };
    }
    if (sheets > MAX_SHEETS) {
      return { ok: false, code: "too_many_sheets" };
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return { ok: true, uncompressedBytes: total, sheets };
}
