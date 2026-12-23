'use client';

import {
  DOCUMENT_STATUSES,
  type DocumentError,
  type DocumentKind,
  type DocumentStatus,
  type EmailStatus,
  type InvoicingProvider,
} from '@openeduro/invoicing/rules';
import { Alert, Badge, Button, cn, EmptyState, Link, Select, useSnackbar } from '@openeduro/ui';
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type MouseEvent,
} from 'react';
import { pageCount } from '../../../../../../lib/course-forms';
import {
  DOCUMENTS_PAGE_SIZE,
  withParams,
  type RetryKind,
  type RetryNotice,
} from '../../../../../../lib/invoicing-forms';
import { PAYMENT_SETTINGS_PATH } from '../../../../../../lib/payment-forms';
import { ORDERS_PATH } from '../../../../../../lib/order-forms';
import { formatMoney } from '../../../../../../lib/price-forms';
import { pageButtons, pageRange } from '../../../../../../lib/student-forms';
import { ConfirmRetryDialog, type RetryTarget } from './confirm-retry-dialog';
import { retryDocumentAction, type RetryResult } from './invoicing-actions';

/** A document as the page sends it, with its order's number and buyer. */
export interface DocumentRow {
  id: string;
  kind: DocumentKind;
  provider: InvoicingProvider;
  /** The service account it was sent to (Fakturownia's prefix, wFirma's company id); null for inFakt. */
  providerAccount: string | null;
  status: DocumentStatus;
  number: string | null;
  /** The service's page of the document, checked to be a web page. */
  link: string | null;
  errorCode: DocumentError | null;
  emailStatus: EmailStatus | null;
  amount: number;
  currency: string;
  retry: RetryKind;
  order: { id: string; number: number; buyerName: string; buyerEmail: string } | null;
}

const STATUS_BADGES: Record<DocumentStatus, 'success' | 'info' | 'danger'> = {
  issued: 'success',
  pending: 'info',
  failed: 'danger',
};

/**
 * "Dokumenty" (PLAN 3 invoicing, ADR 0033; each order's own on its page, ADR 0037): the documents the invoicing service
 * issued (or could not), newest first, with their order and buyer, a status filter and pages in the address, read on
 * the server; while it reads, the list is marked busy and the filter shows the status asked for. "Ponów" queues a
 * failed document (or its e-mail) again; one the service may have created asks the creator to check there first. No
 * search: the orders list searches orders, and each order's page lists its documents.
 */
