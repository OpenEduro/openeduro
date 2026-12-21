'use client';

import { CATALOG_VIEW_NAME_MAX_LENGTH } from '@openeduro/products/rules';
import { Button, Dialog, FormField, Input, Menu, type MenuItem } from '@openeduro/ui';
import { Bookmark, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { PRODUCTS_PATH } from '../../../../../../lib/product-list';
import { settle } from '../../../../../../lib/product-list-actions';
import { deleteViewAction, saveViewAction } from './actions';
import { useFailureText, type ListFeedback } from './list-feedback';

export interface SavedView {
  id: string;
  name: string;
  query: string;
}

/**
 * "Widoki" (ADR 0035): the person's saved filters, search and sorting; choosing one opens the list as it was saved.
 * Views are personal and kept on the server.
 */
export function SavedViews({
  views,
  current,
  feedback,
}: {
  views: readonly SavedView[];
  /** The list's address parameters now, without the page (`viewQuery`). */
  current: string;
  feedback: ListFeedback;
}) {
  const t = useTranslations('web.products.list.views');
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [managing, setManaging] = useState(false);
  const items: (MenuItem | 'separator')[] = [
    ...views.map((view) => ({
      id: view.id,
      label: view.name,
      onSelect: () => router.push(view.query ? `${PRODUCTS_PATH}?${view.query}` : PRODUCTS_PATH),
    })),
    ...(views.length > 0 ? ['separator' as const] : []),
    { label: t('save'), onSelect: () => setSaving(true) },
    ...(views.length > 0 ? [{ label: t('manage'), onSelect: () => setManaging(true) }] : []),
  ];
  return (
    <>
      <Menu
        label={t('button')}
        align="start"
        trigger={
          <Button variant="outline">
            <Bookmark aria-hidden="true" />
            {t('button')}
          </Button>
        }
        items={items}
      />
      <SaveViewDialog open={saving} onOpenChange={setSaving} query={current} feedback={feedback} />
      <Dialog
        open={managing}
        onOpenChange={setManaging}
        title={t('manageTitle')}
        closeLabel={t('close')}
      >
        {views.length === 0 ? (
          <p className="text-sm text-text-secondary">{t('none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {views.map((view) => (
              <li key={view.id} className="flex items-center justify-between gap-3 py-2">
                <span className="truncate">{view.name}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('delete', { name: view.name })}
                  onClick={async () => {
                    const result = await settle(deleteViewAction(view.id));
                    if (result.ok) feedback.succeed(t('deleted'));
                    else feedback.fail(result.failure);
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
}

function SaveViewDialog({
  open,
  onOpenChange,
  query,
  feedback,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  feedback: ListFeedback;
}) {
  const t = useTranslations('web.products.list.views');
  const failureText = useFailureText();
  const id = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  // A double click or a second Enter while saving saves once.
  const pendingRef = useRef(false);

  function change(next: boolean) {
    if (!next) {
      setName('');
      setError(undefined);
    }
    onOpenChange(next);
  }

  async function save() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('nameRequired'));
      return;
    }
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    const result = await settle(saveViewAction({ name: trimmed, query }));
    pendingRef.current = false;
    setPending(false);
    if (!result.ok) {
      setError(failureText(result.failure));
      return;
    }
    change(false);
    feedback.succeed(t('saved', { name: trimmed }));
  }

  return (
    <Dialog
      open={open}
      onOpenChange={change}
      title={t('saveTitle')}
      closeLabel={t('close')}
      footer={
        <>
          <Button variant="outline" onClick={() => change(false)}>
            {t('cancel')}
          </Button>
          <Button aria-disabled={pending || undefined} onClick={() => void save()}>
            {t('submit')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <FormField
          id={id}
          label={t('name')}
          hint={error ? undefined : t('nameHint')}
          {...(error ? { error } : {})}
        >
          {(field) => (
            <Input
              {...field}
              value={name}
              maxLength={CATALOG_VIEW_NAME_MAX_LENGTH}
              onChange={(event) => {
                setName(event.target.value);
                setError(undefined);
              }}
            />
          )}
        </FormField>
      </form>
    </Dialog>
  );
}
