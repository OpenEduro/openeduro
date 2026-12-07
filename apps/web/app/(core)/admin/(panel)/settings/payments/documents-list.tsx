'use client';

import {
  DOCUMENT_STATUSES,
  type DocumentError,
  type DocumentKind,
  type DocumentStatus,
  type EmailStatus,
} from '@openeduro/invoicing/rules';
import { Alert, Badge, Button, cn, EmptyState, Select, useSnackbar } from '@openeduro/ui';
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';
import { pageCount } from '../../../../../../lib/course-forms';
import {
  DOCUMENTS_PAGE_SIZE,
  withParams,
  type RetryKind,
} from '../../../../../../lib/invoicing-forms';
import { PAYMENT_SETTINGS_PATH } from '../../../../../../lib/payment-forms';
import { formatMoney } from '../../../../../../lib/price-forms';
import { pageButtons, pageRange } from '../../../../../../lib/student-forms';
import { retryDocumentAction, type RetryNotice } from './invoicing-actions';

/** A document as the page sends it, with its order's number and buyer. */
export interface DocumentRow {
  id: string;
  kind: DocumentKind;
  status: DocumentStatus;
  number: string | null;
  /** The service's page of the document, checked to be a web page. */
  link: string | null;
  errorCode: DocumentError | null;
  emailStatus: EmailStatus | null;
  amount: number;
  currency: string;
  retry: RetryKind;
  order: { number: number; buyerName: string; buyerEmail: string } | null;
}

const STATUS_BADGES: Record<DocumentStatus, 'success' | 'info' | 'danger'> = {
  issued: 'success',
  pending: 'info',
  failed: 'danger',
};

/**
 * "Dokumenty" (PLAN 3 invoicing, ADR 0033), until they move to the Orders screens: the documents the invoicing service
 * issued (or could not), newest first, with their order and buyer, a status filter and pages in the address, read on
 * the server; while it reads, the list is marked busy. "Ponów" queues a failed document (or its e-mail) again.
 */
export function DocumentsList({
  rows,
  total,
  status,
  page,
  query,
  connected,
}: {
  /** Null when the documents could not be read. */
  rows: readonly DocumentRow[] | null;
  total: number;
  status: DocumentStatus | null;
  page: number;
  /** The page's address query, so the other sections' parameters stay. */
  query: string;
  connected: boolean;
}) {
  const t = useTranslations('web.settings.invoicing.documents');
  const router = useRouter();
  const ids = useId();
  const [pending, startTransition] = useTransition();
  const filterRef = useRef<HTMLSelectElement>(null);

  const show = (changes: Record<string, string | null>) =>
    startTransition(() => {
      const search = withParams(new URLSearchParams(query), changes);
      router.replace(`${PAYMENT_SETTINGS_PATH}${search}#documents`, { scroll: false });
    });

  if (rows === null) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-danger-background p-4 text-sm text-danger-foreground"
      >
        <p>{t('error')}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => startTransition(() => router.refresh())}
          aria-disabled={pending || undefined}
        >
          {t('retryList')}
        </Button>
      </div>
    );
  }
  if (total === 0 && status === null) {
    return (
      <EmptyState
        headingLevel={3}
        icon={<FileText />}
        title={t('emptyTitle')}
        description={connected ? t('emptyConnected') : t('emptyNotConnected')}
      />
    );
  }

  const pages = pageCount(total, DOCUMENTS_PAGE_SIZE);
  const range = pageRange(page, total, DOCUMENTS_PAGE_SIZE);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5 self-start">
        <label htmlFor={`${ids}-status`} className="text-sm font-medium">
          {t('filter')}
        </label>
        <Select
          ref={filterRef}
          id={`${ids}-status`}
          value={status ?? ''}
          onChange={(event) => show({ documents: event.target.value || null, documentsPage: null })}
          className="min-w-48"
        >
          <option value="">{t('all')}</option>
          {DOCUMENT_STATUSES.map((each) => (
            <option key={each} value={each}>
              {t(`filters.${each}`)}
            </option>
          ))}
        </Select>
      </div>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-6 text-center">
          <strong className="font-semibold">{t('noResults')}</strong>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              show({ documents: null, documentsPage: null });
              filterRef.current?.focus();
            }}
          >
            {t('showAll')}
          </Button>
        </div>
      ) : (
        <DocumentsTable rows={rows} busy={pending} />
      )}
      <p role="status" className="sr-only">
        {pending ? t('loading') : rows.length === 0 ? t('noResults') : t('pagination.range', range)}
      </p>
      {rows.length > 0 ? (
        <Pagination
          page={page}
          pages={pages}
          range={range}
          onPage={(next) => show({ documentsPage: next > 1 ? String(next) : null })}
        />
      ) : null}
    </div>
  );
}

