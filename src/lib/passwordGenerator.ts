/**
 * Creates an unpredictable password using the browser's cryptographic RNG.
 * A character from each required character class is included before a secure
 * Fisher-Yates shuffle, so the result satisfies the first-admin password policy.
 */
const CHARACTER_GROUPS = [
  'abcdefghijklmnopqrstuvwxyz',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  '0123456789',
  '!@#$%^&*()-_=+[]{}:,.?',
] as const;
const ALL_CHARACTERS = CHARACTER_GROUPS.join('');

function randomIndex(max: number): number {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('A secure random number generator is unavailable in this browser.');
  }
  const range = 256 - (256 % max);
  const bytes = new Uint8Array(1);
  do {
    globalThis.crypto.getRandomValues(bytes);
  } while (bytes[0] >= range);
  return bytes[0] % max;
}

export function generateSecurePassword(length = 24): string {
  if (!Number.isInteger(length) || length < 16 || length > 128) {
    throw new RangeError('Password length must be an integer between 16 and 128.');
  }

  const characters = CHARACTER_GROUPS.map((group) => group[randomIndex(group.length)]);
  while (characters.length < length) {
    characters.push(ALL_CHARACTERS[randomIndex(ALL_CHARACTERS.length)]);
  }

  for (let i = characters.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [characters[i], characters[j]] = [characters[j], characters[i]];
  }
  return characters.join('');
}
