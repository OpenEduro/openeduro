/** Emails to the people who run a platform, from the installation's own name: plain text, as the account emails. */
import { createTranslator } from 'use-intl/core';
import type { EmailMessage } from './index';
import en from './messages/en.json' with { type: 'json' };
import pl from './messages/pl.json' with { type: 'json' };

const MESSAGES = { pl, en } as const;

export interface TeamAlert {
  /** What the creator wants to be told, in their words. */
  text: string;
  /** Null when the person's account is gone. */
  person: { name: string; url: string } | null;
}

/** What the creator's funnels want the team to know (ADR 0054), by what was to be told. */
export function teamAlertsEmail(input: {
  locale: 'pl' | 'en';
  to: string;
  platform: string;
  alerts: readonly TeamAlert[];
}): EmailMessage {
  const { locale, to, platform, alerts } = input;
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'teamAlerts' });
  const nameOf = ({ person }: TeamAlert) =>
    // One line, whatever a person typed as their name.
    person?.name.replace(/\s+/g, ' ').trim() || t('gone');
  const [first, ...others] = alerts;
  const groups = Map.groupBy(alerts, ({ text }) => text);
  const lines = [...groups].map(([text, told]) =>
    [
      text,
      ...told.map((alert) => `- ${nameOf(alert)}${alert.person ? `: ${alert.person.url}` : ''}`),
    ].join('\n'),
  );
  return {
    to,
    subject:
      first && others.length === 0
        ? t('subject', { person: nameOf(first), platform })
        : t('subjectMany', { count: alerts.length, platform }),
    text: [t('intro', { platform }), ...lines].join('\n\n'),
  };
}