export function DocumentsList({
  rows,
  total,
  status,
  page,
  query,
  connected,
  headingId,
}: {
  /** Null when the documents could not be read. */
  rows: readonly DocumentRow[] | null;
  total: number;
  status: DocumentStatus | null;
  page: number;
  /** The page's address query, so the other sections' parameters stay. */
  query: string;
  connected: boolean;
  /** The section's heading (focusable): the focus goes there when a retried row loses its button. */
  headingId: string;
}) {
  const t = useTranslations('web.settings.invoicing.documents');
  const router = useRouter();
  const ids = useId();
  const [pending, startTransition] = useTransition();
  // The status asked for, until the address has it: the filter does not snap back while the list reads.
  const [shownStatus, showStatus] = useOptimistic(status);
  const filterRef = useRef<HTMLSelectElement>(null);
  // The address last asked for: a change made while another is on its way builds on it, not on the older address.
  const asked = useRef(query);
  useEffect(() => {
    asked.current = query;
  }, [query]);

  // In a transition: a later change replaces an earlier one still on its way, and the last one asked for wins.
  const show = (changes: Record<string, string | null>) =>
    startTransition(() => {
      if ('documents' in changes) {
        showStatus(DOCUMENT_STATUSES.find((each) => each === changes.documents) ?? null);
      }
      const search = withParams(new URLSearchParams(asked.current), changes);
      asked.current = search.slice(1);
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
          value={shownStatus ?? ''}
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
        <DocumentsTable rows={rows} busy={pending} headingId={headingId} />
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

/**
 * The documents with their status, the service's page and "Ponów". On an order's page (`forOrder`) the order and
 * buyer columns are left out; elsewhere each order links to its page (ADR 0037).
 */
export function DocumentsTable({
  rows,
  busy,
  headingId,
  forOrder = false,
}: {
  rows: readonly DocumentRow[];
  busy: boolean;
  headingId: string;
  forOrder?: boolean;
}) {
  const t = useTranslations('web.settings.invoicing.documents');
  const tInvoicing = useTranslations('invoicing');
  const locale = useLocale();
  const snackbar = useSnackbar();
  const router = useRouter();
  const [retrying, setRetrying] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [notice, setNotice] = useState<RetryNotice>();
  // The confirmation of an `unconfirmed` document; its target stays while the dialog closes.
  const [target, setTarget] = useState<RetryTarget | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmNotice, setConfirmNotice] = useState<RetryNotice>();
  const opener = useRef<HTMLElement | null>(null);
  const confirmed = useRef(false);

  const documentName = (row: DocumentRow) =>
    `${tInvoicing(`documents.kinds.${row.kind}`)} ${row.number ?? t('noNumber')}`;
  // A retried document is pending now: its button goes, so the focus goes to the section's heading.
  const focusHeading = () => document.getElementById(headingId)?.focus();

  /** One retry at a time, however often it is clicked. Null while another one is on its way. */
  async function send(id: string, withConfirmation: boolean): Promise<RetryResult | null> {
    if (pendingRef.current) return null;
    pendingRef.current = true;
    setRetrying(id);
    const result = await retryDocumentAction(id, { confirmed: withConfirmation }).catch(() => null);
    pendingRef.current = false;
    setRetrying(null);
    return result ?? { ok: false, notice: 'unexpected' };
  }

  function retried() {
    // Announced by the snackbar's status region.
    snackbar.show(t('retried'));
    router.refresh();
  }

  function askConfirmation(row: DocumentRow) {
    setTarget({ id: row.id, name: documentName(row), provider: row.provider });
    setConfirmNotice(undefined);
    setConfirming(true);
  }

  async function retry(row: DocumentRow, event: MouseEvent<HTMLElement>) {
    opener.current = event.currentTarget;
    setNotice(undefined);
    if (row.retry === 'confirm') {
      askConfirmation(row);
      return;
    }
    const result = await send(row.id, false);
    if (!result) return;
    if (result.ok) {
      retried();
      focusHeading();
      return;
    }
    // It became unconfirmed since the list was read: the creator checks in the service first.
    if (result.notice === 'confirmation-required') {
      askConfirmation(row);
      return;
    }
    setNotice(result.notice);
  }

  async function confirmRetry() {
    if (!target) return;
    setConfirmNotice(undefined);
    const result = await send(target.id, true);
    if (!result) return;
    if (result.ok) {
      confirmed.current = true;
      setConfirming(false);
      retried();
      return;
    }
    setConfirmNotice(result.notice);
  }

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
          <caption className="sr-only">{t('caption')}</caption>
          <thead className="bg-surface-muted text-text-secondary">
            <tr>
              {forOrder ? null : (
                <>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('columns.order')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('columns.buyer')}
                  </th>
                </>
              )}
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
                {forOrder ? null : (
                  <>
                    <th
                      scope="row"
                      className="px-3 py-3 font-normal whitespace-nowrap tabular-nums"
                    >
                      {row.order ? (
                        <Link
                          href={`${ORDERS_PATH}/${row.order.id}`}
                          className="text-primary hover:underline"
                        >
                          {t('order', { number: row.order.number })}
                        </Link>
                      ) : (
                        t('orderGone')
                      )}
                    </th>
                    <td className="px-3 py-3">
                      {row.order ? (
                        <span className="flex flex-col">
                          <span>{row.order.buyerName}</span>
                          <span className="text-text-secondary">{row.order.buyerEmail}</span>
                        </span>
                      ) : null}
                    </td>
                  </>
                )}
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
                    {row.status === 'failed' &&
                    row.errorCode === 'account-changed' &&
                    row.providerAccount ? (
                      <span className="text-text-secondary">
                        {t('documentAccount', { account: row.providerAccount })}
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
                        aria-label={
                          row.order
                            ? t('retryLabel', {
                                document: documentName(row),
                                number: row.order.number,
                              })
                            : t('retryLabelNoOrder', { document: documentName(row) })
                        }
                        aria-disabled={retrying !== null || undefined}
                        onClick={(event) => void retry(row, event)}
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
      <ConfirmRetryDialog
        target={target}
        open={confirming}
        notice={confirmNotice}
        pending={retrying !== null}
        onConfirm={() => void confirmRetry()}
        onOpenChange={setConfirming}
        onCloseAutoFocus={(event) => {
          // Back to the row's "Ponów", or to the heading once the retried row has none.
          event.preventDefault();
          const done = confirmed.current;
          confirmed.current = false;
          if (!done && opener.current?.isConnected) opener.current.focus();
          else focusHeading();
        }}
      />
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
