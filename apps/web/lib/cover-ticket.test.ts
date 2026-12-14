import { randomBytes } from 'node:crypto';
import { createSecretBox } from '@openeduro/platform';
import { describe, expect, it } from 'vitest';
import { coverTicket, coverUpload } from './cover-ticket';

const box = createSecretBox(randomBytes(32));
const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const FILE = '33333333-3333-4333-8333-333333333333';

// ADR 0035: only an upload this platform started as a cover can be completed or aborted as one.
describe('cover tickets', () => {
  it('give back the file of an upload started as a cover', () => {
    expect(coverUpload(box, TENANT, coverTicket(box, TENANT, FILE))).toBe(FILE);
  });

  it('refuse a bare file id, as a page image or a lesson file would be', () => {
    expect(coverUpload(box, TENANT, FILE)).toBeNull();
  });

  it('refuse a ticket of another platform', () => {
    expect(coverUpload(box, OTHER, coverTicket(box, TENANT, FILE))).toBeNull();
  });

  it('refuse a forged or damaged ticket', () => {
    const ticket = coverTicket(box, TENANT, FILE);
    expect(coverUpload(box, TENANT, `${ticket.slice(0, -2)}xx`)).toBeNull();
    expect(coverUpload(box, TENANT, 42)).toBeNull();
  });
});
