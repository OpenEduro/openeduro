'use client';

import type { FunnelChoices } from '@openeduro/app';
import type { FunnelDefinition, FunnelItem, FunnelStep } from '@openeduro/funnels/rules';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { funnelItemValue } from '../../../../../../lib/funnel-forms';

export interface StepText {
  /** The kind of step: "Strona", "Czekaj", … */
  type: string;
  title: string;
  detail: string | null;
}

/** What the canvas and the panel call each step, from its settings. */
export function useStepText(choices: FunnelChoices) {
  const t = useTranslations('web.funnels.editor');
  return useMemo(() => {
    const titles = new Map(choices.items.map((item) => [funnelItemValue(item), item.title]));
    const pages = new Map(choices.pages.map((page) => [page.id, page.name]));
    const item = (value: FunnelItem) => titles.get(funnelItemValue(value)) ?? t('gone');

    const entry = ({ entry: { item: start, includeAdded } }: FunnelDefinition): StepText => ({
      type: t('types.entry'),
      title: start ? t('entry.title', { item: item(start) }) : t('entry.unset'),
      detail: start ? t(includeAdded ? 'entry.everyone' : 'entry.own') : null,
    });

    function step(value: FunnelStep, definition: FunnelDefinition): StepText {
      const type = t(`types.${value.type}`);
      switch (value.type) {
        case 'page':
          return {
            type,
            title: value.pageId ? (pages.get(value.pageId) ?? t('gone')) : t('page.unset'),
            detail: value.timeoutDays ? t('page.detail', { days: value.timeoutDays }) : null,
          };
        case 'action':
          return {
            type,
            title: value.action ? t('action.title', { tag: value.action.tag }) : t('action.unset'),
            detail: t('action.detail'),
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
          return { type, title: ruleTitle(value.rule), detail: null };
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

    function ruleTitle(rule: Extract<FunnelStep, { type: 'condition' }>['rule']): string {
      switch (rule?.kind) {
        case 'has-item':
          return t('condition.title.has-item', { item: item(rule.item) });
        case 'has-tag':
          return t('condition.title.has-tag', { tag: rule.tag });
        case 'marketing-consent':
          return t('condition.title.marketing-consent');
        case undefined:
          return t('condition.unset');
      }
    }

    return { entry, step };
  }, [choices, t]);
}
