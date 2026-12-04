import { describe, expect, it } from 'vitest';
import { CUSTOM_CSS_LIMITS, sanitizeBlockCss, sanitizePageCss } from './custom-css';

// PLAN 1.10 (B4), ADR 0020 and 0026: a creator's own CSS. It is parsed and written again from the syntax tree only,
// against allowlists, with every selector scoped; whatever is refused is named with its line, never silently kept.

const SCOPE = '[data-oe-id="Heading-1"]';
const block = (text: string) => sanitizeBlockCss(text, SCOPE, 'oe-Heading-1');
const page = (text: string) => sanitizePageCss(text, 'oe-page');
const reasons = (text: string, sanitize = block) =>
  sanitize(text).problems.map((problem) => problem.reason);

describe('a block’s own CSS', () => {
  it('applies a list of declarations to the block itself', () => {
    expect(block('color: red;\n  margin: 0 auto !important')).toEqual({
      css: `${SCOPE}{color:red;margin:0 auto!important}`,
      declarations: 2,
      problems: [],
    });
  });

  it('scopes every rule to the block: & is the block, other selectors are inside it', () => {
    expect(
      block(
        '& { color: red } &:hover { color: blue } p { margin: 0 } & > a, li em { color: green }',
      ).css,
    ).toBe(
      `${SCOPE}{color:red}${SCOPE}:hover{color:blue}${SCOPE} p{margin:0}` +
        `${SCOPE}>a,${SCOPE} li em{color:green}`,
    );
  });

  it('keeps media and support queries, and functional pseudo-classes, within the scope', () => {
    expect(block('@media (min-width: 600px) { :is(h1, h2) span:not(.x) { color: red } }').css).toBe(
      `@media (min-width:600px){${SCOPE} :is(h1,h2) span:not(.x){color:red}}`,
    );
    expect(block('@supports (display: grid) { & { display: grid } }').css).toBe(
      `@supports (display:grid){${SCOPE}{display:grid}}`,
    );
  });

  it('refuses a selector whose element is outside the block', () => {
    expect(block('& + p { color: red } & ~ p { color: red } p + q { color: blue }')).toEqual({
      css: `${SCOPE} p+q{color:blue}`,
      declarations: 1,
      problems: [
        { line: 1, reason: 'selector', subject: '&+p' },
        { line: 1, reason: 'selector', subject: '&~p' },
      ],
    });
    expect(reasons(':is(&) p { color: red }')).toEqual(['selector']);
  });

  it('names keyframes for the block and follows them in animations', () => {
    expect(
      block('@keyframes spin { to { transform: rotate(1turn) } } & { animation: spin 1s linear }')
        .css,
    ).toBe(
      '@keyframes oe-Heading-1-spin{to{transform:rotate(1turn)}}' +
        `${SCOPE}{animation:oe-Heading-1-spin 1s linear}`,
    );
  });

  it('allows custom properties and var(), checked like any value', () => {
    expect(block('--gap: calc(10px + 2%); gap: var(--gap)').css).toBe(
      `${SCOPE}{--gap:calc(10px + 2%);gap:var(--gap)}`,
    );
  });

  it('says that declarations beside rules need a rule of their own', () => {
    expect(reasons('color: red; p { margin: 0 }')).toContain('syntax');
  });

  it('is empty for an empty text', () => {
    expect(block('  \n ')).toEqual({ css: '', declarations: 0, problems: [] });
  });
});

describe('the page’s CSS', () => {
  it('is scoped to the page; html, body and :root are the page itself, with one class’s weight over the base look', () => {
    expect(
      page(
        'body { color: red } html body p { margin: 0 } :root { --brand: #4f46e5 } * { box-sizing: border-box } h2 { color: var(--brand) }',
      ).css,
    ).toBe(
      '.oe-page{color:red}:where(.oe-page) p{margin:0}.oe-page{--brand:#4f46e5}' +
        ':where(.oe-page) *{box-sizing:border-box}:where(.oe-page) h2{color:var(--brand)}',
    );
  });

  it('refuses a selector beside the page, also one that starts with a combinator', () => {
    expect(reasons('body + p { color: red }', page)).toEqual(['selector']);
    expect(page('~ x { color: red } + y { color: red } > z { color: blue }')).toEqual({
      css: ':where(.oe-page)>z{color:blue}',
      declarations: 1,
      problems: [
        { line: 1, reason: 'selector', subject: '~x' },
        { line: 1, reason: 'selector', subject: '+y' },
      ],
    });
    expect(page('~ x, + y { display: none }').css).toBe('');
  });

  it('names its keyframes for the page', () => {
    expect(page('@keyframes fade { from { opacity: 0 } }').css).toBe(
      '@keyframes oe-page-fade{from{opacity:0}}',
    );
  });
});

