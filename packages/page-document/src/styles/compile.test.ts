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

  it('writes the layout of a flex container', () => {
    const css = compilePageCss({
      content: [
        block('Container-1', {
          desktop: {
            normal: {
              display: 'flex',
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: px(24),
            },
          },
          mobile: { normal: { flexDirection: 'column', gap: { value: 1, unit: 'rem' } } },
        }),
      ],
    });

    expect(css).toBe(
      '[data-oe-id="Container-1"]{display:flex;flex-direction:row;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:24px}' +
        '@media (max-width:767.98px){[data-oe-id="Container-1"]{flex-direction:column;gap:1rem}}',
    );
  });

  it('writes a table’s column widths and row heights as rules for its parts, per device', () => {
    const percent = (value: number) => ({ value, unit: '%' as const });
    const css = compilePageCss({
      content: [
        block('Table-1', {
          desktop: {
            normal: {
              fontSize: px(16),
              columnWidths: [null, percent(30), percent(20)],
              rowHeights: [px(48), null],
            },
          },
          // A device that sets the widths sets all of them: the others go back to automatic.
          mobile: { normal: { columnWidths: [percent(50), null, null] } },
        }),
      ],
    });

    expect(css).toBe(
      '[data-oe-id="Table-1"]{font-size:16px}' +
        '[data-oe-id="Table-1"] tr>:nth-child(1){width:auto}' +
        '[data-oe-id="Table-1"] tr>:nth-child(2){width:30%}' +
        '[data-oe-id="Table-1"] tr>:nth-child(3){width:20%}' +
        '[data-oe-id="Table-1"] [data-oe-row="0"]{height:48px}' +
        '[data-oe-id="Table-1"] [data-oe-row="1"]{height:auto}' +
        '@media (max-width:767.98px){' +
        '[data-oe-id="Table-1"] tr>:nth-child(1){width:50%}' +
        '[data-oe-id="Table-1"] tr>:nth-child(2){width:auto}' +
        '[data-oe-id="Table-1"] tr>:nth-child(3){width:auto}}',
    );
  });

  it('writes at most 10,000 rules for the parts of the page’s blocks', () => {
    const rows = Array.from({ length: 200 }, () => px(40));
    const tables = Array.from({ length: 60 }, (_, index) =>
      block(`Table-${index}`, { desktop: { normal: { rowHeights: rows } } }),
    );
    const css = compilePageCss({ content: tables });
    expect(css.match(/data-oe-row/g)).toHaveLength(10_000);
  });

  it('drops sizes out of range or past the table’s limits', () => {
    const many = Array.from({ length: 21 }, () => ({ value: 5, unit: '%' }));
    expect(
      compilePageCss({
        content: [
          block('Table-1', { desktop: { normal: { columnWidths: many } } }),
          block('Table-2', { desktop: { normal: { columnWidths: [{ value: 150, unit: '%' }] } } }),
          block('Table-3', { desktop: { normal: { rowHeights: [{ value: 5, unit: 'px' }] } } }),
          block('Table-4', { desktop: { normal: { rowHeights: [{ value: 40, unit: 'em' }] } } }),
        ],
      }),
    ).toBe('');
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

  it('writes transitions only for visitors who have not asked for reduced motion (B3)', () => {
    const fade = [{ property: 'opacity', duration: 200, easing: 'ease', delay: 0 }];
    const css = compilePageCss({
      content: [
        block('Button-1', {
          desktop: { normal: { opacity: 0.9, transition: fade }, hover: { opacity: 1 } },
          mobile: { normal: { transition: [] } },
        }),
      ],
    });

    expect(css).toBe(
      '[data-oe-id="Button-1"]{opacity:0.9}' +
        '@media (prefers-reduced-motion:no-preference){[data-oe-id="Button-1"]{transition:opacity 200ms ease 0ms}}' +
        '@media (max-width:767.98px){@media (prefers-reduced-motion:no-preference){[data-oe-id="Button-1"]{transition:none}}}' +
        '[data-oe-id="Button-1"]:hover{opacity:1}',
    );
  });

  it('writes at most 50,000 declarations for the whole page (B3)', () => {
    const look = {
      opacity: 0.5,
      zIndex: 1,
      order: 1,
      flexGrow: 1,
      flexShrink: 1,
      fontWeight: 600,
      fontStyle: 'italic',
      cursor: 'pointer',
      position: 'relative',
      overflowX: 'auto',
    };
    const blocks = Array.from({ length: 2000 }, (_, index) =>
      block(`Heading-${index}`, {
        desktop: { normal: look, hover: look },
        tablet: { normal: look },
      }),
    );

    const css = compilePageCss({ content: blocks });
    // Every declaration follows `{` or `;`; a selector's `:hover` follows a `]`.
    const declarations = (css.match(/[{;][a-z-]+:/g) ?? []).length;
    expect(declarations).toBe(50_000);
  });

  it('never lets stored text into the stylesheet through the properties of B3', () => {
    const css = compilePageCss({
      content: [
        block('Heading-ok', {
          desktop: {
            normal: {
              fontFamily: 'x;}body{display:none',
              transform: { rotate: '1deg;}body{x' },
              boxShadow: [
                { x: px(0), y: px(0), blur: px(0), spread: px(0), color: 'url(x)', inset: false },
              ],
              transition: [{ property: 'all;}body{', duration: 1, easing: 'ease', delay: 0 }],
              backgroundGradient: {
                kind: 'linear',
                angle: 0,
                stops: [{ color: '#fff', position: 0 }],
              },
              cursor: 'url(https://evil.example), auto',
              margin: { top: 'auto;}', right: 'auto', bottom: 'auto', left: 'auto' },
            },
          },
        }),
      ],
    });

    expect(css).toBe('');
  });

  it('writes the page’s CSS first, then classes before blocks, then the blocks’ own CSS (B4)', () => {
    const css = compilePageCss({
      root: {
        props: {
          css: 'body { color: #333 }',
          classes: [
            { id: 'brand', name: 'Marka', styles: { desktop: { normal: { fontSize: px(20) } } } },
          ],
        },
      },
      content: [
        block(
          'Heading-1',
          { desktop: { normal: { textAlign: 'center' } } },
          { classes: ['brand'], css: { desktop: 'color: red', mobile: 'color: blue' } },
        ),
      ],
    });

    expect(css).toBe(
      '.oe-page{color:#333}' +
        '.oe-class-brand{font-size:20px}[data-oe-id="Heading-1"]{text-align:center}' +
        '[data-oe-id="Heading-1"]{color:red}' +
        '@media (max-width:767.98px){[data-oe-id="Heading-1"]{color:blue}}',
    );
  });

  it('writes a class’s devices and states like a block’s (B4)', () => {
    const css = compilePageCss({
      root: {
        props: {
          classes: [
            {
              id: 'cta',
              name: 'CTA',
              styles: {
                desktop: { normal: { color: '#fff' }, hover: { color: '#000' } },
                mobile: { normal: { fontSize: px(14) } },
              },
            },
          ],
        },
      },
      content: [],
    });

    expect(css).toBe(
      '.oe-class-cta{color:#fff}' +
        '@media (max-width:767.98px){.oe-class-cta{font-size:14px}}' +
        '.oe-class-cta:hover{color:#000}',
    );
  });

  it('never lets custom CSS or a class carry stored text into the stylesheet (B4)', () => {
    const css = compilePageCss({
      root: {
        props: {
          css: '@import url(https://evil.example/x.css); body { background: url(x) }',
          classes: [
            { id: 'x"]{}body{', name: 'x', styles: { desktop: { normal: { color: '#000' } } } },
          ],
        },
      },
      content: [
        block(
          'Heading-1',
          {},
          { css: { desktop: '& { behavior: url(x) } </style>', bogus: 'color:red' } },
        ),
      ],
    });

    expect(css).toBe('');
  });

  it('reads no more than 100,000 characters of the blocks’ own CSS on a page (B4)', () => {
    const text = Array.from({ length: 600 }, (_, index) => `--v${index}: 1px`).join(';');
    const blocks = Array.from({ length: 20 }, (_, index) =>
      block(`Heading-${index}`, {}, { css: { desktop: text } }),
    );

    const css = compilePageCss({ content: blocks });
    expect(css).toContain('[data-oe-id="Heading-0"]');
    expect(css).not.toContain('[data-oe-id="Heading-19"]');
  });

  it('counts custom CSS towards the page’s 50,000 declarations (B4)', () => {
    const declarations = Array.from({ length: 300 }, (_, index) => `--v${index}: 1px`).join(';');
    const blocks = Array.from({ length: 200 }, (_, index) =>
      block(`Heading-${index}`, {}, { css: { desktop: declarations } }),
    );

    const css = compilePageCss({ content: blocks });
    expect((css.match(/--v\d+:/g) ?? []).length).toBeLessThanOrEqual(50_000);
    expect(css).toContain('[data-oe-id="Heading-0"]');
  });

  it('writes a block id once, even if the page repeats it', () => {
    const twice = [
      block('Heading-1', { desktop: { normal: { display: 'none' } } }),
      block('Heading-1', { desktop: { normal: { display: 'block' } } }),
    ];

    expect(compilePageCss({ content: twice })).toBe('[data-oe-id="Heading-1"]{display:none}');
  });

  it('counts everything it walks towards the item limit, not only blocks', () => {
    const junk = Array.from({ length: 25_000 }, () => ({ junk: true }));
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
