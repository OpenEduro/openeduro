'use client';

import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  FormField,
  Link,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { KeyRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  targetValue,
  type AccessOption,
  type PersonErrorKey,
  type PersonNotice,
} from '../../../../../../lib/people';
import { useLastPresent } from '../../../../../../lib/use-last-present';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { endAccessAction, grantAccessAction } from '../actions';
import { LabelledCheckbox } from '../labelled-checkbox';
import { TargetSelect } from '../target-select';

/** An access as the page shows it; `until` is a day already written for the reader. */
export interface AccessRow extends AccessOption {
  progress: number | null;
  lasts: boolean;
  revocable: boolean;
  until: string | null;
}

const HREFS = { course: '/admin/courses', product: '/admin/products' } as const;

/** "Dostępy": courses with their progress and products; "Odbierz" for what no order pays for. */
export function AccessList({
  userId,
  headingId,
  rows,
}: {
  userId: string;
  /** Takes the focus when "Odbierz" goes with its access. */
  headingId: string;
  rows: readonly AccessRow[];
}) {
  const t = useTranslations('web.people');
  const router = useRouter();
  const snackbar = useSnackbar();
  const [ending, setEnding] = useState<AccessRow | null>(null);
  const [notice, setNotice] = useState<PersonNotice>();
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const endedRef = useRef(false);
  // The dialog keeps its text while it closes.
  const shown = useLastPresent(ending);

  async function end() {
    if (!ending) return;
    setNotice(undefined);
    const result = await endAccessAction(userId, targetValue(ending)).catch(() => null);
    if (!result?.ok) {
      const failure = result?.failure;
      setNotice(failure && 'notice' in failure ? failure.notice : 'unexpected');
      throw new Error('refused');
    }
    snackbar.show(t('revoke.done'));
    router.refresh();
    endedRef.current = true;
  }

  if (rows.length === 0) {
    return <p className="text-sm text-text-secondary">{t('detail.noAccesses')}</p>;
  }
  return (
    <>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li
            key={targetValue(row)}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm first:pt-0 last:pb-0"
          >
            <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
              <Link
                href={`${HREFS[row.kind]}/${row.id}`}
                className="font-medium break-words text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t(`kinds.${row.kind}`, { title: row.title })}
              </Link>
              {row.lasts && !row.revocable ? (
                <span className="text-text-secondary">{t('detail.paid')}</span>
              ) : null}
            </div>
            {row.progress === null ? null : row.progress === 100 ? (
              <Badge variant="success">{t('detail.completed')}</Badge>
            ) : (
              <span className="tabular-nums">{t('detail.progress', { value: row.progress })}</span>
            )}
            <span className="text-text-secondary tabular-nums">
              {row.until === null
                ? t('detail.lifetime')
                : t(row.lasts ? 'detail.until' : 'detail.ended', { date: row.until })}
            </span>
            {row.revocable ? (
              <Button
                variant="outline"
                size="sm"
                aria-label={t('revoke.actionLabel', { title: row.title })}
                onClick={(event) => {
                  openerRef.current = event.currentTarget;
                  endedRef.current = false;
                  setNotice(undefined);
                  setEnding(row);
                }}
              >
                {t('revoke.action')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => {
          if (!open) setEnding(null);
        }}
        title={t('revoke.title', { title: shown?.title ?? '' })}
        description={t(shown?.kind === 'product' ? 'revoke.product' : 'revoke.course')}
        confirmLabel={t('revoke.action')}
        cancelLabel={t('dialog.cancel')}
        closeLabel={t('dialog.close')}
        tone="danger"
        onConfirm={end}
        onCloseAutoFocus={(event) => {
          // Back to the row's "Odbierz", or to the heading once the access has none.
          event.preventDefault();
          const target = endedRef.current ? document.getElementById(headingId) : openerRef.current;
          target?.focus();
        }}
      >
        {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      </ConfirmDialog>
    </>
  );
}

/** "Przyznaj dostęp" and its dialog. */
export function GrantAccess({
  userId,
  options,
}: {
  userId: string;
  options: readonly AccessOption[];
}) {
  const t = useTranslations('web.people');
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={openerRef} onClick={() => setOpen(true)}>
        <KeyRound aria-hidden="true" />
        {t('grant.open')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('grant.title')}
        description={t('grant.description')}
        closeLabel={t('dialog.close')}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          openerRef.current?.focus();
        }}
      >
        <GrantForm userId={userId} options={options} onClose={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

function GrantForm({
  userId,
  options,
  onClose,
}: {
  userId: string;
  options: readonly AccessOption[];
  onClose: () => void;
}) {
  const t = useTranslations('web.people');
  const router = useRouter();
  const snackbar = useSnackbar();
  const id = useId();
  const [target, setTarget] = useState('');
  const [notify, setNotify] = useState(true);
  const [error, setError] = useState<PersonErrorKey>();
  const [notice, setNotice] = useState<PersonNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setNotice(undefined);
    if (!target) {
      setError('chooseItem');
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await grantAccessAction(userId, { target, notify }).catch(() => null);
    if (result?.ok) router.refresh();
    if (!mountedRef.current) return;
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t('grant.done'));
      onClose();
      return;
    }
    const failure = result?.failure ?? { notice: 'unexpected' as const };
    if ('field' in failure) {
      setError(failure.error);
      focusFirstInvalid();
      return;
    }
    setNotice(failure.notice);
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <FormField
        id={id}
        label={<RequiredLabel>{t('grant.item')}</RequiredLabel>}
        {...(error ? { error: t(`errors.${error}`) } : {})}
      >
        {(field) => (
          <TargetSelect
            field={field}
            options={options}
            empty={t('grant.choose')}
            required
            value={target}
            onChange={(value) => {
              setTarget(value);
              setError(undefined);
            }}
          />
        )}
      </FormField>
      <LabelledCheckbox label={t('dialog.notify')} checked={notify} onChange={setNotify} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit">{t('grant.submit')}</Button>
      </div>
    </form>
  );
}
