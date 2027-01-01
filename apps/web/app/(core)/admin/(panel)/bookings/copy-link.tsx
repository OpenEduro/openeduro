'use client';

import { Button, useSnackbar, type ButtonProps } from '@openeduro/ui';
import { Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

/** Copies an address of the public booking page; when the browser refuses, the message shows it instead. */
export function CopyLink({
  link,
  label,
  name,
  ...props
}: Pick<ButtonProps, 'variant' | 'size'> & { link: string; label: string; name?: string }) {
  const t = useTranslations('web.bookings');
  const snackbar = useSnackbar();
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      snackbar.show(t('link.copied'));
    } catch {
      snackbar.show(t('link.failed', { link }));
    }
  }
  return (
    <Button variant="outline" {...props} onClick={() => void copy()} aria-label={name}>
      <Link2 aria-hidden="true" />
      {label}
    </Button>
  );
}
