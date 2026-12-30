'use client';

import { Alert, Button, Dialog, RadioCards, useSnackbar } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { savePageThemeAction } from './actions';

export interface ThemeChoice {
  id: string;
  /** A proper name, the same in every language. */
  name: string;
  /** Its main colours with the platform's brand colour. */
  swatches: readonly string[];
}

/** "Motyw" (ADR 0040): the look of all the platform's pages. `SettingsBrand` takes it over later. */
export function ThemeDialog({
  theme,
  themes,
  trigger,
}: {
  theme: string;
  themes: readonly ThemeChoice[];
  trigger: ReactNode;
}) {
  const t = useTranslations('web.pages');
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title={t('theme.title')}
      closeLabel={t('close')}
    >
      <ThemeForm theme={theme} themes={themes} onClose={() => setOpen(false)} />
    </Dialog>
  );
}

function ThemeForm({
  theme,
  themes,
  onClose,
}: {
  theme: string;
  themes: readonly ThemeChoice[];
  onClose: () => void;
}) {
  const t = useTranslations('web.pages');
  const snackbar = useSnackbar();
  const router = useRouter();
  const [chosen, setChosen] = useState(theme);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFailed(false);
    const result = await savePageThemeAction(chosen).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (!result?.ok) {
      setFailed(true);
      return;
    }
    snackbar.show(t('theme.saved'));
    onClose();
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void save(event)}>
      {failed ? <Alert tone="danger">{t('notices.unexpected')}</Alert> : null}
      <p className="text-sm text-text-secondary">{t('theme.hint')}</p>
      <RadioCards
        aria-label={t('theme.title')}
        value={chosen}
        onValueChange={setChosen}
        options={themes.map(({ id, name, swatches }) => ({
          value: id,
          title: name,
          description: (
            <span className="flex flex-col gap-2">
              {/* A self-hosted installation's own theme has only its name. */}
              {t.has(`theme.themes.${id as 'default'}`) ? (
                <span>{t(`theme.themes.${id as 'default'}`)}</span>
              ) : null}
              <span aria-hidden="true" className="flex gap-1">
                {swatches.map((color, index) => (
                  <span
                    key={index}
                    className="size-5 rounded-full border border-control-border"
                    // The theme's own colours, not the panel's tokens.
                    style={{ backgroundColor: color }}
                  />
                ))}
              </span>
            </span>
          ),
        }))}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('theme.save')}
        </Button>
      </div>
    </form>
  );
}
