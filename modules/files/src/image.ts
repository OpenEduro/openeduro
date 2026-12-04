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

/**
 * The size of an uploaded image, read from its bytes; null when they are not a valid PNG, or not a safe SVG with a
 * size (ADR 0024: a logo is SVG or PNG).
 */
export function inspectImage(contentType: string, bytes: Uint8Array): ImageSize | null {
  if (contentType === 'image/png') return pngSize(bytes);
  if (contentType === 'image/svg+xml') return svgSize(bytes);
  return null;
}
