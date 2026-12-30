import type { StorefrontItem } from '@openeduro/app';
import { richTextNode, sanitizeRichTextHtml } from '@openeduro/page-document/rich-text';
import { installmentAmounts } from '@openeduro/payments/rules';
import { Badge, Breadcrumbs, Button, Link } from '@openeduro/ui';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { jsonLd } from '../../../lib/page-seo';
import { formatMoney } from '../../../lib/price-forms';
import type { Site } from '../../../lib/site';
import { itemStructuredData, STORE_PATH } from '../../../lib/store-seo';
import { Cover } from './cover';
import './item-page.css';
import { Price } from './price';

/**
 * The page of a course or a product (ADR 0041, D1), from its own data: the cover, what it is, its price beside it, the
 * long description, and the program of a course or the contents of a bundle. "Buy" puts it into the cart (ADR 0032).
 */
export async function ItemPage({
  item,
  site,
  timeZone,
}: {
  item: StorefrontItem;
  site: Site;
  timeZone: string;
}) {
  const t = await getTranslations('web.store');
  const locale = await getLocale();
  const format = await getFormatter();
  const { price } = item;
  const money = (amount: number) => formatMoney(amount, price.currency, locale);
  const parts =
    price.installments && price.installments > 1
      ? installmentAmounts(price.amount, price.installments)
      : [];
  const lessons = item.modules.reduce((sum, module) => sum + module.lessons.length, 0);
  const address = `${item.kind === 'course' ? 'course' : 'product'}:${item.slug}`;
  return (
    <>
      <Breadcrumbs
        label={t('breadcrumbs')}
        backLabel={t('back')}
        items={[{ label: t('title'), href: STORE_PATH }, { label: item.title }]}
      />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr]">
        <header className="flex min-w-0 flex-col gap-3">
          <p className="text-sm text-text-secondary">
            {t(`kinds.${item.kind}`)}
            {lessons > 0 ? ` · ${t('lessons', { count: lessons })}` : null}
          </p>
          <h1 className="text-3xl font-semibold text-balance">{item.title}</h1>
          {item.description ? (
            <p className="text-lg text-pretty text-text-secondary">{item.description}</p>
          ) : null}
        </header>
        <aside
          aria-label={t('buySection')}
          className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        >
          <Cover
            src={item.coverFileId ? `${site.mediaBase}/${item.coverFileId}` : null}
            kind={item.kind}
          />
          <div className="flex flex-col gap-3 p-5">
            <Price price={price} large />
            {price.until ? (
              <p className="text-sm text-text-secondary">
                {t('promoUntil', {
                  date: format.dateTime(price.until, {
                    day: 'numeric',
                    month: 'long',
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone,
                  }),
                })}
              </p>
            ) : null}
            {parts.length > 1 ? (
              <p className="text-sm text-text-secondary">
                {t('installments', {
                  count: parts.length,
                  first: money(parts[0] ?? 0),
                  rest: money(parts[1] ?? 0),
                })}
              </p>
            ) : null}
            <Button asChild>
              <Link href={`/checkout?add=${address}`}>
                {t(price.amount === 0 ? 'claim' : 'buy')}
              </Link>
            </Button>
            <p className="text-sm text-text-secondary">
              {item.accessDays === null
                ? t('accessLifetime')
                : t('accessDays', { days: item.accessDays })}
            </p>
          </div>
        </aside>
        <div className="flex min-w-0 flex-col gap-8">
          {item.longDescription ? (
            <div className="store-text" lang={item.language ?? undefined}>
              {richTextNode(sanitizeRichTextHtml(item.longDescription))}
            </div>
          ) : null}
          {item.modules.length > 0 ? (
            <section aria-labelledby="program" className="flex flex-col gap-3">
              <h2 id="program" className="text-xl font-semibold">
                {t('program')}
              </h2>
              <ol className="flex flex-col gap-3">
                {item.modules.map((module, index) => (
                  // A program has no ids here, and its order never changes on the page.
                  <li key={index} className="rounded-xl border border-border bg-surface p-4">
                    <h3 className="font-medium">
                      {t('module', { number: index + 1, title: module.title })}
                    </h3>
                    {module.description ? (
                      <p className="text-sm text-text-secondary">{module.description}</p>
                    ) : null}
                    <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                      {module.lessons.map((lesson, place) => (
                        <li key={place} className="flex flex-wrap items-center gap-2">
                          {lesson.title}
                          <Badge variant="neutral">{t(`lessonKinds.${lesson.kind}`)}</Badge>
                          {lesson.freePreview ? (
                            <Badge variant="info">{t('freePreview')}</Badge>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {item.contents.length > 0 ? (
            <section aria-labelledby="contents" className="flex flex-col gap-3">
              <h2 id="contents" className="text-xl font-semibold">
                {t('contents')}
              </h2>
              <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
                {item.contents.map((each, index) => (
                  <li key={index} className="flex flex-wrap items-center gap-2 px-4 py-3">
                    {each.title}
                    <Badge variant="neutral">
                      {t(each.kind === 'course' ? 'kinds.course' : 'kinds.file')}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
      <script
        type="application/ld+json"
        // Escaped so creator text cannot end the script (lib/page-seo.ts).
        dangerouslySetInnerHTML={{ __html: jsonLd(itemStructuredData(site, item)) }}
      />
    </>
  );
}
