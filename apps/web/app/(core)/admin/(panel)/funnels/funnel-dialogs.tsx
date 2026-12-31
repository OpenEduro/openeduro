'use client';

import { FUNNEL_TEMPLATES, type FunnelTemplate } from '@openeduro/funnels/edit';
import { FUNNEL_NAME_MAX_LENGTH } from '@openeduro/funnels/rules';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  RadioCards,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  funnelEditorPath,
  funnelNameError,
  type FunnelFailure,
} from '../../../../../lib/funnel-forms';
import { RequiredLabel } from '../../../(auth)/form-kit';
import {
  createFunnelAction,
  deleteFunnelAction,
  renameFunnelAction,
  type FunnelActionResult,
} from './actions';

export interface NamedFunnel {
  id: string;
  name: string;
}

/** The text of a refusal that belongs to no field. */
export function useFailureText(): (failure: FunnelFailure | undefined) => string {
  const t = useTranslations('web.funnels.notices');
  return (failure) =>
    failure?.kind === 'limit'
      ? t('limit')
      : t(failure?.kind === 'notice' ? failure.notice : 'unexpected');
}

/**
 * "Nowy lejek" with its name and template, or "Zmień nazwę" of a funnel. A new funnel opens in the editor. Errors stay
 * in the dialog.
 */
export function FunnelFormDialog({
  funnel,
  trigger,
  open,
  onOpenChange,
}: {
  /** The funnel to rename; without it the dialog creates one. */
  funnel?: NamedFunnel;
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations('web.funnels');
  const [ownOpen, setOwnOpen] = useState(false);
  const change = onOpenChange ?? setOwnOpen;
  return (
    <Dialog
      trigger={trigger}
      open={open ?? ownOpen}
      onOpenChange={change}
      title={funnel ? t('rename.title') : t('create.title')}
      closeLabel={t('close')}
    >
      <FunnelForm funnel={funnel} onDone={() => change(false)} />
    </Dialog>
  );
}

function FunnelForm({ funnel, onDone }: { funnel?: NamedFunnel; onDone: () => void }) {
  const t = useTranslations('web.funnels');
  const failureText = useFailureText();
  const snackbar = useSnackbar();
  const router = useRouter();
  const ids = useId();
  const [name, setName] = useState(funnel?.name ?? '');
  const [template, setTemplate] = useState<FunnelTemplate>('material-to-course');
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const error = submitted ? funnelNameError(name) : undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    if (funnelNameError(name)) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFailure(undefined);
    const result: FunnelActionResult<unknown> | null = await (
      funnel ? renameFunnelAction(funnel.id, name) : createFunnelAction({ name, template })
    ).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (!result?.ok) {
      setFailure(failureText(result?.failure));
      return;
    }
    snackbar.show(t(funnel ? 'rename.saved' : 'create.created'));
    onDone();
    if (!funnel && typeof result.value === 'string') router.push(funnelEditorPath(result.value));
    else router.refresh();
  }

  return (
    <form
      ref={ref}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <FormField
        id={`${ids}-name`}
        label={<RequiredLabel>{t('fields.name')}</RequiredLabel>}
        aside={t('counter', { count: name.length, max: FUNNEL_NAME_MAX_LENGTH })}
        error={error && t(`errors.${error}`, { max: FUNNEL_NAME_MAX_LENGTH })}
      >
        {(field) => (
          <Input
            {...field}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </FormField>
      {funnel ? null : (
        <div className="flex flex-col gap-2">
          <span id={`${ids}-template`} className="text-sm font-medium text-text-primary">
            {t('fields.template')}
          </span>
          <RadioCards
            aria-labelledby={`${ids}-template`}
            value={template}
            onValueChange={(value) => setTemplate(value as FunnelTemplate)}
            options={FUNNEL_TEMPLATES.map((value) => ({
              value,
              title: t(`templates.${value}.title`),
              description: t(`templates.${value}.description`),
            }))}
          />
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t(funnel ? 'rename.save' : 'create.submit')}
        </Button>
      </div>
    </form>
  );
}

/** "Usuń lejek": says how many people are inside, as they go no further. */
export function DeleteFunnelDialog({
  funnel,
  open,
  onOpenChange,
  onDeleted,
  onCloseAutoFocus,
}: {
  funnel: NamedFunnel & { people: number };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations('web.funnels');
  const failureText = useFailureText();
  const snackbar = useSnackbar();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function remove() {
    if (pending) return;
    setPending(true);
    setFailure(undefined);
    const result = await deleteFunnelAction(funnel.id).catch(() => null);
    setPending(false);
    if (!result?.ok) {
      setFailure(failureText(result?.failure));
      return;
    }
    onDeleted();
    snackbar.show(t('delete.deleted', { name: funnel.name }));
    onOpenChange(false);
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('delete.title', { name: funnel.name })}
      description={
        funnel.people > 0
          ? t('delete.peopleDescription', { count: funnel.people })
          : t('delete.description')
      }
      closeLabel={t('close')}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="destructive" disabled={pending} onClick={() => void remove()}>
            {t('delete.confirm')}
          </Button>
        </>
      }
    >
      {failure ? <Alert tone="error">{failure}</Alert> : null}
    </Dialog>
  );
}
