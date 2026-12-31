'use client';

import type { FunnelChoices } from '@openeduro/app';
import type {
  FunnelDefinition,
  FunnelItem,
  FunnelRule,
  FunnelStep,
} from '@openeduro/funnels/rules';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { discountLabel } from '../../../../../../lib/coupon-forms';
import { funnelItemValue, weekdayName } from '../../../../../../lib/funnel-forms';

export interface StepText {
  /** The kind of step: "Strona", "Czekaj", … */
  type: string;
  title: string;
  detail: string | null;
}

/** What the canvas and the panel call each step, from its settings. */
export function useStepText(choices: FunnelChoices) {
  const t = useTranslations('web.funnels.editor');
  const locale = useLocale();
  return useMemo(() => {
    const titles = new Map(choices.items.map((item) => [funnelItemValue(item), item.title]));
    const pages = new Map(choices.pages.map((page) => [page.id, page.name]));
    const lessons = new Map(choices.lessons.map((lesson) => [lesson.id, lesson.title]));
    const item = (value: FunnelItem) => titles.get(funnelItemValue(value)) ?? t('gone');

    const funnels = new Map(choices.funnels.map((funnel) => [funnel.id, funnel.name]));

    function entry({ entry: value }: FunnelDefinition): StepText {
      const type = t('types.entry');
      const plain = (title: string) => ({ type, title, detail: null });
      switch (value.kind) {
        case 'items': {
          const [first, ...others] = value.items;
          if (!first) return plain(t('entry.unset'));
          return {
            type,
            title:
              others.length > 0
                ? t('entry.titleAny', { item: item(first), count: others.length })
                : t('entry.title', { item: item(first) }),
            detail: t(value.includeAdded ? 'entry.everyone' : 'entry.own'),
          };
        }
        case 'completed':
          return plain(
            value.courseId
              ? t('entry.completed', { course: item({ kind: 'course', id: value.courseId }) })
              : t('entry.unset'),
          );
        case 'consent':
          return plain(t('entry.kinds.consent'));
        case 'moved':
          return plain(t('entry.kinds.moved'));
      }
    }

    const day = (date: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
        new Date(`${date}T00:00:00Z`),
      );

    function step(value: FunnelStep, definition: FunnelDefinition): StepText {
      const type = t(`types.${value.type}`);
      switch (value.type) {
        case 'page':
          return {
            type,
            title: value.item
              ? item(value.item)
              : value.pageId
                ? (pages.get(value.pageId) ?? t('gone'))
                : t('page.unset'),
            detail: value.timeoutDays ? t('page.detail', { days: value.timeoutDays }) : null,
          };
        case 'action':
          return {
            type,
            title: value.action ? t('action.title', { tag: value.action.tag }) : t('action.unset'),
            detail: t('action.detail'),
          };
        case 'untag':
          return {
            type,
            title: value.tag ? t('untag.title', { tag: value.tag }) : t('action.unset'),
            detail: null,
          };
        case 'access':
          return {
            type,
            title: value.item ? t('access.title', { item: item(value.item) }) : t('access.unset'),
            detail: value.forGood
              ? t('access.forGood')
              : value.days
                ? t('access.days', { days: value.days })
                : null,
          };
        case 'coupon':
          return {
            type,
            title: value.value
              ? t('coupon.title', {
                  discount: discountLabel(
                    { kind: value.discount, value: value.value, currency: value.currency },
                    locale,
                  ),
                  scope:
                    value.appliesTo !== 'items'
                      ? t(`coupon.scopes.${value.appliesTo}`)
                      : value.item
                        ? item(value.item)
                        : t('choose'),
                })
              : t('coupon.unset'),
            detail: value.validFor
              ? t(`coupon.validFor.${value.unit}`, { count: value.validFor })
              : null,
          };
        case 'wait':
          return {
            type,
            title: value.amount
              ? t(`wait.title.${value.unit}`, { count: value.amount })
              : t('wait.unset'),
            detail: value.workdays ? t('wait.workdays') : null,
          };
        case 'condition':
          return { type, title: ruleTitle('condition', value.rule), detail: null };
        case 'until':
          return {
            type,
            title: ruleTitle('until', value.rule),
            detail: value.timeoutDays ? t('until.detail', { days: value.timeoutDays }) : null,
          };
        case 'date':
          return value.mode === 'weekday'
            ? {
                type,
                title: t('date.title', {
                  day: weekdayName(value.weekday, locale),
                  time: value.time,
                }),
                detail: t('date.nearest'),
              }
            : {
                type,
                title: value.date
                  ? t('date.title', { day: day(value.date), time: value.time })
                  : t('date.unset'),
                detail: null,
              };
        case 'alert':
          return { type, title: value.text.trim() || t('alert.unset'), detail: t('alert.detail') };
        case 'notice':
          return {
            type,
            title: value.title.trim() || t('notice.unset'),
            detail: t(`notice.channels.${value.email ? 'email' : 'panel'}`),
          };
        case 'move':
          return {
            type,
            title: value.funnelId
              ? t('moveTo.title', { funnel: funnels.get(value.funnelId) ?? t('gone') })
              : t('moveTo.unset'),
            detail: null,
          };
        case 'goto': {
          const target = definition.steps.find(({ id }) => id === value.target);
          return {
            type,
            title: target
              ? t('goto.title', { step: step(target, definition).title })
              : t('goto.unset'),
            detail: null,
          };
        }
      }
    }

    /** A rule that does not name all it asks for yet has no title of its own. */
    function ruleTitle(step: 'condition' | 'until', rule: FunnelRule | null): string {
      switch (rule?.kind) {
        case 'has-item':
          return t(`${step}.title.has-item`, { item: item(rule.item) });
        case 'course-progress': {
          const { courseId, percent } = rule;
          if (!courseId || !percent) break;
          const course = item({ kind: 'course', id: courseId });
          return percent === 100
            ? t(`${step}.title.course-done`, { course })
            : t(`${step}.title.course-progress`, { course, percent });
        }
        case 'lesson-done':
          if (!rule.courseId || !rule.lessonId) break;
          return t(`${step}.title.lesson-done`, {
            lesson: lessons.get(rule.lessonId) ?? t('gone'),
          });
        case 'inactive':
          if (!rule.days) break;
          return t(`${step}.title.inactive`, { days: rule.days });
        case 'spent':
          if (!rule.amount) break;
          return t('condition.title.spent', {
            amount: new Intl.NumberFormat(locale, {
              style: 'currency',
              currency: rule.currency,
            }).format(rule.amount / 100),
          });
        case 'has-tag':
          return t('condition.title.has-tag', { tag: rule.tag });
        case 'marketing-consent':
          return t('condition.title.marketing-consent');
        case undefined:
          break;
      }
      return t(`${step}.unset`);
    }

    return { entry, step };
  }, [choices, locale, t]);
}
