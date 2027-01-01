'use client';

import { PRODUCT_STATUSES, type ProductKind, type ProductStatus } from '@openeduro/products/rules';
import { Button, Card, CardContent, FormField, Link, Select, useSnackbar } from '@openeduro/ui';
import { Archive, ArchiveRestore, Copy, ExternalLink, Link2, Trash2, Users } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { formatMoney } from '../../../../../../lib/price-forms';
import { buyLink, PRODUCTS_PATH } from '../../../../../../lib/product-list';
import { settle } from '../../../../../../lib/product-list-actions';
import type { SaleMoment } from '../../../../../../lib/product-forms';
import { changeStatusAction, duplicateItemAction } from '../(list)/actions';
import { DeleteDialog } from '../(list)/delete-dialog';
import { useFailureText } from '../(list)/list-feedback';
import type { ProductListRow } from '../(list)/product-list';
import type { ProductStats } from './product';

export interface SidebarProduct {
  id: string;
  title: string;
  slug: string;
  kind: ProductKind;
  archived: boolean;
}

/**
 * The editor's sidebar (ADR 0035): the status and the main action, where the sale stands, the "Kup" link and the
 * preview, what the product sold, its buyers, and the actions on the whole product.
 */
export function EditorSidebar({
  product,
  status,
  statusError,
  onStatus,
  onPublish,
  moment,
  now,
  origin,
  stats,
  pending,
}: {
  product: SidebarProduct;
  status: ProductStatus;
  statusError?: string;
  onStatus: (status: ProductStatus) => void;
  /** "Opublikuj": the status becomes active and the form is saved. */
  onPublish: () => void;
  moment: SaleMoment;
  /** The editor's "now", so the countdown matches the server's render. */
  now: Date;
  origin: string;
  stats: ProductStats;
  pending: boolean;
}) {
  const t = useTranslations('web.products.editor');
  const tActions = useTranslations('web.products.list.actions');
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const snackbar = useSnackbar();
  const failureText = useFailureText();
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // One action at a time: a double click on "Duplikuj" makes one copy.
  const busy = useRef(false);
  const ref = { kind: 'product' as const, id: product.id };
  const link = buyLink(origin, { kind: 'product', slug: product.slug });

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      snackbar.show(tActions('copied'));
    } catch {
      setProblem(tActions('copyFailed', { link }));
    }
  }

  async function duplicate() {
    if (busy.current) return;
    busy.current = true;
    const result = await settle(duplicateItemAction(ref, product.title));
    busy.current = false;
    if (!result.ok) return setProblem(failureText(result.failure));
    snackbar.show(tActions('duplicated'));
    router.push(`${PRODUCTS_PATH}/${result.value}`);
  }

  async function archive(action: 'archive' | 'restore') {
    if (busy.current) return;
    busy.current = true;
    const result = await settle(changeStatusAction([ref], action));
    busy.current = false;
    const failed = result.ok ? result.value[0]?.failure : result.failure;
    if (failed) return setProblem(failureText(failed));
    snackbar.show(tActions('changed', { count: 1 }));
    router.refresh();
  }

  // The delete dialog takes a list row; only its kind, id and title are read.
  const row = { kind: 'product', id: product.id, title: product.title } as ProductListRow;

  return (
    <aside aria-label={t('sidebar.label')} className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-3">
          <FormField id="status" label={t('fields.status')} error={statusError}>
            {(field) => (
              <Select
                {...field}
                value={status}
                onChange={(event) => {
                  const chosen = PRODUCT_STATUSES.find((each) => each === event.target.value);
                  if (chosen) onStatus(chosen);
                }}
              >
                {PRODUCT_STATUSES.map((each) => (
                  <option key={each} value={each}>
                    {t(`statuses.${each}`)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {status !== 'active' ? (
            <Button aria-disabled={pending || undefined} onClick={onPublish}>
              {t('sidebar.publish')}
            </Button>
          ) : null}
          {moment ? (
            <p className="text-sm text-text-secondary">
              {t(`sidebar.${moment.kind}`, {
                when: format.relativeTime(moment.at, now),
                date: format.dateTime(moment.at, { dateStyle: 'medium', timeStyle: 'short' }),
              })}
            </p>
          ) : null}
          {product.archived ? (
            <p className="text-sm text-text-secondary">{t('sidebar.archived')}</p>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-2">
          <span className="text-sm font-medium">{t('sidebar.link')}</span>
          <code className="truncate rounded-md bg-background px-2 py-1 text-xs" title={link}>
            {link}
          </code>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void copyLink()}>
              <Link2 aria-hidden="true" />
              {tActions('copyLink')}
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <a href={link} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />
                {tActions('preview')}
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-2">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-text-secondary">{t('sidebar.sales')}</dt>
            <dd className="text-right font-medium tabular-nums">{format.number(stats.sales)}</dd>
            <dt className="text-text-secondary">{t('sidebar.revenue')}</dt>
            <dd className="text-right font-medium tabular-nums">
              {stats.revenue.length === 0
                ? formatMoney(0, 'PLN', locale)
                : stats.revenue.map((each) => (
                    <span key={each.currency} className="block">
                      {formatMoney(each.amount, each.currency, locale)}
                    </span>
                  ))}
            </dd>
            <dt className="text-text-secondary">{t('sidebar.buyers')}</dt>
            <dd className="text-right font-medium tabular-nums">{format.number(stats.buyers)}</dd>
          </dl>
          <Button variant="outline" size="sm" asChild>
            <Link href={`${PRODUCTS_PATH}/${product.id}/buyers`}>
              <Users aria-hidden="true" />
              {t('sidebar.manageBuyers')}
            </Link>
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col items-start gap-1">
          <Button variant="ghost" size="sm" onClick={() => void duplicate()}>
            <Copy aria-hidden="true" />
            {tActions('duplicate')}
          </Button>
          {product.archived ? (
            <Button variant="ghost" size="sm" onClick={() => void archive('restore')}>
              <ArchiveRestore aria-hidden="true" />
              {tActions('restore')}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => void archive('archive')}>
              <Archive aria-hidden="true" />
              {tActions('archive')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-danger-foreground"
            onClick={() => setDeleting(true)}
          >
            <Trash2 aria-hidden="true" />
            {tActions('delete')}
          </Button>
          {problem ? (
            <p role="alert" className="text-sm text-danger-foreground">
              {problem}
            </p>
          ) : null}
        </CardContent>
      </Card>
      <DeleteDialog
        row={deleting ? row : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => {
          snackbar.show(t('sidebar.deleted', { title: product.title }));
          router.push(PRODUCTS_PATH);
        }}
        onArchive={() => void archive('archive')}
      />
    </aside>
  );
}
