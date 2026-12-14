'use client';

import type { DeleteRefusal } from '@openeduro/app';
import { Alert, Button, ConfirmDialog } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { settle, type ListFailure } from '../../../../../../lib/product-list-actions';
import { useLastPresent } from '../../../../../../lib/use-last-present';
import { deleteItemAction } from './actions';
import { useFailureText } from './list-feedback';
import type { ProductListRow } from './product-list';

/** Why the item cannot go, with what to do instead. */
function Refusal({ refusal, onArchive }: { refusal: DeleteRefusal; onArchive: () => void }) {
  const t = useTranslations('web.products.list.delete');
  const archive = useTranslations('web.products.list.actions')('archive');
  if (refusal.reason === 'in-use') {
    return (
      <Alert tone="error">
        <p>{t('inUse')}</p>
        <ul className="mt-1 list-disc pl-5">
          {refusal.bundles.length > 0 ? (
            <li>{t('inBundles', { list: refusal.bundles.join(', ') })}</li>
          ) : null}
          {refusal.coupons.length > 0 ? (
            <li>{t('inCoupons', { list: refusal.coupons.join(', ') })}</li>
          ) : null}
          {refusal.offers > 0 ? <li>{t('inOffers', { count: refusal.offers })}</li> : null}
        </ul>
      </Alert>
    );
  }
  return (
    <Alert tone="error">
      <p>{t(refusal.reason === 'has-buyers' ? 'hasBuyers' : 'isPrerequisite')}</p>
      <Button variant="outline" size="sm" className="mt-2" onClick={onArchive}>
        {archive}
      </Button>
    </Alert>
  );
}

/**
 * "Usuń…" (ADR 0035): the creator types the item's name; the server deletes it only if nothing names it, otherwise
 * the dialog says why and offers the archive.
 */
export function DeleteDialog({
  row,
  onClose,
  onDeleted,
  onArchive,
}: {
  row: ProductListRow | null;
  onClose: () => void;
  onDeleted: (row: ProductListRow) => void;
  onArchive: (row: ProductListRow) => void;
}) {
  const t = useTranslations('web.products.list.delete');
  const failureText = useFailureText();
  const [refusal, setRefusal] = useState<DeleteRefusal | null>(null);
  const [failure, setFailure] = useState<ListFailure | null>(null);
  // The texts keep the row's name while the dialog closes.
  const named = useLastPresent(row);

  function close() {
    setRefusal(null);
    setFailure(null);
    onClose();
  }

  async function confirm() {
    if (!row) return;
    setFailure(null);
    const result = await settle(deleteItemAction({ kind: row.kind, id: row.id }));
    if (!result.ok) {
      setFailure(result.failure);
      throw new Error('refused');
    }
    if (result.value) {
      setRefusal(result.value);
      throw new Error('refused');
    }
    setRefusal(null);
    onDeleted(row);
  }

  return (
    <ConfirmDialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={t('title', { title: named?.title ?? '' })}
      description={t('description')}
      confirmLabel={t('confirm')}
      cancelLabel={t('cancel')}
      closeLabel={t('close')}
      tone="danger"
      {...(named
        ? { typeToConfirm: { text: named.title, label: t('typeLabel', { title: named.title }) } }
        : {})}
      onConfirm={confirm}
    >
      {refusal && row ? (
        <Refusal
          refusal={refusal}
          onArchive={() => {
            close();
            onArchive(row);
          }}
        />
      ) : null}
      {failure ? <Alert tone="error">{failureText(failure)}</Alert> : null}
    </ConfirmDialog>
  );
}
