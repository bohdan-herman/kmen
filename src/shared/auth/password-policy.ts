/**
 * Password rules shared by the sign-up form (instant feedback) and the server
 * (Better Auth enforces them; ADR 0006). Isomorphic and dependency-free so the
 * sign-in/sign-up pages stay inside their JS budget.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * A small list of passwords of 12+ characters that appear in public breach
 * corpora and Czech password lists. Not a substitute for a breach API; it
 * stops the obvious ones without a call to a third party.
 */
const BREACHED = new Set([
  "000000000000",
  "111111111111",
  "123123123123",
  "121212121212",
  "123456123456",
  "123456654321",
  "123456789012",
  "1234567890123",
  "12345678901234",
  "123456789123",
  "1234567891011",
  "987654321098",
  "1q2w3e4r5t6y",
  "1q2w3e4r5t6y7u",
  "1qaz2wsx3edc",
  "!qaz2wsx3edc",
  "q1w2e3r4t5y6",
  "zaq12wsxcde3",
  "1234qwerasdf",
  "1234567890qwerty",
  "qwerty123456",
  "qwerty12345678",
  "qwertyuiop12",
  "qwertyuiop123",
  "qwertyuiopasdf",
  "asdfghjkl123",
  "zxcvbnm12345",
  "abc123456789",
  "abcdefgh1234",
  "abcdefghijkl",
  "aaaaaaaaaaaa",
  "password1234",
  "password12345",
  "password123456",
  "passwordpassword",
  "p@ssw0rd1234",
  "passw0rd1234",
  "iloveyou1234",
  "iloveyouiloveyou",
  "welcome12345",
  "letmein12345",
  "changeme1234",
  "administrator",
  "trustno1trustno1",
  "sunshine1234",
  "football1234",
  "baseball1234",
  "princess1234",
  "superman1234",
  "starwars1234",
  "computer1234",
  "internet1234",
  "monkey123456",
  "dragon123456",
  "master123456",
  "michael12345",
  "heslo1234567",
  "heslo123456789",
  "hesloheslo12",
  "mojeheslo123",
  "tajneheslo12",
  "ahojahoj1234",
  "prahapraha12",
  "sparta123456",
  "slavia123456",
]);

export function isBreachedPassword(password: string): boolean {
  return BREACHED.has(password.trim().toLowerCase());
}

/** Characters still missing before a password is long enough (0 when it is). */
export function missingPasswordCharacters(password: string): number {
  return Math.max(0, PASSWORD_MIN_LENGTH - password.length);
}
