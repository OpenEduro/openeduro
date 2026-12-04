export interface ImageSize {
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Signature, chunk length and type, then width and height. */
const PNG_HEADER_BYTES = 24;

function pngSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < PNG_HEADER_BYTES) return null;
  if (PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') return null;
  return positive(view.getUint32(16), view.getUint32(20));
}

function positive(width: number, height: number): ImageSize | null {
  const size = { width: Math.floor(width), height: Math.floor(height) };
  return size.width > 0 && size.height > 0 ? size : null;
}

/**
 * Anything that could run code or load something from elsewhere when the SVG is opened: scripts, event handlers,
 * foreign HTML, entities, `javascript:` and references to other addresses (an internal `#id` is fine).
 */
const UNSAFE_SVG = [
  /<!DOCTYPE|<!ENTITY/i,
  /<([\w.-]+:)?script/i,
  /<([\w.-]+:)?foreignObject/i,
  // Animations can set an attribute such as href, and character references can hide what they set.
  /<([\w.-]+:)?(animate|set)\b/i,
  /&#/,
  /\son[a-z]+\s*=/i,
  /javascript:/i,
  /@import/i,
  /\bhref\s*=\s*["']\s*(?!#)/i,
  /url\(\s*["']?\s*(?!#)/i,
];

function svgLength(value: string | undefined): number | null {
  const match = value?.trim().match(/^(\d+(?:\.\d+)?)(px)?$/);
  return match ? Number(match[1]) : null;
}

function svgSize(bytes: Uint8Array): ImageSize | null {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (UNSAFE_SVG.some((pattern) => pattern.test(text))) return null;
  // The root element, after an optional BOM, XML declaration and comments.
  const root = text.match(
    /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg\b([^>]*)>/i,
  );
  if (!root) return null;
  const attributes = new Map(
    [...(root[1] ?? '').matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map((match) => [
      (match[1] ?? '').toLowerCase(),
      match[2] ?? '',
    ]),
  );
  const width = svgLength(attributes.get('width'));
  const height = svgLength(attributes.get('height'));
  if (width !== null && height !== null) return positive(width, height);
  const box = attributes
    .get('viewbox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (box?.length !== 4 || box.some((n) => !Number.isFinite(n))) return null;
  return positive(box[2] ?? 0, box[3] ?? 0);
}

/** Frame markers that carry the image's size: baseline, progressive, lossless and arithmetic (not DHT, JPG, DAC). */
const JPEG_FRAMES = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
/** Markers without a length: restarts, start and end of image, and TEM. */
const isStandalone = (marker: number) => (marker >= 0xd0 && marker <= 0xd9) || marker === 0x01;

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.slice(from, to));

/** EXIF orientations that turn the image a quarter: browsers show it with its sides swapped. */
const TURNED = new Set([5, 6, 7, 8]);
const EXIF_HEADER = 'Exif\u0000\u0000';
const ORIENTATION_TAG = 0x0112;

/** The orientation in an EXIF segment (APP1) starting at `start`, or null when it has none. */
function exifOrientation(view: DataView, start: number, end: number): number | null {
  const tiff = start + EXIF_HEADER.length;
  if (tiff + 8 > end) return null;
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const little = order === 0x4949;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > end) return null;
  const entries = view.getUint16(ifd, little);
  for (let index = 0; index < entries; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > end) return null;
    if (view.getUint16(entry, little) === ORIENTATION_TAG) return view.getUint16(entry + 8, little);
  }
  return null;
}

/**
 * Walks a JPEG's segments to its frame header, which holds the height and then the width; an EXIF orientation that
 * turns the image a quarter swaps them, as browsers show it (`image-orientation: from-image`).
 */
function jpegSize(bytes: Uint8Array): ImageSize | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let orientation: number | null = null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1] ?? 0;
    // Fill bytes: a marker may be preceded by any number of 0xFF.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (isStandalone(marker)) {
      if (marker === 0xd9) return null;
      offset += 2;
      continue;
    }
    const length = view.getUint16(offset + 2);
    if (length < 2) return null;
    if (JPEG_FRAMES.has(marker)) {
      if (offset + 9 > bytes.length) return null;
      const width = view.getUint16(offset + 7);
      const height = view.getUint16(offset + 5);
      return TURNED.has(orientation ?? 1) ? positive(height, width) : positive(width, height);
    }
    const end = Math.min(bytes.length, offset + 2 + length);
    if (
      marker === 0xe1 &&
      orientation === null &&
      ascii(bytes, offset + 4, offset + 10) === EXIF_HEADER
    ) {
      orientation = exifOrientation(view, offset + 4, end);
    }
    offset += 2 + length;
  }
  return null;
}

/** A WebP's size from its first chunk: lossy (VP8), lossless (VP8L) or extended (VP8X). */
function webpSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 16 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 12) !== 'WEBP') {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunk = ascii(bytes, 12, 16);
  if (chunk === 'VP8 ') {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a)
      return null;
    return positive(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
  }
  if (chunk === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
    const bits = view.getUint32(21, true);
    return positive((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === 'VP8X') {
    if (bytes.length < 30) return null;
    const width = (bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16);
    const height = (bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16);
    return positive(width + 1, height + 1);
  }
  return null;
}

/**
 * The size of an uploaded image, read from its bytes; null when they are not a valid image of `contentType`: a PNG,
 * a JPEG or a WebP (a page's image, ADR 0027), or a safe SVG with a size (a logo, ADR 0025).
 */
export function inspectImage(contentType: string, bytes: Uint8Array): ImageSize | null {
  if (contentType === 'image/png') return pngSize(bytes);
  if (contentType === 'image/jpeg') return jpegSize(bytes);
  if (contentType === 'image/webp') return webpSize(bytes);
  if (contentType === 'image/svg+xml') return svgSize(bytes);
  return null;
}
