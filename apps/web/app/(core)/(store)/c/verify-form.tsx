'use client';

import { Alert, Button, FormField, Input, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { numberError } from '../../../../lib/certificate-forms';
import { verifyNumberAction, type VerifyResult } from './actions';
import { Verification } from './verification';

/** The form of mockup `CertificateVerify`, with its answer under it. */
export function VerifyForm() {
  const t = useTranslations('web.verify');
  const tErrors = useTranslations('web.certificates.errors');
  const [number, setNumber] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const error = submitted ? numberError(number) : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setResult(null);
    if (numberError(number)) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const answer = await verifyNumberAction(number).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    setResult(answer ?? { ok: false, problem: 'unexpected' });
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        ref={ref}
        noValidate
        onSubmit={submit}
        aria-busy={pending || undefined}
        className="flex flex-col gap-4"
      >
        <FormField
          id="certificate-number"
          label={t('number')}
          hint={t('numberHint')}
          {...(error ? { error: tErrors(error.key, 'values' in error ? error.values : {}) } : {})}
        >
          {(field) => (
            <Input
              {...field}
              required
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={100}
              placeholder={t('numberPlaceholder')}
              value={number}
              onChange={(event) => {
                setNumber(event.target.value);
                // The answer was about another number.
                setResult(null);
              }}
            />
          )}
        </FormField>
        <Button type="submit" className="self-start" aria-disabled={pending || undefined}>
          {t('check')}
        </Button>
      </form>
      <div role="status">{result?.ok ? <Verification found={result.found} /> : null}</div>
      {result && !result.ok ? <Alert tone="error">{t(`problems.${result.problem}`)}</Alert> : null}
    </div>
  );
}
