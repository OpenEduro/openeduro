'use client';

import {
  PRODUCT_KINDS,
  PRODUCT_TITLE_MAX_LENGTH,
  type ProductKind,
} from '@openeduro/products/rules';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  Link,
  RadioCards,
  SaveBar,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  newProductErrors,
  newProductTitle,
  type NewProductValues,
  type ProductFieldErrors,
  type ProductNotice,
} from '../../../../../../lib/product-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { useProductErrorText, withoutField } from '../editor-errors';
import { createProductAction } from './actions';

/** The form of the new product screen; on success the product opens in its editor. */
export function NewProductForm({ kind }: { kind: ProductKind }) {
  const t = useTranslations('web.products.editor');
  const errorText = useProductErrorText();
  const router = useRouter();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState<NewProductValues>({ kind, title: '', slug: '' });
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<ProductFieldErrors>({});
  const [notice, setNotice] = useState<ProductNotice>();
  const [limit, setLimit] = useState<{ used: number; limit: number }>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();

  const errors: ProductFieldErrors = {
    ...(submitted ? newProductErrors(values) : {}),
    ...serverErrors,
  };
  const titleError = errorText(errors.title);
  const slugError = errorText(errors.slug);

  /** A new name; the address that follows it changes too, and loses an error about the old address. */
  function changeTitle(title: string) {
    const next = newProductTitle(values, title);
    setValues(next);
    setServerErrors((current) => {
      const rest = withoutField(current, 'title');
      return next.slug === values.slug ? rest : withoutField(rest, 'slug');
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(newProductErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await createProductAction(values).catch(() => null);
    if (result?.ok) {
      // Stays pending: the editor opens next.
      snackbar.show(t('new.created'));
      router.push(`/admin/products/${result.value}`);
      return;
    }
    pendingRef.current = false;
    setPending(false);
    const failure = result?.failure ?? { kind: 'notice', notice: 'unexpected' };
    if (failure.kind === 'notice') {
      setNotice(failure.notice);
      return;
    }
    if (failure.kind === 'limit') {
      setLimit({ used: failure.used, limit: failure.limit });
      setServerErrors({ title: { key: 'limitReached' } });
    } else {
      setServerErrors(failure.fields);
    }
    focusFirstInvalid();
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {limit ? (
        <Alert tone="error">
          <strong>{t('new.limit', limit)}</strong> {t('new.limitDescription')}
        </Alert>
      ) : null}
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>{t('new.section')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <fieldset>
            <legend id={`${ids}-kind`} className="mb-2 text-sm font-medium text-text-primary">
              <RequiredLabel>{t('new.kind')}</RequiredLabel>
            </legend>
            <RadioCards
              aria-labelledby={`${ids}-kind`}
              value={values.kind}
              onValueChange={(next) => {
                const chosen = PRODUCT_KINDS.find((item) => item === next);
                if (chosen) setValues((current) => ({ ...current, kind: chosen }));
              }}
              options={PRODUCT_KINDS.map((item) => ({
                value: item,
                title: t(`kinds.${item}.title`),
                description: t(`kinds.${item}.description`),
              }))}
              className="sm:grid-cols-2"
            />
          </fieldset>
          <FormField
            id="title"
            label={<RequiredLabel>{t('fields.title')}</RequiredLabel>}
            aside={t('counter', { count: values.title.length, max: PRODUCT_TITLE_MAX_LENGTH })}
            error={titleError}
          >
            {(field) => (
              <Input
                {...field}
                required
                value={values.title}
                onChange={(event) => changeTitle(event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id="slug"
            label={<RequiredLabel>{t('fields.slug')}</RequiredLabel>}
            hint={slugError ? undefined : t('fields.slugHint')}
            error={slugError}
          >
            {(field) => (
              <Input
                {...field}
                required
                autoComplete="off"
                spellCheck={false}
                value={values.slug}
                onChange={(event) => {
                  const slug = event.target.value;
                  setValues((current) => ({ ...current, slug }));
                  setServerErrors((current) => withoutField(current, 'slug'));
                }}
              />
            )}
          </FormField>
        </CardContent>
      </Card>
      <SaveBar
        saveLabel={t('new.submit')}
        extra={
          <Button asChild variant="ghost">
            <Link href="/admin/products">{t('cancel')}</Link>
          </Button>
        }
      />
    </form>
  );
}
