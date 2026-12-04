import { crc32 } from 'node:zlib';

/** A PNG's signature and header chunk: enough for its size. */
export function png(width: number, height: number): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const type = Buffer.from('IHDR');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, header])), 0);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(13, 0);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    length,
    type,
    header,
    crc,
  ]);
}

const segment = (marker: number, body: Buffer) => {
  const length = Buffer.alloc(2);
  length.writeUInt16BE(body.length + 2, 0);
  return Buffer.concat([Buffer.from([0xff, marker]), length, body]);
};

/**
 * A JPEG's markers up to its frame header: JFIF, optionally a large EXIF segment before the frame (as cameras write),
 * and a baseline or progressive frame with the size.
 */
/** An EXIF segment's body with only the orientation tag, in Intel (II) or Motorola (MM) byte order. */
function exifOrientation(orientation: number, order: 'II' | 'MM'): Buffer {
  const little = order === 'II';
  const tiff = Buffer.alloc(26);
  tiff.write(order, 0, 'latin1');
  const u16 = (value: number, at: number) =>
    little ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at);
  const u32 = (value: number, at: number) =>
    little ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at);
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  // One IFD entry: tag 0x0112 (orientation), type SHORT, count 1, the value.
  u16(0x0112, 10);
  u16(3, 12);
  u32(1, 14);
  u16(orientation, 18);
  return Buffer.concat([Buffer.from('Exif\u0000\u0000', 'latin1'), tiff]);
}

export function jpeg(
  width: number,
  height: number,
  {
    progressive = false,
    exifBytes = 0,
    orientation,
    order = 'II',
  }: { progressive?: boolean; exifBytes?: number; orientation?: number; order?: 'II' | 'MM' } = {},
): Uint8Array {
  const frame = Buffer.alloc(15);
  frame.writeUInt8(8, 0);
  frame.writeUInt16BE(height, 1);
  frame.writeUInt16BE(width, 3);
  frame.writeUInt8(3, 5);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(
      0xe0,
      Buffer.from('JFIF\u0000\u0001\u0001\u0000\u0000\u0001\u0000\u0001\u0000\u0000', 'latin1'),
    ),
    ...(orientation ? [segment(0xe1, exifOrientation(orientation, order))] : []),
    ...(exifBytes > 0 ? [segment(0xe1, Buffer.alloc(exifBytes))] : []),
    segment(progressive ? 0xc2 : 0xc0, frame),
    Buffer.from([0xff, 0xd9]),
  ]);
}

const riff = (chunk: string, body: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length, 0);
  const all = Buffer.concat([Buffer.from('WEBP'), Buffer.from(chunk), size, body]);
  const total = Buffer.alloc(4);
  total.writeUInt32LE(all.length, 0);
  return Buffer.concat([Buffer.from('RIFF'), total, all]);
};

/** A WebP's header in each of its three forms: lossy (VP8), lossless (VP8L) and extended (VP8X). */
export function webp(
  width: number,
  height: number,
  form: 'lossy' | 'lossless' | 'extended',
): Uint8Array {
  if (form === 'lossy') {
    const body = Buffer.alloc(10);
    body.set([0x9d, 0x01, 0x2a], 3);
    body.writeUInt16LE(width & 0x3fff, 6);
    body.writeUInt16LE(height & 0x3fff, 8);
    return riff('VP8 ', body);
  }
  if (form === 'lossless') {
    const body = Buffer.alloc(5);
    body.writeUInt8(0x2f, 0);
    body.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 1);
    return riff('VP8L', body);
  }
  const body = Buffer.alloc(10);
  body.writeUIntLE(width - 1, 4, 3);
  body.writeUIntLE(height - 1, 7, 3);
  return riff('VP8X', body);
}
