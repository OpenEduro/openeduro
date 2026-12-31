/**
 * The branded layout of every email to a platform's students (ADR 0036, mockups EmailWelcome, EmailReceipt,
 * EmailLoginLink): the platform's name in its brand colour, the message, buttons, and a footer with the seller and the
 * transactional line. Tables and inline styles only, at most 600 px wide, light colours only; every message also has a
 * plain-text version built from the same blocks. Values are always escaped.
 */

/** Who the email comes from: resolved by the app (brand colour falls back to the default accent there). */
export interface StudentBrand {
  platform: string;
  /** `#RRGGBB`; white text on it has AA contrast (1.6b). */
  color: string;
  /** The seller data of 1.6b, or null when the creator gave none. */
  seller: { name: string; street: string; postalCode: string; city: string } | null;
}

/** What the app knows of a platform's brand besides its name (`studentBrand` in the auth config). */
export type StudentBrandParts = Omit<StudentBrand, 'platform'>;

/** The default accent of a platform without a brand colour: the same as the organization module's default (1.6b). */
export const FALLBACK_BRAND_COLOR = '#C2410C';

/** Plain text, or a part shown in bold. */
export type EmailInline = string | { strong: string };

export interface EmailRow {
  label: string;
  amount: string;
}

export type EmailBlock =
  | { kind: 'paragraph'; parts: readonly EmailInline[] }
  | { kind: 'table'; rows: readonly EmailRow[]; total: EmailRow }
  | { kind: 'button'; label: string; url: string };

export interface StudentEmailContent {
  locale: string;
  subject: string;
  /** The line mail clients show after the subject; hidden in the message itself. */
  preheader: string;
  blocks: readonly EmailBlock[];
  /** "Wiadomość transakcyjna — dostajesz ją, bo…", in the student's language. */
  transactional: string;
  /** A link under it, e.g. to withdraw the consent a marketing email needs. */
  footerLink?: { label: string; url: string };
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const TEXT = '#1C1917';
const MUTED = '#57534E';
const BORDER = '#E7E5E4';
const PAGE = '#F5F5F4';
const FONT = 'Geist,Arial,Helvetica,sans-serif';
const MONO = "'Geist Mono',Menlo,Consolas,monospace";

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** A button only links to an absolute http(s) address (the platform's own pages). */
function checkedUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('An email button needs an absolute link');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('An email button link must be http(s)');
  }
  return url;
}

function footerLine(brand: StudentBrand): string {
  const { seller } = brand;
  if (!seller) return brand.platform;
  const address = `${seller.street}, ${seller.postalCode} ${seller.city}`;
  return [seller.name, brand.platform, address].filter((part) => part.trim() !== '').join(' · ');
}

function inlineHtml(parts: readonly EmailInline[]): string {
  return parts
    .map((part) =>
      typeof part === 'string' ? escape(part) : `<strong>${escape(part.strong)}</strong>`,
    )
    .join('');
}

function inlineText(parts: readonly EmailInline[]): string {
  return parts.map((part) => (typeof part === 'string' ? part : part.strong)).join('');
}

function rowHtml(row: EmailRow, total: boolean): string {
  const border = total ? `border-top:1px solid ${BORDER};font-weight:600;` : '';
  const padding = total ? '8px 0' : '6px 0';
  return (
    `<tr><td style="${border}padding:${padding}">${escape(row.label)}</td>` +
    `<td align="right" style="${border}padding:${padding};text-align:right;white-space:nowrap;font-family:${MONO}">` +
    `${escape(row.amount)}</td></tr>`
  );
}

function blockHtml(block: EmailBlock, color: string): string {
  switch (block.kind) {
    case 'paragraph':
      return `<p style="margin:0 0 16px">${inlineHtml(block.parts)}</p>`;
    case 'table':
      return (
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
        `style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 16px">` +
        block.rows.map((row) => rowHtml(row, false)).join('') +
        rowHtml(block.total, true) +
        `</table>`
      );
    case 'button':
      return (
        `<p style="margin:0 0 16px"><a href="${escape(checkedUrl(block.url))}" ` +
        `style="display:inline-block;padding:12px 24px;border-radius:8px;background:${color};color:#FFFFFF;` +
        `font-weight:600;text-decoration:none">${escape(block.label)}</a></p>`
      );
  }
}

function blockText(block: EmailBlock): string {
  switch (block.kind) {
    case 'paragraph':
      return inlineText(block.parts);
    case 'table':
      return [...block.rows, block.total].map((row) => `${row.label} — ${row.amount}`).join('\n');
    case 'button':
      return `${block.label}: ${checkedUrl(block.url)}`;
  }
}

/** Renders an email to students in the platform's brand: its subject, HTML and text versions. */
export function renderStudentEmail(
  brand: StudentBrand,
  content: StudentEmailContent,
): RenderedEmail {
  if (!HEX_COLOR.test(brand.color)) throw new Error('A brand colour must be #RRGGBB');
  const color = brand.color.toUpperCase();
  const footer = footerLine(brand);
  const { footerLink } = content;

  const html =
    `<!doctype html><html lang="${escape(content.locale)}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">` +
    `<title>${escape(content.subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:${PAGE}">` +
    `<div aria-hidden="true" style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">` +
    `${escape(content.preheader)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAGE}">` +
    `<tr><td align="center" style="padding:24px 16px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
    `style="max-width:600px;background:#FFFFFF;border:1px solid ${BORDER};border-radius:12px;` +
    `font-family:${FONT};font-size:15px;line-height:1.6;color:${TEXT}">` +
    `<tr><td style="background:${color};color:#FFFFFF;padding:16px 24px;font-weight:600;font-size:17px;` +
    `border-radius:12px 12px 0 0">${escape(brand.platform)}</td></tr>` +
    `<tr><td style="padding:28px 24px 12px">` +
    content.blocks.map((block) => blockHtml(block, color)).join('') +
    `</td></tr>` +
    `<tr><td style="padding:16px 24px;border-top:1px solid ${BORDER};font-size:12px;color:${MUTED}">` +
    `${escape(footer)}<br>${escape(content.transactional)}` +
    (footerLink
      ? `<br><a href="${escape(checkedUrl(footerLink.url))}" style="color:${MUTED}">${escape(footerLink.label)}</a>`
      : '') +
    `</td></tr>` +
    `</table></td></tr></table></body></html>`;

  const text = [
    brand.platform,
    '',
    content.blocks.map(blockText).join('\n\n'),
    '',
    '--',
    footer,
    content.transactional,
    ...(footerLink ? [`${footerLink.label}: ${checkedUrl(footerLink.url)}`] : []),
  ].join('\n');

  return { subject: content.subject, html, text };
}
