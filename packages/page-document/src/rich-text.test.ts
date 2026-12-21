import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import {
  inlineTextNode,
  renderRichText,
  richTextNode,
  sanitizeRichTextHtml,
  richTextPlain,
} from './rich-text';

// PLAN 1.10 (B2), ADR 0022: creator rich text (the editor's HTML) becomes React elements through an allowlist;
// nothing is ever set as HTML.

const html = (input: unknown) => renderToStaticMarkup(renderRichText(input));

describe('renderRichText', () => {
  it.each([
    '<p>Witaj <strong>świecie</strong> i <em>Ty</em>, <u>podkreślenie</u>, <s>skreślenie</s>, <code>kod</code></p>',
    '<ul><li>a<ul><li>b</li></ul></li></ul><ol><li>c</li></ol>',
    '<blockquote><p>cytat</p></blockquote><pre><code>x &lt; y</code></pre><p>a<br/>b</p>',
    '<p><a href="https://example.com/kurs">kurs</a> i <a href="/cennik">cennik</a> i <a href="#faq">FAQ</a></p>',
  ])('keeps the formatting of %s', (input) => {
    expect(html(input)).toBe(input);
  });

  it('writes bold and italic as strong and em', () => {
    expect(html('<p><b>a</b><i>b</i></p>')).toBe('<p><strong>a</strong><em>b</em></p>');
  });

  it('opens a link in a new tab only with noopener and noreferrer', () => {
    expect(html('<a href="/kurs" target="_blank" rel="opener">k</a>')).toBe(
      '<a href="/kurs" target="_blank" rel="noopener noreferrer">k</a>',
    );
    expect(html('<a href="/kurs" target="_top">k</a>')).toBe('<a href="/kurs">k</a>');
  });

  it('keeps the text of a link whose address is not safe, without the link', () => {
    expect(html('<p><a href="javascript:alert(1)" onclick="x()">kliknij</a></p>')).toBe(
      '<p>kliknij</p>',
    );
    expect(html('<p><a href="//evil.example">x</a></p>')).toBe('<p>x</p>');
  });

  it('drops every attribute but a link’s address and target', () => {
    expect(html('<p style="color:red" class="x" id="y" onmouseover="z()" title="t">t</p>')).toBe(
      '<p>t</p>',
    );
  });

  it('drops dangerous elements together with their content', () => {
    expect(
      html(
        '<script>alert(1)</script><style>p{color:red}</style><iframe src="x">i</iframe>' +
          '<img src="x" onerror="alert(1)"><svg><a href="javascript:1">s</a></svg>' +
          '<math><mi>m</mi></math><template><p>t</p></template><noscript>n</noscript>' +
          '<object data="x">o</object><form><input value="v"></form>',
      ),
    ).toBe('');
  });

  it('keeps the text of other elements without them', () => {
    expect(html('<div><span>a</span><p>b</p><h1>c</h1></div>')).toBe('a<p>b</p>c');
  });

  it('keeps escaped markup as text', () => {
    expect(html('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; więcej</p>')).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; więcej</p>',
    );
  });

  it('ignores comments, CDATA and doctypes', () => {
    expect(html('<!doctype html><!-- uwaga --><p>a</p><![CDATA[b]]>')).toBe('<p>a</p>');
  });

  it.each([undefined, null, 42, { html: '<p>x</p>' }, ''])('renders nothing for %j', (input) => {
    expect(renderRichText(input)).toBeNull();
  });

  it('survives nesting as deep as the length limit allows, and refuses an oversized text', () => {
    const deep = `${'<b>'.repeat(33_000)}tekst`;
    expect(html(deep)).toContain('tekst');
    expect(sanitizeRichTextHtml(deep)).toContain('tekst');
    expect(renderRichText(`<p>${'x'.repeat(100_001)}</p>`)).toBeNull();
  });

  it('keeps blocks out of paragraphs and inline elements, and list items in lists, as browsers parse HTML', () => {
    expect(html('<p><strong><ul><li>x</li></ul></strong></p>')).toBe('<p><strong>x</strong></p>');
    expect(html('<p>a<p>b</p></p>')).toBe('<p>a</p><p>b</p><p></p>');
    expect(html('<a href="/a"><strong><a href="/b">y</a></strong></a>')).toBe(
      '<a href="/a"><strong>y</strong></a>',
    );
    expect(html('<li>sam</li><ul><li>w liście</li></ul>')).toBe('sam<ul><li>w liście</li></ul>');
    expect(html('<em><blockquote>c</blockquote></em>')).toBe('<em>c</em>');
  });
});

