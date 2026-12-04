import { describe, expect, it } from 'vitest';
import { inspectImage } from '../src/image';
import { jpeg, png, webp } from './fixtures';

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

describe('inspectImage (a page’s image: JPEG, PNG or WebP)', () => {
  it("reads a JPEG's size from its frame, also after a large EXIF segment and when progressive", () => {
    expect(inspectImage('image/jpeg', jpeg(1200, 800))).toEqual({ width: 1200, height: 800 });
    expect(inspectImage('image/jpeg', jpeg(640, 480, { exifBytes: 60_000 }))).toEqual({
      width: 640,
      height: 480,
    });
    expect(inspectImage('image/jpeg', jpeg(300, 200, { progressive: true }))).toEqual({
      width: 300,
      height: 200,
    });
  });

  it('swaps a JPEG’s sides when its EXIF orientation turns it, as browsers show it', () => {
    expect(inspectImage('image/jpeg', jpeg(4032, 3024, { orientation: 6 }))).toEqual({
      width: 3024,
      height: 4032,
    });
    expect(inspectImage('image/jpeg', jpeg(4032, 3024, { orientation: 8, order: 'MM' }))).toEqual({
      width: 3024,
      height: 4032,
    });
    expect(inspectImage('image/jpeg', jpeg(4032, 3024, { orientation: 3 }))).toEqual({
      width: 4032,
      height: 3024,
    });
  });

  it('refuses a JPEG cut before its frame, without a frame, or bytes of another format', () => {
    const whole = jpeg(1200, 800, { exifBytes: 500 });
    expect(inspectImage('image/jpeg', whole.slice(0, 300))).toBeNull();
    expect(inspectImage('image/jpeg', Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(inspectImage('image/jpeg', png(10, 10))).toBeNull();
    expect(inspectImage('image/jpeg', jpeg(0, 10))).toBeNull();
  });

  it("reads a WebP's size in each of its forms", () => {
    for (const form of ['lossy', 'lossless', 'extended'] as const) {
      expect(inspectImage('image/webp', webp(1024, 576, form))).toEqual({
        width: 1024,
        height: 576,
      });
    }
  });

  it('refuses a WebP cut short or bytes of another format', () => {
    expect(inspectImage('image/webp', webp(10, 10, 'lossy').slice(0, 20))).toBeNull();
    expect(inspectImage('image/webp', jpeg(10, 10))).toBeNull();
  });
});