describe('what never reaches the stylesheet', () => {
  it.each([
    ['@import url(x);', 'atRule'],
    ['@import "x.css";', 'atRule'],
    ['@font-face { font-family: x; src: url(x) }', 'atRule'],
    ['@layer base { p { color: red } }', 'atRule'],
    ['@namespace svg url(http://www.w3.org/2000/svg);', 'atRule'],
    ['@charset "utf-8";', 'atRule'],
    ['@property --x { syntax: "<length>"; inherits: false; initial-value: 0px }', 'atRule'],
    ['@page { margin: 0 }', 'atRule'],
    ['& { background: url(x) }', 'value'],
    ['& { background: url("https://evil.example/x.png") }', 'value'],
    ['& { background-image: image-set("x.png" 1x) }', 'value'],
    ['& { content: attr(title) }', 'value'],
    ['& { width: expression(alert(1)) }', 'value'],
    ['& { background: \\75rl(x) }', 'value'],
    ['& { --x: url(x) }', 'value'],
    ['& { color: 12px }', 'value'],
    ['& { behavior: url(x.htc) }', 'property'],
    ['& { -moz-binding: url(x.xml#y) }', 'property'],
    ['& { \\62 ehavior: x }', 'property'],
    ['& { not-a-property: 1 }', 'property'],
    ['& { content: "\\3c/style\\3e" }', 'unsafe'],
    ['[title="<b>"] { color: red }', 'unsafe'],
    ['@media (width < 600px) { & { color: red } }', 'unsafe'],
    ['@\\69mport url(x);', 'atRule'],
    ['@media screen { @import url(x); }', 'atRule'],
    ['& { background: URL(x) }', 'value'],
    ['& { background: u/**/rl(x) }', 'value'],
    ['& { background: -webkit-image-set("x.png" 1x) }', 'value'],
    ['& { mask: url(#m) }', 'value'],
  ])('%s', (text, reason) => {
    const sanitized = block(text);
    expect(sanitized.problems.map((problem) => problem.reason)).toContain(reason);
    for (const forbidden of [
      'url(',
      'image-set',
      'attr(',
      'expression',
      'behavior',
      'binding',
      '<',
      '@import',
    ]) {
      expect(sanitized.css).not.toContain(forbidden);
    }
  });

  it('drops comments, so nothing hides in them', () => {
    expect(block('& { color: red } /* </style><script>alert(1)</script> */').css).toBe(
      `${SCOPE}{color:red}`,
    );
  });

  it('names the line of each problem', () => {
    expect(block('& { color: red }\n& { colr: red }\n& {\n  color: 12px\n}').problems).toEqual([
      { line: 2, reason: 'property', subject: 'colr' },
      { line: 4, reason: 'value', subject: 'color' },
    ]);
  });
});

describe('limits', () => {
  it('refuses a text longer than the limit, whole', () => {
    const long = `& { color: red; }${' '.repeat(CUSTOM_CSS_LIMITS.blockLength)}`;
    expect(block(long)).toEqual({
      css: '',
      declarations: 0,
      problems: [{ line: 1, reason: 'length', subject: String(CUSTOM_CSS_LIMITS.blockLength) }],
    });
    expect(page('p{}'.repeat(CUSTOM_CSS_LIMITS.pageLength)).css).toBe('');
  });

  it('keeps no more rules than the limit', () => {
    const many = Array.from(
      { length: CUSTOM_CSS_LIMITS.blockRules + 5 },
      (_, index) => `.r${index}{color:red}`,
    );
    const sanitized = block(many.join(''));
    expect(sanitized.css.match(/color:red/g)).toHaveLength(CUSTOM_CSS_LIMITS.blockRules);
    expect(sanitized.problems.map((problem) => problem.reason)).toEqual(['count']);
  });

  it('stops at a limited number of problems, so a crafted text cannot make it work for long', () => {
    const sanitized = block('x:y;'.repeat(2000));
    expect(sanitized.css).toBe('');
    expect(sanitized.problems.length).toBeLessThanOrEqual(CUSTOM_CSS_LIMITS.problems);
    expect(block('& { behavior: x }'.repeat(500)).problems.length).toBeLessThanOrEqual(
      CUSTOM_CSS_LIMITS.problems,
    );
  });

  it('refuses selectors nested too deeply and at-rules nested too deeply', () => {
    expect(reasons(':is(:is(:is(a))) { color: red }')).toEqual(['complexity']);
    expect(
      reasons(
        '@media (min-width:1px) { @supports (display:grid) { @media (min-width:2px) { @media (min-width:3px) { & { color: red } } } } }',
      ),
    ).toEqual(['complexity']);
  });
});
