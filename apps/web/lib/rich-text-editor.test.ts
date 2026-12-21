import { describe, expect, it } from 'vitest';
import { linkTarget } from './rich-text-editor';

// ADR 0035: the long description's link dialog. The allowlist checks the stored HTML again on save and on render.
describe('linkTarget', () => {
  it('keeps web and mail links, site paths and page anchors', () => {
    expect(linkTarget('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(linkTarget('  mailto:anna@example.com ')).toBe('mailto:anna@example.com');
    expect(linkTarget('/kursy/start')).toBe('/kursy/start');
    expect(linkTarget('#opinie')).toBe('#opinie');
  });

  it('adds https to an address typed without a scheme', () => {
    expect(linkTarget('example.com/oferta')).toBe('https://example.com/oferta');
    expect(linkTarget('www.example.com')).toBe('https://www.example.com/');
  });

  it('refuses scripts, other schemes, protocol-relative and empty input', () => {
    expect(linkTarget('javascript:alert(1)')).toBeNull();
    expect(linkTarget(' JavaScript:alert(1)')).toBeNull();
    expect(linkTarget('data:text/html,<b>')).toBeNull();
    expect(linkTarget('tel:+48123456789')).toBeNull();
    expect(linkTarget('//evil.example')).toBeNull();
    expect(linkTarget('   ')).toBeNull();
    expect(linkTarget('not a link')).toBeNull();
  });
});
