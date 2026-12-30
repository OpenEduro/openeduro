import type { PageDocument } from '@openeduro/page-document/document';
import { describe, expect, it } from 'vitest';
import {
  jsonLd,
  pageStructuredData,
  publicPageMetadata,
  robotsTxt,
  sitemapXml,
  type PublicPage,
} from './page-seo';

const FILE = '0b8f6f1e-5c1a-4c39-9a52-3f1d2c7a9e10';
const TENANT = '5d2c8a41-7e93-4b6f-8c10-2a9f4e6b1d37';

const document = (root: Record<string, unknown>, content: unknown[] = []) =>
  ({ root: { props: root }, content }) as unknown as PageDocument;

const page = (doc: PageDocument): PublicPage => ({
  document: doc,
  name: 'Pewność siebie',
  path: '/kursy/pewnosc-siebie',
  origin: 'https://anna.example.com',
  siteName: 'Akademia Anny',
  language: 'pl',
  mediaBase: `/media/${TENANT}`,
});

const faq = {
  type: 'Details',
  props: {
    id: 'D-1',
    summary: 'Jak długo mam dostęp?',
    items: [{ type: 'Text', props: { id: 'T-1', text: '<p>Rok &amp; dzień.</p>' } }],
  },
};

describe('page SEO (PLAN 4, search engines)', () => {
  it('counts a theme block’s text in an answer (ADR 0040)', () => {
    const callout = {
      type: 'warm_Callout',
      props: { id: 'warm_Callout-1', title: 'Rok.', text: 'Od zakupu.' },
    };
    const question = { ...faq, props: { ...faq.props, items: [callout] } };
    expect(JSON.stringify(pageStructuredData(page(document({}, [question]))))).toContain(
      'Rok. Od zakupu.',
    );
  });

  it('gives the page its title, description, canonical address and sharing card', () => {
    const metadata = publicPageMetadata(
      page(
        document({
          title: 'Mów pewnie',
          description: 'Kurs dla osób, które nie umieją mówić o sukcesach.',
          ogImage: { fileId: FILE, width: 1200, height: 630 },
        }),
      ),
    );
    expect(metadata).toEqual({
      title: { absolute: 'Mów pewnie' },
      description: 'Kurs dla osób, które nie umieją mówić o sukcesach.',
      alternates: { canonical: 'https://anna.example.com/kursy/pewnosc-siebie' },
      openGraph: {
        type: 'website',
        url: 'https://anna.example.com/kursy/pewnosc-siebie',
        title: 'Mów pewnie',
        description: 'Kurs dla osób, które nie umieją mówić o sukcesach.',
        siteName: 'Akademia Anny',
        locale: 'pl_PL',
        images: [
          { url: `https://anna.example.com/media/${TENANT}/${FILE}`, width: 1200, height: 630 },
        ],
      },
      twitter: { card: 'summary_large_image' },
    });
  });

  it('falls back to the page’s name, and keeps a noindex page out of search engines', () => {
    const metadata = publicPageMetadata(page(document({ noindex: true })));
    expect(metadata.title).toEqual({ absolute: 'Pewność siebie' });
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.twitter).toEqual({ card: 'summary' });
    expect(metadata.openGraph).not.toHaveProperty('images');
  });

  it('describes the page, the site and the creator, and the questions of expandable sections', () => {
    const data = pageStructuredData(page(document({ title: 'Mów pewnie' }, [faq])));
    expect(data).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': 'https://anna.example.com/kursy/pewnosc-siebie',
          url: 'https://anna.example.com/kursy/pewnosc-siebie',
          name: 'Mów pewnie',
          inLanguage: 'pl',
          isPartOf: { '@id': 'https://anna.example.com/#website' },
        },
        {
          '@type': 'WebSite',
          '@id': 'https://anna.example.com/#website',
          url: 'https://anna.example.com/',
          name: 'Akademia Anny',
          inLanguage: 'pl',
          publisher: { '@id': 'https://anna.example.com/#organization' },
        },
        {
          '@type': 'Organization',
          '@id': 'https://anna.example.com/#organization',
          name: 'Akademia Anny',
          url: 'https://anna.example.com/',
        },
        {
          '@type': 'FAQPage',
          '@id': 'https://anna.example.com/kursy/pewnosc-siebie#faq',
          mainEntity: [
            {
              '@type': 'Question',
              name: 'Jak długo mam dostęp?',
              acceptedAnswer: { '@type': 'Answer', text: 'Rok & dzień.' },
            },
          ],
        },
      ],
    });
  });

  it('writes structured data that cannot end its script element', () => {
    const text = jsonLd({ name: '</script><script>alert(1)</script> & \u2028' });
    expect(text).not.toContain('<');
    expect(text).not.toContain('>');
    expect(JSON.parse(text)).toEqual({ name: '</script><script>alert(1)</script> & \u2028' });
  });

  it('lists the published pages a search engine may index in the sitemap', () => {
    const xml = sitemapXml('https://anna.example.com', [
      { path: '/', publishedAt: new Date('2026-12-04T10:00:00Z'), noindex: false },
      { path: '/a&b', publishedAt: new Date('2026-12-03T10:00:00Z'), noindex: false },
      { path: '/ukryta', publishedAt: new Date('2026-12-03T10:00:00Z'), noindex: true },
    ]);
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        '<url><loc>https://anna.example.com/</loc><lastmod>2026-12-04T10:00:00.000Z</lastmod></url>\n' +
        '<url><loc>https://anna.example.com/a&amp;b</loc><lastmod>2026-12-03T10:00:00.000Z</lastmod></url>\n' +
        '</urlset>\n',
    );
  });

  it('points robots at the sitemap and away from the panel and the API', () => {
    expect(robotsTxt('https://anna.example.com')).toBe(
      'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api\n\nSitemap: https://anna.example.com/sitemap.xml\n',
    );
  });
});
