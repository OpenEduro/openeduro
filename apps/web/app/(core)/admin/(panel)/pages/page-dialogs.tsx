'use client';

import { PAGE_NAME_MAX_LENGTH, PAGE_TEMPLATES } from '@openeduro/pages/rules';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  RadioCards,
  Select,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
  newPageErrors,
  newPageName,
  templateSells,
  type NewPageValues,
  type PageFieldError,
  type PageFieldErrors,
  type PageNotice,
} from '../../../../../lib/page-forms';
import { RequiredLabel } from '../../../(auth)/form-kit';
import {
  createPageAction,
  deletePageAction,
  savePageSettingsAction,
  type PageActionResult,
} from './actions';

const NEW_PAGE: NewPageValues = { name: '', path: '', template: 'sales', item: '' };

/** A course or product a page can sell. */
export interface ItemOption {
  value: string;
  label: string;
  /** A product priced at 0: what the sign-up template offers (ADR 0044). */
  free: boolean;
}

type EditedPage = { id: string; name: string; path: string; item: string };

function withoutFields(errors: PageFieldErrors, fields: readonly string[]): PageFieldErrors {
  return Object.fromEntries(Object.entries(errors).filter(([name]) => !fields.includes(name)));
}

function usePageErrorText(): (error: PageFieldError | undefined) => string | undefined {
  const t = useTranslations('web.pages.errors');
  return (error) => (error ? t(error.key, error.values) : undefined);
}

/**
 * "Nowa strona" (mockup PagesList) or a page's "Ustawienia": its name and address, what it sells (ADR 0043), and
 * for a new page its template.
 * A new page opens in the builder; settings close with a snackbar. Errors stay in the dialog.
 */
export function PageFormDialog({
  page,
  items,
  trigger,
}: {
  /** The page whose settings change; without it the dialog creates one. */
  page?: EditedPage;
  items: readonly ItemOption[];
  trigger: ReactNode;
}) {
  const t = useTranslations('web.pages');
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title={page ? t('settings.title', { name: page.name }) : t('create.title')}
      closeLabel={t('close')}
    >
      <PageForm
        page={page}
        items={items}
        onCancel={() => setOpen(false)}
        onSaved={() => setOpen(false)}
      />
    </Dialog>
  );
}

