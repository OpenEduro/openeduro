'use client';

import { Alert, Button, FormField, Input, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { ownCertificatePath, wholeNameError } from '../../../../../../lib/certificate-forms';
import { claimCertificateAction } from './actions';

/** The certificate is ready but for the student's whole name (D3): they type it once. */
export function ClaimForm({ courseId, email }: { courseId: string; email: string }) {
  const t = useTranslations('web.learn.certificates.claim');
  const tErrors = useTranslations('web.certificates.errors');
  const router = useRouter();
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const error = wholeNameError(name, email);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setFailed(false);
    if (error) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const id = await claimCertificateAction(courseId, name).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (id) router.replace(ownCertificatePath(id));
    else setFailed(true);
  }

  return (
    <form
      ref={ref}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-text-secondary">{t('text')}</p>
      </div>
      {failed ? <Alert tone="error">{t('failed')}</Alert> : null}
      <FormField
        id="certificate-name"
        label={t('name')}
        hint={t('hint')}
        {...(submitted && error
          ? { error: tErrors(error.key, 'values' in error ? error.values : {}) }
          : {})}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </FormField>
      <Button type="submit" className="self-start" aria-disabled={pending || undefined}>
        {t('submit')}
      </Button>
    </form>
  );
}
