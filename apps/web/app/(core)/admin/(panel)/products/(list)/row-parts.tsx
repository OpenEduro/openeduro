'use client';

import { Badge, Thumbnail, type BadgeProps } from '@openeduro/ui';
import { BookOpen, CalendarClock, FileText, Package } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../../../../../../lib/price-forms';
import { productTypeLabel } from '../../../../../../lib/product-list';
import { CourseStatusBadge } from '../../courses/course-badge';
import type { ProductListRow } from './product-list';

/** The mockup's badges: "Aktywny" ok, "Szkic" warn, "Wycofany" neutral. */
const PRODUCT_BADGES: Record<'draft' | 'active' | 'retired', NonNullable<BadgeProps['variant']>> = {
  draft: 'warning',
  active: 'success',
  retired: 'neutral',
};

const KIND_ICONS = {
  course: <BookOpen />,
  file: <FileText />,
  bundle: <Package />,
  meetings: <CalendarClock />,
} as const;

/** The row's cover, or its kind's icon (ADR 0035). */
export function RowThumbnail({ row, mediaBase }: { row: ProductListRow; mediaBase: string }) {
  return (
    <Thumbnail
      src={row.coverFileId ? `${mediaBase}/${row.coverFileId}` : null}
      alt=""
      fallback={KIND_ICONS[productTypeLabel(row)]}
    />
  );
}

/** The row's status, lead magnet and archive badges. */
export function RowBadges({ row }: { row: ProductListRow }) {
  const t = useTranslations('web.products.list');
  return (
    <span className="flex flex-wrap gap-1">
      {row.kind === 'course' ? (
        <CourseStatusBadge status={row.status} visibility={row.visibility} />
      ) : (
        <Badge variant={PRODUCT_BADGES[row.status]}>{t(`status.${row.status}`)}</Badge>
      )}
      {row.kind === 'product' && row.leadMagnet ? (
        <Badge variant="info">{t('leadMagnet')}</Badge>
      ) : null}
      {row.archived ? <Badge variant="neutral">{t('archivedBadge')}</Badge> : null}
    </span>
  );
}

/** The row's price, "—" (read "Bez ceny") without one. */
export function RowPrice({ row }: { row: ProductListRow }) {
  const t = useTranslations('web.products.list');
  const locale = useLocale();
  if (row.price) return <>{formatMoney(row.price.amount, row.price.currency, locale)}</>;
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{t('noPrice')}</span>
    </>
  );
}

/** "Kurs · 12 lekcji", "Plik", "Pakiet". */
export function RowType({ row }: { row: ProductListRow }) {
  const t = useTranslations('web.products.list');
  return (
    <>
      {t(`typeLabels.${productTypeLabel(row)}`)}
      {row.kind === 'course' ? ` · ${t('lessons', { count: row.lessonCount })}` : null}
    </>
  );
}
