/**
 * Compares two secrets without leaking, through timing, how much of them
 * matched. Both values are hashed first, so the comparison always runs over
 * 32 bytes whatever their lengths (a length check would leak the length).
 * Portable WebCrypto: the same code runs in workerd and in Node tests.
 */
export async function secretsEqual(presented: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(presented)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) {
    // Both digests are 32 bytes; `?? 0` only satisfies noUncheckedIndexedAccess.
    difference |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return difference === 0;
}
