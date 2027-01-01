'use client';

import type { CertificateStatus } from '@openeduro/certificates/rules';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  DataList,
  EmptyState,
  Link,
  Menu,
  type BadgeProps,
} from '@openeduro/ui';
import { Award } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import {
  ISSUED_PAGE_SIZE,
  certificatePath,
  dayDate,
} from '../../../../../../../../lib/certificate-forms';
import { pageCount, searchTerm } from '../../../../../../../../lib/course-forms';
import { useLastPresent } from '../../../../../../../../lib/use-last-present';
import { IssueDialog, RenameDialog, RevokeDialog } from './issued-dialogs';

export interface IssuedRow {
  id: string;
  number: string;
  name: string;
  /** `YYYY-MM-DD`, as the certificate says. */
  issuedOn: string;
  expiresOn: string | null;
  status: CertificateStatus;
  /** Its public page. */
  href: string;
}

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const BADGES: Record<CertificateStatus, NonNullable<BadgeProps['variant']>> = {
  valid: 'success',
  revoked: 'danger',
  expired: 'neutral',
};

type Action = { kind: 'rename' | 'revoke'; row: IssuedRow };

/** The list of mockup `CertificatesIssued`; the search and the page live in the address and the server answers. */
export function IssuedCertificates({
  courseId,
  courseTitle,
  rows,
  total,
  all,
  page,
  query,
  enabled,
  canManage,
}: {
  courseId: string;
  courseTitle: string;
  rows: readonly IssuedRow[];
  /** Certificates the search finds. */
  total: number;
  /** All the course's; none shows the empty state. */
  all: number;
  page: number;
  query: string;
  /** Whether the course issues certificates now. */
  enabled: boolean;
  canManage: boolean;
}) {
  const t = useTranslations('web.certificates');
  const format = useFormatter();
  const router = useRouter();
  const pathname = usePathname();
  const [input, setInput] = useState(query);
  const [issuing, setIssuing] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const shown = useLastPresent(action);
  const [pending, startTransition] = useTransition();
  const sent = useRef(query);
  const listRef = useRef<HTMLDivElement>(null);
  const issueRef = useRef<HTMLButtonElement>(null);

  // Back and forward change the address, not the field: follow them, but never undo what is being typed.
  useEffect(() => {
    if (pending || query === sent.current) return;
    sent.current = query;
    setInput(query);
  }, [query, pending]);

  const show = useCallback(
    (next: { query: string; page: number }) => {
      sent.current = next.query;
      const params = new URLSearchParams();
      if (next.query) params.set('q', next.query);
      if (next.page > 1) params.set('page', String(next.page));
      const search = params.toString();
      startTransition(() => {
        router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
      });
    },
    [router, pathname],
  );

  useEffect(() => {
    const term = searchTerm(input);
    if (term === sent.current) return;
    const timer = setTimeout(() => show({ query: term, page: 1 }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, show]);

  function clearSearch() {
    setInput('');
    show({ query: '', page: 1 });
    listRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
  }

  /** The row's dialogs open from its menu, so they give the focus back to the menu's button. */
  function focusMenu(event: Event) {
    event.preventDefault();
    listRef.current
      ?.querySelector<HTMLElement>(`[data-certificate="${shown?.row.id ?? ''}"] [aria-haspopup]`)
      ?.focus();
  }

  const day = (date: string) =>
    format.dateTime(dayDate(date), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <Breadcrumbs
            label={t('issued.breadcrumbs')}
            backLabel={t('issued.back')}
            items={[
              { label: t('issued.courses'), href: '/admin/courses' },
              { label: courseTitle, href: `/admin/courses/${courseId}` },
              { label: t('issued.certificate'), href: certificatePath(courseId) },
              { label: t('issued.title') },
            ]}
          />
          <h1 className="text-2xl font-semibold text-pretty">{t('issued.title')}</h1>
          <p className="text-text-secondary tabular-nums">
            {t('issued.summary', { course: courseTitle, count: all })}
          </p>
        </div>
        {enabled && canManage ? (
          <Button ref={issueRef} onClick={() => setIssuing(true)}>
            {t('issued.issue')}
          </Button>
        ) : null}
      </div>
      {enabled ? null : (
        <Alert tone="info">
          {t('issued.off')}{' '}
          <Link
            href={certificatePath(courseId)}
            className="font-medium underline underline-offset-2"
          >
            {t('issued.turnOn')}
          </Link>
        </Alert>
      )}
      <div ref={listRef}>
        <DataList
          labels={{
            search: t('issued.search'),
            previous: t('issued.previous'),
            next: t('issued.next'),
            page: (current, pages) => t('issued.page', { current, total: pages }),
            loading: t('issued.loading'),
            noResults: t('issued.noResults', { query }),
            retry: t('issued.retry'),
          }}
          state={pending ? 'loading' : 'ready'}
          query={input}
          onQueryChange={setInput}
          page={page}
          pageCount={pageCount(total, ISSUED_PAGE_SIZE)}
          onPageChange={(next) => show({ query: searchTerm(input), page: next })}
          items={rows}
          getKey={(row) => row.id}
          totalCount={all}
          renderItem={(row) => (
            <div data-certificate={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex min-w-48 flex-1 flex-col">
                <span className="font-medium wrap-anywhere">{row.name}</span>
                <span className="font-mono text-sm text-text-secondary">{row.number}</span>
              </div>
              <span className="text-sm text-text-secondary tabular-nums sm:w-64">
                {t(row.expiresOn ? 'issued.datesUntil' : 'issued.dates', {
                  issued: day(row.issuedOn),
                  expires: row.expiresOn ? day(row.expiresOn) : '',
                })}
              </span>
              <span className="sm:w-24">
                <Badge variant={BADGES[row.status]}>{t(`status.${row.status}`)}</Badge>
              </span>
              <Menu
                label={t('issued.actions', { name: row.name, number: row.number })}
                items={[
                  {
                    label: t('issued.open'),
                    onSelect: () => window.open(row.href, '_blank', 'noopener'),
                  },
                  ...(canManage
                    ? [
                        {
                          label: t('rename.action'),
                          disabled: row.status === 'revoked',
                          onSelect: () => setAction({ kind: 'rename', row }),
                        },
                        {
                          label: t('revoke.action'),
                          tone: 'danger' as const,
                          disabled: row.status === 'revoked',
                          onSelect: () => setAction({ kind: 'revoke', row }),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          )}
          empty={
            <EmptyState
              icon={<Award />}
              title={t('issued.empty')}
              description={t('issued.emptyDescription')}
            />
          }
          noResults={
            <div className="flex flex-col items-center gap-2">
              <strong className="text-text-primary">{t('issued.noResults', { query })}</strong>
              <span>{t('issued.noResultsHint')}</span>
              <Button variant="outline" size="sm" onClick={clearSearch}>
                {t('issued.clearSearch')}
              </Button>
            </div>
          }
        />
      </div>
      <IssueDialog
        courseId={courseId}
        open={issuing}
        onOpenChange={setIssuing}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          issueRef.current?.focus();
        }}
      />
      {shown ? (
        <>
          <RenameDialog
            courseId={courseId}
            row={shown.row}
            open={action?.kind === 'rename'}
            onOpenChange={() => setAction(null)}
            onCloseAutoFocus={focusMenu}
          />
          <RevokeDialog
            courseId={courseId}
            row={shown.row}
            open={action?.kind === 'revoke'}
            onOpenChange={() => setAction(null)}
            onCloseAutoFocus={focusMenu}
          />
        </>
      ) : null}
    </div>
  );
}
