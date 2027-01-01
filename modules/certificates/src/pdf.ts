import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { certificateLook, type CertificateTemplate } from './rules';
import { certificateTexts, type CertificateContent } from './texts';

// A certificate as a PDF (ADR 0057): one A4 page across, made when it is downloaded and never stored.

// The fonts travel with the module (OFL): the PDF's own fonts have no Polish letters.
const FONTS = {
  regular: new URL('../fonts/Geist-Regular.ttf', import.meta.url),
  bold: new URL('../fonts/Geist-SemiBold.ttf', import.meta.url),
};

const MARGIN = 64;
const QR_SIZE = 76;

/** The QR code's dark squares as rectangles in a square of `size` points. */
function qrSquares(text: string, size: number): { x: number; y: number; side: number }[] {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const side = size / modules.size;
  return Array.from(modules.data).flatMap((dark, index) =>
    dark
      ? [{ x: (index % modules.size) * side, y: Math.floor(index / modules.size) * side, side }]
      : [],
  );
}

export interface CertificatePdfOptions extends CertificateContent {
  template: CertificateTemplate;
  /** The platform's brand colour, `#rrggbb`. */
  color: string;
}

export function certificatePdf({
  template,
  color,
  ...content
}: CertificatePdfOptions): Promise<Buffer> {
  const texts = certificateTexts(content);
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 0,
    pdfVersion: '1.7',
    tagged: true,
    displayTitle: true,
    lang: content.language,
    info: { Title: `${texts.kind}: ${texts.heading}`, Author: content.issuer },
    font: fileURLToPath(FONTS.regular),
  });
  const chunks: Buffer[] = [];
  const whole = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', fileURLToPath(FONTS.regular));
  doc.registerFont('bold', fileURLToPath(FONTS.bold));

  const { width, height } = doc.page;
  const look = certificateLook(template, color);
  const page = doc.struct('Document');
  doc.addStructure(page);

  page.add(
    doc.struct('Artifact', {}, () => {
      doc.rect(0, 0, width, height).fill(look.paper);
      if (look.bar) doc.rect(0, 0, width, 18).fill(look.bar);
      if (look.frame) {
        doc.lineWidth(2).strokeColor(look.frame);
        doc.rect(24, 24, width - 48, height - 48).stroke();
      }
    }),
  );

  /** One centred block of text; long ones get smaller until they fit in `lines`. */
  function block(
    tag: 'H1' | 'P',
    text: string,
    {
      y,
      size,
      font = 'regular',
      ink = look.quiet,
      lines = 1,
      spacing = 0,
    }: {
      y: number;
      size: number;
      font?: 'regular' | 'bold';
      ink?: string;
      lines?: number;
      spacing?: number;
    },
  ): number {
    const options = {
      width: width - 2 * MARGIN,
      align: 'center' as const,
      characterSpacing: spacing,
    };
    let fits = size;
    doc.font(font).fontSize(fits);
    while (fits > 8 && doc.heightOfString(text, options) > doc.currentLineHeight() * lines + 1) {
      fits -= 1;
      doc.fontSize(fits);
    }
    page.add(
      doc.struct(tag, {}, () => {
        doc.font(font).fontSize(fits).fillColor(ink).text(text, MARGIN, y, options);
      }),
    );
    return y + doc.heightOfString(text, options);
  }

  const upper = texts.kind.toLocaleUpperCase(content.language);
  let y = block('P', upper, { y: 84, size: 13, spacing: 1.5 });
  y = block('H1', texts.heading, {
    y: y + 20,
    size: 34,
    font: 'bold',
    ink: look.heading,
    lines: 2,
  });
  y = block('P', texts.awarded, { y: y + 24, size: 14 });
  y = block('P', texts.name, { y: y + 12, size: 30, ink: look.ink, lines: 2 });
  y = block('P', texts.completed, { y: y + 20, size: 14, lines: 2 });
  block('P', texts.issuedBy, { y: y + 22, size: 15, font: 'bold', ink: look.ink, lines: 2 });

  const bottom = height - 56 - QR_SIZE;
  page.add(
    doc.struct('Figure', { alt: texts.qr }, () => {
      const left = width - MARGIN - QR_SIZE;
      doc.rect(left - 6, bottom - 6, QR_SIZE + 12, QR_SIZE + 12).fill('#FFFFFF');
      for (const square of qrSquares(content.verifyUrl, QR_SIZE)) {
        doc.rect(left + square.x, bottom + square.y, square.side, square.side);
      }
      doc.fill('#000000');
    }),
  );
  let line = bottom + 4;
  const room = width - 3 * MARGIN - QR_SIZE;
  for (const [text, size] of [
    [`${texts.number} · ${texts.validity}`, 11],
    [texts.verify, 11],
    [texts.disclaimer, 9],
  ] as const) {
    page.add(
      doc.struct('P', {}, () => {
        doc.font('regular').fontSize(size).fillColor(look.quiet);
        doc.text(text, MARGIN, line, { width: room });
      }),
    );
    line = doc.y + 6;
  }
  page.end();
  doc.end();
  return whole;
}
