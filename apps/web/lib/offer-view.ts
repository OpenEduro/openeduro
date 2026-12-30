import type { PageOffer } from '@openeduro/app';
import { installmentAmounts } from '@openeduro/payments/rules';
import type { OfferView } from '@openeduro/theme-sdk/builder/offer';
import { createTranslator } from 'next-intl';
import en from '../messages/en.json' with { type: 'json' };
import pl from '../messages/pl.json' with { type: 'json' };
import { formatMoney } from './price-forms';

const MESSAGES = { pl: { store: pl.store }, en: { store: en.store } };

/**
 * What the blocks of a sales page say about its course or product now (ADR 0043). In the page's language, not the
 * visitor's: the rest of the page is the creator's text. `preview` is the creator's own view, which also shows the
 * program of a draft or a private course.
 */
export function offerView(
  offer: PageOffer,
  { language, timeZone, preview }: { language: 'pl' | 'en'; timeZone: string; preview: boolean },
): OfferView {
  const t = createTranslator({
    locale: language,
    messages: MESSAGES[language],
    namespace: 'store',
  });
  const { price } = offer;
  const money = (amount: number) => formatMoney(amount, price?.currency ?? 'PLN', language);
  const parts =
    price?.installments && price.installments > 1
      ? installmentAmounts(price.amount, price.installments)
      : [];
  const notes = price
    ? [
        ...(price.until
          ? [
              t('promoUntil', {
                date: new Intl.DateTimeFormat(language, {
                  day: 'numeric',
                  month: 'long',
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone,
                }).format(price.until),
              }),
            ]
          : []),
        ...(parts.length > 1
          ? [
              t('installments', {
                count: parts.length,
                first: money(parts[0] ?? 0),
                rest: money(parts[1] ?? 0),
              }),
            ]
          : []),
        offer.accessDays === null
          ? t('accessLifetime')
          : t('accessDays', { days: offer.accessDays }),
      ]
    : [];
  return {
    title: offer.title,
    price: price ? (price.amount === 0 ? t('free') : money(price.amount)) : null,
    before:
      price && price.compareAt !== null && price.compareAt > price.amount
        ? { label: t('compareAt'), price: money(price.compareAt) }
        : null,
    notes,
    action: price
      ? {
          label: t(price.amount === 0 ? 'claim' : 'buy'),
          href: `/checkout?add=${offer.kind === 'course' ? 'course' : 'product'}:${offer.slug}`,
        }
      : null,
    closed: price ? null : t('closed'),
    program: offer.open || preview ? programOf(offer, t) : [],
  };
}

function programOf(
  { modules, contents }: PageOffer,
  t: ReturnType<typeof createTranslator<typeof MESSAGES.pl, 'store'>>,
): OfferView['program'] {
  return [
    ...modules.map((module, index) => ({
      title: t('module', { number: index + 1, title: module.title }),
      description: module.description,
      lessons: module.lessons.map((lesson) => ({
        title: lesson.title,
        notes: [t(`lessonKinds.${lesson.kind}`), ...(lesson.freePreview ? [t('freePreview')] : [])],
      })),
    })),
    ...contents.map(({ kind, title }) => ({
      title,
      description: t(kind === 'course' ? 'kinds.course' : 'kinds.file'),
      lessons: [],
    })),
  ];
}