function DocumentsTable({ rows, busy }: { rows: readonly DocumentRow[]; busy: boolean }) {
  const t = useTranslations('web.settings.invoicing.documents');
  const tInvoicing = useTranslations('invoicing');
  const locale = useLocale();
  const snackbar = useSnackbar();
  const router = useRouter();
  const [retrying, setRetrying] = useState<string | null>(null);
  const [notice, setNotice] = useState<RetryNotice>();

  async function retry(row: DocumentRow) {
    if (retrying) return;
    setRetrying(row.id);
    setNotice(undefined);
    const result = await retryDocumentAction(row.id).catch(() => null);
    setRetrying(null);
    if (result?.ok) {
      snackbar.show(t('retried'));
      router.refresh();
      return;
    }
    setNotice(result && !result.ok ? result.notice : 'unexpected');
  }

  const documentName = (row: DocumentRow) =>
    `${tInvoicing(`documents.kinds.${row.kind}`)} ${row.number ?? t('noNumber')}`;
  return (
    <div className="flex flex-col gap-3">
      {notice ? (
        <Alert tone="error">
          {notice === 'unexpected' ? t('notices.unexpected') : tInvoicing(`errors.${notice}`)}
        </Alert>
      ) : null}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table
          aria-busy={busy || undefined}
          className={cn('w-full text-left text-sm', busy && 'opacity-60')}
        >
          <thead className="bg-surface-muted text-text-secondary">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('columns.order')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('columns.buyer')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('columns.amount')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('columns.document')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('columns.status')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                <span className="sr-only">{t('columns.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.id} className="align-top">
                <td className="px-3 py-3 whitespace-nowrap tabular-nums">
                  {row.order ? t('order', { number: row.order.number }) : t('orderGone')}
                </td>
                <td className="px-3 py-3">
                  {row.order ? (
                    <span className="flex flex-col">
                      <span>{row.order.buyerName}</span>
                      <span className="text-text-secondary">{row.order.buyerEmail}</span>
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatMoney(row.amount, row.currency, locale)}
                </td>
                <td className="px-3 py-3">
                  <span className="flex flex-col">
                    <span>{tInvoicing(`documents.kinds.${row.kind}`)}</span>
                    <span className="font-mono text-text-secondary">
                      {row.number ?? t('noNumber')}
                    </span>
                  </span>
                </td>
                <td className="px-3 py-3">
                  <span className="flex flex-col items-start gap-1">
                    <Badge variant={STATUS_BADGES[row.status]}>
                      {t(`status.${row.status}`, { kind: row.kind })}
                    </Badge>
                    {row.status === 'failed' && row.errorCode ? (
                      <span className="text-danger-foreground">
                        {tInvoicing(`documentErrors.${row.errorCode}`)}
                      </span>
                    ) : null}
                    {row.emailStatus ? (
                      <span
                        className={
                          row.emailStatus === 'failed'
                            ? 'text-danger-foreground'
                            : 'text-text-secondary'
                        }
                      >
                        {t('email', {
                          status: tInvoicing(`documents.emailStatuses.${row.emailStatus}`),
                        })}
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className="px-3 py-3">
                  <span className="flex flex-wrap justify-end gap-1">
                    {row.link ? (
                      <Button asChild variant="ghost" size="sm">
                        <a
                          href={row.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t('openLabel', { document: documentName(row) })}
                        >
                          {t('open')}
                        </a>
                      </Button>
                    ) : null}
                    {row.retry ? (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={t('retryLabel', {
                          document: documentName(row),
                          number: row.order?.number ?? 0,
                        })}
                        aria-disabled={retrying !== null || undefined}
                        onClick={() => void retry(row)}
                      >
                        {t('retry')}
                      </Button>
                    ) : null}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The list's pages: "1–10 z 23", then ‹, the page buttons and ›. */
function Pagination({
  page,
  pages,
  range,
  onPage,
}: {
  page: number;
  pages: number;
  range: { from: number; to: number; total: number };
  onPage: (page: number) => void;
}) {
  const t = useTranslations('web.settings.invoicing.documents.pagination');
  return (
    <nav aria-label={t('label')} className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-sm text-text-secondary">{t('range', range)}</span>
      {pages > 1 ? (
        <div className="flex gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label={t('previous')}
            // Not `disabled`: a button that is disabled while it has the focus drops it.
            aria-disabled={page <= 1 || undefined}
            onClick={() => {
              if (page > 1) onPage(page - 1);
            }}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          {pageButtons(page, pages).map((each, index) =>
            each === 'gap' ? (
              <span key={`gap-${index}`} aria-hidden="true" className="self-center px-1">
                …
              </span>
            ) : (
              <Button
                key={each}
                variant="outline"
                aria-label={t('page', { page: each })}
                aria-current={each === page ? 'page' : undefined}
                onClick={() => onPage(each)}
                className={cn(
                  'min-w-9 px-2 tabular-nums',
                  each === page && 'border border-primary bg-accent text-accent-foreground',
                )}
              >
                {each}
              </Button>
            ),
          )}
          <Button
            variant="outline"
            size="icon"
            aria-label={t('next')}
            aria-disabled={page >= pages || undefined}
            onClick={() => {
              if (page < pages) onPage(page + 1);
            }}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </nav>
  );
}