function PageForm({
  page,
  items,
  onCancel,
  onSaved,
}: {
  page?: EditedPage;
  items: readonly ItemOption[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('web.pages');
  const errorText = usePageErrorText();
  const snackbar = useSnackbar();
  const router = useRouter();
  const ids = useId();
  const [values, setValues] = useState<NewPageValues>(
    page ? { name: page.name, path: page.path, item: page.item, template: 'blank' } : NEW_PAGE,
  );
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<PageFieldErrors>({});
  const [notice, setNotice] = useState<PageNotice | 'limit'>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: PageFieldErrors = { ...(submitted ? newPageErrors(values) : {}), ...serverErrors };

  const signUp = !page && values.template === 'signup';
  const offered = signUp ? items.filter((item) => item.free) : items;

  /** Another template; a choice that its list does not have is dropped. */
  function changeTemplate(template: string) {
    change('template', template);
    if (template === 'signup' && !items.some((item) => item.free && item.value === values.item)) {
      change('item', '');
    }
  }

  function change(field: keyof NewPageValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => withoutFields(current, [field]));
  }

  /**
   * A new name. For a new page the address follows it (and loses an error about the old address); an existing page
   * keeps its address, so its links keep working.
   */
  function changeName(name: string) {
    if (page) return change('name', name);
    const next = newPageName(values, name);
    setValues(next);
    setServerErrors((current) =>
      withoutFields(current, next.path === values.path ? ['name'] : ['name', 'path']),
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    if (Object.keys(newPageErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result: PageActionResult<unknown> | null = await (
      page ? savePageSettingsAction(page.id, values) : createPageAction(values)
    ).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t(page ? 'settings.saved' : 'create.created'));
      onSaved();
      if (!page && typeof result.value === 'string')
        router.push(`/admin/pages/${result.value}/edit`);
      else router.refresh();
      return;
    }
    const failure = result?.failure;
    if (failure?.kind === 'fields') {
      setServerErrors(failure.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(
      failure?.kind === 'limit'
        ? 'limit'
        : failure?.kind === 'notice'
          ? failure.notice
          : 'unexpected',
    );
  }

  const nameError = errorText(errors.name);
  const pathError = errorText(errors.path);
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      <FormField
        id={`${ids}-name`}
        label={<RequiredLabel>{t('fields.name')}</RequiredLabel>}
        aside={t('counter', { count: values.name.length, max: PAGE_NAME_MAX_LENGTH })}
        error={nameError}
      >
        {(field) => (
          <Input
            {...field}
            required
            value={values.name}
            onChange={(event) => changeName(event.target.value)}
          />
        )}
      </FormField>
      <FormField
        id={`${ids}-path`}
        label={<RequiredLabel>{t('fields.path')}</RequiredLabel>}
        hint={t('fields.pathHint')}
        error={pathError}
      >
        {(field) => (
          <Input
            {...field}
            required
            spellCheck={false}
            autoCapitalize="off"
            className="font-mono"
            value={values.path}
            onChange={(event) => change('path', event.target.value)}
          />
        )}
      </FormField>
      {page ? null : (
        <div className="flex flex-col gap-2">
          <span id={`${ids}-template`} className="text-sm font-medium text-text-primary">
            {t('fields.template')}
          </span>
          <RadioCards
            aria-labelledby={`${ids}-template`}
            value={values.template}
            onValueChange={changeTemplate}
            options={PAGE_TEMPLATES.map((template) => ({
              value: template,
              title: t(`templates.${template}.title`),
              description: t(`templates.${template}.description`),
            }))}
          />
        </div>
      )}
      {page || templateSells(values.template) ? (
        <FormField
          id={`${ids}-item`}
          label={t('fields.item')}
          hint={t(
            !signUp
              ? 'fields.itemHint'
              : offered.length > 0
                ? 'fields.freeItemHint'
                : 'fields.freeItemNone',
          )}
          error={errorText(errors.item)}
        >
          {(field) => (
            <Select
              {...field}
              value={values.item}
              onChange={(event) => change('item', event.target.value)}
            >
              <option value="">{t('fields.itemNone')}</option>
              {/* Archived or deleted since: kept until the creator chooses. */}
              {page?.item && !items.some((item) => item.value === page.item) ? (
                <option value={page.item}>{t('fields.itemGone')}</option>
              ) : null}
              {offered.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t(page ? 'settings.save' : 'create.submit')}
        </Button>
      </div>
    </form>
  );
}

/** "Usuń stronę", with a confirmation that says when the page is published; the list keeps the focus. */
export function DeletePageDialog({
  page,
  trigger,
  fallbackFocus,
}: {
  page: { id: string; name: string; path: string; status: string };
  trigger: ReactNode;
  /** The row and its trigger go with the page: the focus goes here instead. */
  fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.pages');
  const snackbar = useSnackbar();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const deleted = useRef(false);

  async function remove() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const result = await deletePageAction(page.id).catch(() => null);
    setPending(false);
    if (!result?.ok) {
      setFailed(true);
      return;
    }
    deleted.current = true;
    snackbar.show(t('delete.deleted', { name: page.name }));
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title={t('delete.title', { name: page.name })}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        if (!deleted.current) return;
        event.preventDefault();
        fallbackFocus.current?.focus();
      }}
    >
      <div className="flex flex-col gap-4">
        {failed ? <Alert tone="error">{t('notices.unexpected')}</Alert> : null}
        <p className="text-sm text-text-secondary">
          {page.status === 'draft'
            ? t('delete.description')
            : t('delete.publishedDescription', { path: page.path })}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            {t('cancel')}
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={remove}>
            {t('delete.confirm')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
