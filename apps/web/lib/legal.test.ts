import { beforeEach, describe, expect, it, vi } from 'vitest';

// What is kept as the proof of a consent is the text that was shown (ADR 0042, 0044).

const getTranslations = vi.hoisted(() => vi.fn());
vi.mock('next-intl/server', () => ({ getTranslations }));
vi.mock('./auth', () => ({ getAuth: vi.fn() }));
vi.mock('./db', () => ({ getOrm: vi.fn() }));

const { tickedTexts } = await import('./legal');
const ticked = { terms: true, waiver: false, marketing: true };
const links = [{ document: 'terms', url: 'https://anna.example.com/regulamin' }] as const;

describe('tickedTexts', () => {
  beforeEach(() => {
    const own = Object.assign((key: string) => `own ${key}`, {
      markup: (key: string) => `own ${key}`,
    });
    getTranslations.mockResolvedValue(own);
  });

  it('keeps the platform’s own translations, as the cart and the account show them', async () => {
    expect(await tickedTexts(ticked, links, 'Akademia')).toEqual({
      terms: 'own agree.terms',
      withdrawal: null,
      marketing: 'own marketing',
    });
  });

  it('keeps the texts of a built page in the page’s language', async () => {
    const polish = await tickedTexts(ticked, links, 'Akademia', 'pl');
    expect(polish.terms).toMatch(/^Akceptuję regulamin/);
    expect(polish.marketing).toMatch(/^Chcę dostawać .*Akademia/);
    const english = await tickedTexts(ticked, links, 'Akademia', 'en');
    expect(english.terms).toMatch(/^I accept/);
  });
});
