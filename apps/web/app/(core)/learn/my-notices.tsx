'use client';

import type { StudentNotice } from '@openeduro/app';
import { Button, Link } from '@openeduro/ui';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { HOME_TITLE_ID } from '../../../lib/learning-view';
import { closeNoticeAction } from './notice-actions';

/**
 * What the creator's funnels tell the student (ADR 0054), at the top of their home until they put it away. A message
 * goes from the screen at once; should saving that fail, it is back on the next visit.
 */
export function MyNotices({ notices }: { notices: readonly StudentNotice[] }) {
  const t = useTranslations('web.learn.notices');
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLUListElement>(null);
  const shown = notices.filter(({ id }) => !closed.has(id));

  function close(id: string) {
    // The button that had the focus goes away with its message: on to the next one, or the one before.
    const index = shown.findIndex((notice) => notice.id === id);
    const buttons = list.current?.querySelectorAll<HTMLElement>('[data-close-notice]');
    const next = buttons?.[index + 1] ?? buttons?.[index - 1];
    (next ?? document.getElementById(HOME_TITLE_ID))?.focus();
    setClosed((before) => new Set([...before, id]));
    closeNoticeAction(id).catch(() => undefined);
  }

  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="my-notices">
      <h2 id="my-notices" className="sr-only">
        {t('title')}
      </h2>
      <ul ref={list} className="flex flex-col gap-3">
        {shown.map((notice) => (
          <li
            key={notice.id}
            className="flex items-start justify-between gap-4 rounded-xl border border-border bg-surface-muted p-4"
          >
            <div className="flex min-w-0 flex-col gap-2">
              <h3 className="font-medium text-pretty break-words">{notice.title}</h3>
              <p className="break-words whitespace-pre-line text-text-secondary">{notice.text}</p>
              {notice.button ? (
                <Button asChild className="mt-1 self-start">
                  <Link href={notice.button.path}>{notice.button.label}</Link>
                </Button>
              ) : null}
            </div>
            <Button
              variant="ghost"
              size="icon"
              data-close-notice
              aria-label={t('close', { title: notice.title })}
              onClick={() => close(notice.id)}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