describe('sanitizeRichTextHtml (the same allowlist, as HTML text to store or hand to the editor)', () => {
  it.each([
    '<p>Witaj <strong>świecie</strong> &amp; <a href="/kurs">kurs</a></p>',
    '<p><b>a</b><i>b</i><a href="javascript:alert(1)" onclick="x()">k</a></p>',
    '<script>alert(1)</script><img src="x" onerror="alert(1)"><p title="t">&lt;x&gt; "cudzysłów"</p>',
    '<p><a href="/kurs" target="_blank">nowa karta</a></p>',
  ])('gives the same HTML as the rendered elements for %s', (input) => {
    expect(sanitizeRichTextHtml(input)).toBe(html(input));
  });

  it('is empty for anything that is not text', () => {
    expect(sanitizeRichTextHtml({ a: 1 })).toBe('');
    expect(sanitizeRichTextHtml(null)).toBe('');
  });
});

describe('richTextNode (a rich text prop of a block)', () => {
  it('renders stored text through the allowlist', () => {
    expect(renderToStaticMarkup(richTextNode('<p>a<script>x</script></p>'))).toBe('<p>a</p>');
  });

  it('passes the editor’s element through, and renders nothing for any other value', () => {
    const editor = createElement('span', null, 'edytor');
    expect(richTextNode(editor)).toBe(editor);
    for (const value of [{ a: 1 }, [{}], 42, null, undefined])
      expect(richTextNode(value)).toBeNull();
  });
});

describe('inlineTextNode (a text prop of a block, edited in place)', () => {
  it('renders stored text as text and passes the editor’s element through', () => {
    expect(renderToStaticMarkup(inlineTextNode('<b>x</b>'))).toBe('&lt;b&gt;x&lt;/b&gt;');
    const editor = createElement('span', null, 'edytor');
    expect(inlineTextNode(editor)).toBe(editor);
  });

  it('renders nothing for any other value', () => {
    for (const value of [{ a: 1 }, [{}], 42, null, undefined])
      expect(inlineTextNode(value)).toBeNull();
  });
});

describe('richTextPlain', () => {
  it('gives the words without markup, entities decoded, blocks apart, scripts left out', () => {
    expect(
      richTextPlain(
        '<p>Dostęp &amp; faktura</p><ul><li>raz</li><li>dwa</li></ul><script>x</script>',
      ),
    ).toBe('Dostęp & faktura raz dwa');
    expect(richTextPlain('linia<br>druga')).toBe('linia druga');
    expect(richTextPlain(7)).toBe('');
  });
});

describe('long descriptions (ADR 0035): the same allowlist with headings H2 and H3', () => {
  it('keeps H2 and H3 only when headings are asked for', () => {
    const input = '<h2>Dla kogo</h2><p>Dla <strong>Ciebie</strong></p><h3>Co dostajesz</h3>';
    expect(sanitizeRichTextHtml(input, { headings: true })).toBe(input);
    // The builder's rich text stays as it was: a heading keeps its text only.
    expect(sanitizeRichTextHtml(input)).toBe(
      'Dla kogo<p>Dla <strong>Ciebie</strong></p>Co dostajesz',
    );
  });

  it('never keeps other headings, and never nests a heading in a paragraph', () => {
    expect(sanitizeRichTextHtml('<h1>A</h1><h4>B</h4>', { headings: true })).toBe('AB');
    // As a browser parses it: the heading closes the paragraph.
    expect(sanitizeRichTextHtml('<p><h2>A</h2></p>', { headings: true })).toBe(
      '<p></p><h2>A</h2><p></p>',
    );
    expect(sanitizeRichTextHtml('<strong><h2>A</h2></strong>', { headings: true })).toBe(
      '<strong>A</strong>',
    );
    expect(
      sanitizeRichTextHtml('<h2 onclick="x()" style="color:red">A<script>x()</script></h2>', {
        headings: true,
      }),
    ).toBe('<h2>A</h2>');
  });

  it('renders the headings the same way', () => {
    expect(renderToStaticMarkup(renderRichText('<h2>A</h2><h3>B</h3>', { headings: true }))).toBe(
      '<h2>A</h2><h3>B</h3>',
    );
  });
});
