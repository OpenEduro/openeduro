import { pageMetadata, plainText } from '@openeduro/page-document/content';
import { themeBlockOf } from '@openeduro/theme-sdk/installed';
import type { DocumentBlock, PageDocument } from '@openeduro/page-document/document';
import { richTextPlain } from '@openeduro/page-document/rich-text';
import type { Metadata } from 'next';

// What search engines and sharing get from a published page (PLAN 4, the developer's search engine requirements in
// 1.9): its title and description, the canonical address, the sharing card, structured data and the platform's
// sitemap and robots rules. Pure functions of the stored page; the public route renders them.

export interface PublicPage {
  document: PageDocument;
  /** The page's name, when its root has no title. */
  name: string;
  path: string;
  /** The platform's own address, e.g. `https://anna.openeduro.app`. */
  origin: string;
  /** The platform's name. */
  siteName: string;
  language: 'pl' | 'en';
  /** Where the platform's page images are served (`/media/<tenant>`). */
  mediaBase: string;
}

const LOCALES = { pl: 'pl_PL', en: 'en_US' } as const;

const urlOf = (page: PublicPage) => `${page.origin}${page.path}`;

function titleOf(page: PublicPage) {
  const { title, description } = pageMetadata(page.document.root.props);
  return { title: title ?? page.name, description };
}

/** The page's `<head>`: title, description, canonical address, robots and the sharing card (Open Graph). */
export function publicPageMetadata(page: PublicPage): Metadata {
  const { title, description } = titleOf(page);
  const url = urlOf(page);
  const { ogImage, noindex } = page.document.root.props;
  return {
    title: { absolute: title },
    ...(description ? { description } : {}),
    alternates: { canonical: url },
    // Kept out of search results; its links are still followed.
    ...(noindex === true ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      type: 'website',
      url,
      title,
      ...(description ? { description } : {}),
      siteName: page.siteName,
      locale: LOCALES[page.language],
      ...(ogImage
        ? {
            images: [
              {
                url: `${page.origin}${page.mediaBase}/${ogImage.fileId}`,
                width: ogImage.width,
                height: ogImage.height,
              },
            ],
          }
        : {}),
    },
    twitter: { card: ogImage ? 'summary_large_image' : 'summary' },
  };
}

const SLOT_TYPES = new Set(['Container', 'Details']);

/** The text blocks show, for an answer: headings, text and quotes, nested ones too. */
function textOf(blocks: readonly DocumentBlock[]): string {
  return blocks
    .flatMap(({ type, props }) => {
      if (type === 'Heading') return [plainText(props.text)];
      if (type === 'Text') return [richTextPlain(props.text)];
      if (type === 'Quote') return [richTextPlain(props.quote)];
      const themed = themeBlockOf(type);
      if (themed) return Object.keys(themed.fields).map((name) => plainText(props[name]));
      return SLOT_TYPES.has(type) && Array.isArray(props.items)
        ? [textOf(props.items as DocumentBlock[])]
        : [];
    })
    .filter((text) => text.trim() !== '')
    .join(' ')
    .trim();
}

/** Every expandable section with a question and an answer, in page order (ADR 0022: FAQ structured data). */
function questionsOf(blocks: readonly DocumentBlock[]): { name: string; text: string }[] {
  return blocks.flatMap(({ type, props }) => {
    const nested = Array.isArray(props.items) ? (props.items as DocumentBlock[]) : [];
    if (type !== 'Details') return SLOT_TYPES.has(type) ? questionsOf(nested) : [];
    const name = plainText(props.summary).trim();
    const text = textOf(nested);
    return name && text ? [{ name, text }] : [];
  });
}

/** Structured data (JSON-LD): the page, the site, the creator and the page's questions. */
export function pageStructuredData(page: PublicPage): Record<string, unknown> {
  const { title, description } = titleOf(page);
  const url = urlOf(page);
  const site = `${page.origin}/#website`;
  const organization = `${page.origin}/#organization`;
  const questions = questionsOf(page.document.content);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: title,
        ...(description ? { description } : {}),
        inLanguage: page.language,
        isPartOf: { '@id': site },
      },
      {
        '@type': 'WebSite',
        '@id': site,
        url: `${page.origin}/`,
        name: page.siteName,
        inLanguage: page.language,
        publisher: { '@id': organization },
      },
      {
        '@type': 'Organization',
        '@id': organization,
        name: page.siteName,
        url: `${page.origin}/`,
      },
      ...(questions.length > 0
        ? [
            {
              '@type': 'FAQPage',
              '@id': `${url}#faq`,
              mainEntity: questions.map(({ name, text }) => ({
                '@type': 'Question',
                name,
                acceptedAnswer: { '@type': 'Answer', text },
              })),
            },
          ]
        : []),
    ],
  };
}

/**
 * JSON for a `<script type="application/ld+json">`: creator text can hold `</script>`, so `<`, `>` and `&` are
 * escaped (JSON reads them back the same), and so are the line separators old parsers stop at.
 */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const escapeXml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** The platform's sitemap: its pages, except those kept out of search engines; `publishedAt` when it is known. */
export function sitemapXml(
  origin: string,
  pages: readonly { path: string; publishedAt: Date | null; noindex: boolean }[],
): string {
  const urls = pages
    .filter((page) => !page.noindex)
    .map(
      (page) =>
        `<url><loc>${escapeXml(`${origin}${page.path}`)}</loc>${page.publishedAt ? `<lastmod>${page.publishedAt.toISOString()}</lastmod>` : ''}</url>\n`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`;
}

/** The platform's robots rules: everything but the panel and the API, and where the sitemap is. */
export function robotsTxt(origin: string): string {
  return `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api\n\nSitemap: ${origin}/sitemap.xml\n`;
}
