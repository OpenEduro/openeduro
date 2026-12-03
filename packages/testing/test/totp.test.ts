import { describe, expect, it } from 'vitest';
import { totpCode, totpSecretOf } from '../src/totp';

describe('totpCode (RFC 6238, for 2FA tests)', () => {
  it('matches the RFC test vector (SHA-1, T = 59 s)', () => {
    // RFC 6238 appendix B: the ASCII secret "12345678901234567890", 8-digit code 94287082.
    expect(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
  });

  it('reads the secret from an otpauth URI', () => {
    expect(
      totpSecretOf(
        'otpauth://totp/OpenEduro:anna%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=OpenEduro',
      ),
    ).toBe('JBSWY3DPEHPK3PXP');
  });
});
