/**
 * Czech company id (IČO): eight digits whose last digit is a mod-11 check
 * digit over the first seven, weighted 8…2 (04-screens §8). Shared by the
 * client form and the server schema.
 */
export function isValidIco(value: string): boolean {
  if (!/^\d{8}$/.test(value)) {
    return false;
  }
  const digits = Array.from(value, Number);
  const sum = digits.slice(0, 7).reduce((total, digit, index) => total + digit * (8 - index), 0);
  const remainder = sum % 11;
  const check = remainder === 0 ? 1 : remainder === 1 ? 0 : 11 - remainder;
  return digits[7] === check;
}
