'use client';

import type { FunnelStatus } from '@openeduro/funnels/rules';
import {
  Alert,
  Badge,
  Button,
  DataList,
  EmptyState,
  Link,
  Menu,
  useSnackbar,
  type BadgeProps,
  type MenuItem,
} from '@openeduro/ui';
import { Copy, Pause, Pencil, Play, Trash2, Workflow } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition, type RefObject } from 'react';
import { pageCount, searchTerm } from '../../../../../lib/course-forms';
import { FUNNEL_LIST_PAGE_SIZE, funnelEditorPath } from '../../../../../lib/funnel-forms';
import { duplicateFunnelAction, setFunnelPausedAction } from './actions';
import { DeleteFunnelDialog, FunnelFormDialog, useFailureText } from './funnel-dialogs';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

export interface FunnelRow {
  id: string;
  name: string;
  status: FunnelStatus;
  steps: number;
  /** People going through it now. */
  people: number;
  publishedAt: string | null;
}

export const STATUS_VARIANTS: Record<FunnelStatus, NonNullable<BadgeProps['variant']>> = {
  draft: 'warning',
  active: 'success',
  changed: 'info',
  paused: 'neutral',
};

/**
 * The list of mockup `FunnelsList`: search and pages live in the address (`?q=…&page=…`) and the server answers. A row
 * opens the editor; its menu renames, copies, pauses and deletes. Entries and conversion come with the analytics.
 */
