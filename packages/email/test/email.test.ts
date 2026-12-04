import { describe, expect, it } from 'vitest';
import { senderAddress } from '../src/index';

describe('the sender of an email (ADR 0028: student emails carry the platform name)', () => {
  it("keeps the installation's sender without a name, and puts a platform's name before its address", () => {
    expect(senderAddress('OpenEduro <no-reply@example.com>')).toEqual({
      name: 'OpenEduro',
      address: 'no-reply@example.com',
    });
    expect(senderAddress('no-reply@example.com', 'Akademia Anny')).toEqual({
      name: 'Akademia Anny',
      address: 'no-reply@example.com',
    });
    expect(senderAddress('OpenEduro <no-reply@example.com>', 'Akademia Anny')).toEqual({
      name: 'Akademia Anny',
      address: 'no-reply@example.com',
    });
  });

  it('never lets a name break the header: line breaks and angle brackets are dropped', () => {
    expect(senderAddress('a@example.com', 'Evil\r\nBcc: x@example.com <y>').name).toBe(
      'Evil Bcc: x@example.com y',
    );
  });
});
