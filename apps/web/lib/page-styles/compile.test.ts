import { describe, expect, it } from 'vitest';
import { compilePageCss, styleSheetKey } from './compile';

// PLAN 1.10 (B1), ADR 0020: one stylesheet per page, compiled from the blocks' styles in the stored JSON.

const px = (value: number) => ({ value, unit: 'px' as const });
const block = (id: string, styles: unknown, props: Record<string, unknown> = {}) => ({
  type: 'Heading',
  props: { id, styles, ...props },
});

describe('compilePageCss', () => {
  it('writes the normal look on every device, then each state on every device', () => {
    const css = compilePageCss({
      root: { props: {} },
      content: [
        block('Heading-1', {
          mobile: { normal: { fontSize: px(30) } },
          desktop: { normal: { fontSize: px(44), textAlign: 'left' }, hover: { color: '#4338ca' } },
          ultraWide: { normal: { fontSize: px(56) } },
          wide: { normal: { fontSize: px(52) } },
          tablet: { focus: { color: { token: 'primary' } } },
        }),
      ],
    });

    expect(css).toBe(
      // Devices in order (base, larger, smaller); a later state wins at equal specificity whatever device it
      // comes from, as a press also matches :hover.
      '[data-oe-id="Heading-1"]{font-size:44px;text-align:left}' +
        '@media (min-width:1280px){[data-oe-id="Heading-1"]{font-size:52px}}' +
        '@media (min-width:1536px){[data-oe-id="Heading-1"]{font-size:56px}}' +
        '@media (max-width:767.98px){[data-oe-id="Heading-1"]{font-size:30px}}' +
        '[data-oe-id="Heading-1"]:hover{color:#4338ca}' +
        '@media (max-width:1023.98px){[data-oe-id="Heading-1"]:focus-visible{color:var(--primary)}}',
    );
  });

  it('writes a pressed look after a hover look from a smaller device', () => {
    const css = compilePageCss({
      content: [
        block('Button-1', {
          desktop: { active: { backgroundColor: '#000000' } },
          mobile: { hover: { backgroundColor: '#ffffff' } },
        }),
      ],
    });

    expect(css.indexOf(':active')).toBeGreaterThan(css.indexOf(':hover'));
  });

  it('includes the blocks nested in slots, in page order', () => {
    const css = compilePageCss({
      content: [
        {
          type: 'Section',
          props: {
            id: 'Section-1',
            styles: {
              desktop: {
                normal: { padding: { top: px(40), right: px(40), bottom: px(40), left: px(40) } },
              },
            },
            content: [
              {
                type: 'Columns',
                props: {
                  id: 'Columns-1',
                  styles: { desktop: { normal: { gridColumns: 3 } } },
                  items: [block('Heading-2', { desktop: { normal: { display: 'none' } } })],
                },
              },
            ],
          },
        },
      ],
    });

    expect(css).toBe(
      '[data-oe-id="Section-1"]{padding:40px 40px 40px 40px}' +
        '[data-oe-id="Columns-1"]{grid-template-columns:repeat(3, minmax(0, 1fr))}' +
        '[data-oe-id="Heading-2"]{display:none}',
    );
  });

  it('is empty for a page without styles or with something else than a page', () => {
    expect(compilePageCss({ content: [block('Heading-1', undefined)] })).toBe('');
    expect(compilePageCss(null)).toBe('');
    expect(compilePageCss({ content: 'x' })).toBe('');
  });

  it('never lets stored text into the stylesheet', () => {
    const attempts = [
      block('x"]{}body{display:none}[x="', { desktop: { normal: { display: 'none' } } }),
      block('</style><script>alert(1)</script>', { desktop: { normal: { display: 'none' } } }),
      block('Heading-ok', {
        desktop: {
          normal: {
            textAlign: '}</style><script>alert(1)</script>',
            color: '#000;background:url(https://evil.example)',
            fontSize: { value: 44, unit: 'px}@import url(x);' },
            backgroundColor: { token: 'primary', css: 'url(x)' },
          },
        },
      }),
    ];

    const css = compilePageCss({ content: attempts });

    expect(css).toBe('');
    for (const forbidden of ['<', '@import', 'url(', 'body']) expect(css).not.toContain(forbidden);
  });

  it('writes a block id once, even if the page repeats it', () => {
    const twice = [
      block('Heading-1', { desktop: { normal: { display: 'none' } } }),
      block('Heading-1', { desktop: { normal: { display: 'block' } } }),
    ];

    expect(compilePageCss({ content: twice })).toBe('[data-oe-id="Heading-1"]{display:none}');
  });

  it('counts everything it walks towards the limit, not only blocks', () => {
    const junk = Array.from({ length: 5000 }, () => ({ junk: true }));
    const late = block('Late', { desktop: { normal: { display: 'none' } } });

    expect(compilePageCss({ content: [...junk, late] })).toBe('');
  });

  it('names the stylesheet by its content, so React replaces it when it changes', () => {
    expect(styleSheetKey('a{b:c}')).toBe(styleSheetKey('a{b:c}'));
    expect(styleSheetKey('a{b:c}')).not.toBe(styleSheetKey('a{b:d}'));
    expect(styleSheetKey('a{b:c}')).toMatch(/^oe-page-[0-9a-z]+$/);
  });

  it('stops at a sane size instead of walking a huge or deeply nested page', () => {
    let deep: unknown = block('Deep', { desktop: { normal: { display: 'none' } } });
    for (let level = 0; level < 100; level += 1) {
      deep = { type: 'Group', props: { id: `Group-${level}`, items: [deep] } };
    }
    const many = Array.from({ length: 5000 }, (_, i) =>
      block(`Heading-${i}`, { desktop: { normal: { display: 'none' } } }),
    );

    expect(compilePageCss({ content: [deep] })).not.toContain('Deep');
    expect(compilePageCss({ content: many }).match(/data-oe-id/g)?.length).toBe(2000);
  });
});
