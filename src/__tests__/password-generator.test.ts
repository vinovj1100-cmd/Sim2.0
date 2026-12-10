import { describe, expect, it } from 'vitest';
import { generateSecurePassword } from '@/lib/passwordGenerator';
import { validatePasswordStrength } from '@/lib/db';

describe('secure bootstrap password generator', () => {
  it('creates a cryptographically generated password satisfying the account policy', () => {
    const password = generateSecurePassword();
    expect(password).toHaveLength(24);
    expect(/[a-z]/.test(password)).toBe(true);
    expect(/[A-Z]/.test(password)).toBe(true);
    expect(/[0-9]/.test(password)).toBe(true);
    expect(/[^A-Za-z0-9]/.test(password)).toBe(true);
    expect(validatePasswordStrength(password, 'Admin')).toEqual({ ok: true });
  });

  it('supports a requested policy-compliant length and rejects invalid lengths', () => {
    expect(generateSecurePassword(16)).toHaveLength(16);
    expect(() => generateSecurePassword(15)).toThrow(RangeError);
    expect(() => generateSecurePassword(129)).toThrow(RangeError);
    expect(() => generateSecurePassword(16.5)).toThrow(RangeError);
  });
});