export function FunnelList({
  funnels,
  total,
  funnelTotal,
  page,
  query,
  limit,
}: {
  funnels: readonly FunnelRow[];
  /** Funnels found by the search. */
  total: number;
  /** All the platform's funnels; none shows the empty state. */
  funnelTotal: number;
  page: number;
  query: string;
  limit: { used: number; limit: number } | null;
}) {
  const t = useTranslations('web.funnels');
  const router = useRouter();
  const pathname = usePathname();
  const [input, setInput] = useState(query);
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState<string>();
  const sent = useRef(query);
  const listRef = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Back and forward change the address, not the field: follow them, but never undo what is being typed.
  useEffect(() => {
    if (query === sent.current) return;
    sent.current = query;
    setInput(query);
  }, [query]);

  const show = useCallback(
    (term: string, nextPage: number) => {
      sent.current = term;
      const params = new URLSearchParams();
      if (term) params.set('q', term);
      if (nextPage > 1) params.set('page', String(nextPage));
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
    const timer = setTimeout(() => show(term, 1), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, show]);

  function clearSearch() {
    setInput('');
    show('', 1);
    listRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
  }

  // At a hosted edition's limit the create buttons are real, disabled buttons.
  const create = (label: string) =>
    limit ? (
      <Button disabled>{label}</Button>
    ) : (
      <FunnelFormDialog trigger={<Button>{label}</Button>} />
    );
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
            {t('title')}
          </h1>
          <p className="text-text-secondary">{t('description')}</p>
        </div>
        {funnelTotal > 0 ? create(t('newFunnel')) : null}
      </div>
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <div ref={listRef}>
        <DataList
          labels={{
            search: t('list.search'),
            previous: t('list.previous'),
            next: t('list.next'),
            page: (current, pages) => t('list.page', { current, total: pages }),
            loading: t('list.loading'),
            noResults: t('list.noResults', { query }),
            retry: t('list.retry'),
          }}
          state={pending ? 'loading' : 'ready'}
          query={input}
          onQueryChange={setInput}
          page={page}
          pageCount={pageCount(total, FUNNEL_LIST_PAGE_SIZE)}
          onPageChange={(next) => show(query, next)}
          items={funnels}
          getKey={(row) => row.id}
          renderItem={(row) => (
            <Row
              row={row}
              atLimit={limit !== null}
              fallbackFocus={heading}
              onFailure={setFailure}
            />
          )}
          totalCount={funnelTotal}
          empty={
            <EmptyState
              icon={<Workflow />}
              title={t('list.empty')}
              description={t('list.emptyDescription')}
              action={create(t('list.create'))}
            />
          }
          noResults={
            <div className="flex flex-col items-center gap-2">
              <strong className="text-text-primary">{t('list.noResults', { query })}</strong>
              <span>{t('list.noResultsHint')}</span>
              <Button variant="outline" size="sm" onClick={clearSearch}>
                {t('list.clearSearch')}
              </Button>
            </div>
          }
          notice={
            limit ? (
              <Alert tone="info">
                <strong>{t('list.limit')}</strong> {t('list.limitDescription', limit)}
              </Alert>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

function Row({
  row,
  atLimit,
  fallbackFocus,
  onFailure,
}: {
  row: FunnelRow;
  atLimit: boolean;
  fallbackFocus: RefObject<HTMLElement | null>;
  onFailure: (text: string | undefined) => void;
}) {
  const t = useTranslations('web.funnels');
  const failureText = useFailureText();
  const format = useFormatter();
  const snackbar = useSnackbar();
  const router = useRouter();
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const deleted = useRef(false);
  const busy = useRef(false);

  async function run(
    action: () => ReturnType<typeof duplicateFunnelAction | typeof setFunnelPausedAction>,
    done: string,
  ) {
    if (busy.current) return;
    busy.current = true;
    onFailure(undefined);
    const result = await action().catch(() => null);
    busy.current = false;
    if (!result?.ok) {
      onFailure(failureText(result?.failure));
      return;
    }
    snackbar.show(done);
    router.refresh();
  }

  const paused = row.status === 'paused';
  const pause: MenuItem[] =
    row.status === 'draft'
      ? []
      : [
          {
            label: t(paused ? 'pause.resume' : 'pause.pause'),
            icon: paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />,
            onSelect: () =>
              void run(
                () => setFunnelPausedAction(row.id, !paused),
                t(paused ? 'pause.resumed' : 'pause.paused'),
              ),
          },
        ];
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <Link
        href={funnelEditorPath(row.id)}
        className="min-w-40 flex-1 truncate rounded-sm font-medium text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {row.name}
      </Link>
      <dl className="grid grid-cols-3 gap-x-6 text-sm sm:w-96 sm:grid-cols-[4rem_7rem_1fr]">
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.steps')}</dt>
          <dd className="tabular-nums">{row.steps}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.people')}</dt>
          <dd className="tabular-nums">{format.number(row.people)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.published')}</dt>
          <dd className="tabular-nums">
            {row.publishedAt
              ? format.dateTime(new Date(row.publishedAt), { dateStyle: 'medium' })
              : t('neverPublished')}
          </dd>
        </div>
      </dl>
      <span className="sm:w-52">
        <Badge variant={STATUS_VARIANTS[row.status]}>{t(`status.${row.status}`)}</Badge>
      </span>
      <Menu
        label={t('actions', { name: row.name })}
        items={[
          {
            label: t('rename.open'),
            icon: <Pencil aria-hidden="true" />,
            onSelect: () => setDialog('rename'),
          },
          {
            label: t('duplicate.open'),
            icon: <Copy aria-hidden="true" />,
            disabled: atLimit,
            onSelect: () => void run(() => duplicateFunnelAction(row.id), t('duplicate.done')),
          },
          ...pause,
          'separator',
          {
            label: t('delete.open'),
            icon: <Trash2 aria-hidden="true" />,
            tone: 'danger',
            onSelect: () => setDialog('delete'),
          },
        ]}
      />
      <FunnelFormDialog
        funnel={row}
        open={dialog === 'rename'}
        onOpenChange={(open) => setDialog(open ? 'rename' : null)}
      />
      <DeleteFunnelDialog
        funnel={row}
        open={dialog === 'delete'}
        onOpenChange={(open) => setDialog(open ? 'delete' : null)}
        onDeleted={() => {
          deleted.current = true;
        }}
        onCloseAutoFocus={(event) => {
          if (!deleted.current) return;
          event.preventDefault();
          fallbackFocus.current?.focus();
        }}
      />
    </div>
  );
}
