import { describe, expect, it } from 'vitest';
import { inspectImage } from '../src/image';
import { png } from './fixtures';

const svg = (body: string) => new TextEncoder().encode(body);

describe('inspectImage (logo: SVG or PNG, at least 256×256 px)', () => {
  it("reads a PNG's size from its header", () => {
    expect(inspectImage('image/png', png(412, 300))).toEqual({ width: 412, height: 300 });
  });

  it('refuses bytes that are not a PNG, or a PNG cut short', () => {
    expect(inspectImage('image/png', svg('<svg/>'))).toBeNull();
    expect(inspectImage('image/png', png(10, 10).slice(0, 20))).toBeNull();
    expect(inspectImage('image/png', png(0, 10))).toBeNull();
  });

  it("reads an SVG's size from width and height, or from its viewBox", () => {
    expect(
      inspectImage(
        'image/svg+xml',
        svg('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="256px"></svg>'),
      ),
    ).toEqual({ width: 512, height: 256 });
    expect(
      inspectImage(
        'image/svg+xml',
        svg(
          '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300.5 400"><path d="M0 0h1"/></svg>',
        ),
      ),
    ).toEqual({ width: 300, height: 400 });
  });

  it('refuses an SVG with scripts, event handlers, foreign content, entities or outside references', () => {
    const unsafe = [
      '<svg viewBox="0 0 300 300"><script>alert(1)</script></svg>',
      '<svg viewBox="0 0 300 300" onload="alert(1)"></svg>',
      '<svg viewBox="0 0 300 300"><a href="javascript:alert(1)"><path/></a></svg>',
      '<svg viewBox="0 0 300 300"><foreignObject><div/></foreignObject></svg>',
      '<!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 300 300"></svg>',
      '<svg viewBox="0 0 300 300"><image href="https://tracker.example/x.png"/></svg>',
      '<svg viewBox="0 0 300 300"><use xlink:href="http://example.com/a.svg#b"/></svg>',
      '<svg viewBox="0 0 300 300"><style>@import url(https://example.com/a.css)</style></svg>',
      '<svg viewBox="0 0 300 300" xmlns:x="http://www.w3.org/2000/svg"><x:script>alert(1)</x:script></svg>',
      '<svg viewBox="0 0 300 300"><a><animate attributeName="href" values="&#106;avascript:alert(1)"/></a></svg>',
      '<svg viewBox="0 0 300 300"><set attributeName="href" to="#x"/></svg>',
      '<svg viewBox="0 0 300 300"><x:foreignObject xmlns:x="http://www.w3.org/2000/svg"/></svg>',
    ];
    for (const body of unsafe) expect(inspectImage('image/svg+xml', svg(body)), body).toBeNull();
  });

  it('refuses an SVG without a size, or text that is not an SVG', () => {
    expect(inspectImage('image/svg+xml', svg('<svg><path/></svg>'))).toBeNull();
    expect(inspectImage('image/svg+xml', svg('<html><body/></html>'))).toBeNull();
    expect(inspectImage('image/svg+xml', png(300, 300))).toBeNull();
  });

  it('allows internal references such as gradients', () => {
    expect(
      inspectImage(
        'image/svg+xml',
        svg(
          '<svg viewBox="0 0 300 300"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/></svg>',
        ),
      ),
    ).toEqual({ width: 300, height: 300 });
  });
});
