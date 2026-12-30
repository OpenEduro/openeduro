'use client';

import type { LegalDocument, LegalLink } from '@openeduro/consents/rules';
import { Checkbox } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useId, type ReactNode } from 'react';
import { agreementOf } from '../../../../lib/legal-forms';
import { RequiredLabel } from '../../(auth)/form-kit';

interface CheckoutLegalValue {
  links: readonly LegalLink[];
  platformName: string;
}
const LegalContext = createContext<CheckoutLegalValue>({ links: [], platformName: '' });

/** The creator's documents (ADR 0042), read by the checkout page on the server for the forms below the cart. */
export function CheckoutLegal({
  children,
  ...value
}: CheckoutLegalValue & { children: ReactNode }) {
  return <LegalContext value={value}>{children}</LegalContext>;
}

export const useCheckoutLegal = () => useContext(LegalContext);

/** One box of the checkout with its sentence, and the error or hint under it. */
export function ConsentBox({
  checked,
  onChange,
  required = false,
  error,
  hint,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  required?: boolean;
  error?: string | undefined;
  hint?: string;
  children: ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={checked}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? `${id}-note` : undefined}
          onCheckedChange={(state) => onChange(state === true)}
        />
        <label htmlFor={id} className="text-sm">
          {required ? <RequiredLabel>{children}</RequiredLabel> : children}
        </label>
      </div>
      {note ? (
        <p
          id={`${id}-note`}
          className={error ? 'text-sm text-danger-foreground' : 'text-sm text-text-secondary'}
        >
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** "Akceptuję regulamin i politykę prywatności", naming the documents the creator set; nothing without any (D1, D2). */
export function TermsBox({
  checked,
  onChange,
  error,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  error: string | undefined;
}) {
  const t = useTranslations('web.legal');
  const { links } = useCheckoutLegal();
  const agreement = agreementOf(links);
  if (!agreement) return null;
  // In a new tab: the buyer keeps what they typed.
  const link = (document: LegalDocument) =>
    function DocumentLink(chunks: ReactNode) {
      return (
        <a
          href={links.find((each) => each.document === document)?.url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {chunks}
          <span className="sr-only"> {t('newTab')}</span>
        </a>
      );
    };
  return (
    <ConsentBox required checked={checked} onChange={onChange} error={error}>
      {t.rich(`agree.${agreement}`, { terms: link('terms'), privacy: link('privacy') })}
    </ConsentBox>
  );
}

/** "Chcę dostawać nowości i oferty": never ticked beforehand, never required. */
export function MarketingBox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations('web.legal');
  const { platformName } = useCheckoutLegal();
  return (
    <ConsentBox checked={checked} onChange={onChange}>
      {t('marketing', { platform: platformName })}
    </ConsentBox>
  );
}
