'use client';

import type { CatalogStatusAction } from '@openeduro/app';
import { coursePath } from '@openeduro/courses/rules';
import { Menu, type MenuItem } from '@openeduro/ui';
import {
  Archive,
  ArchiveRestore,
  Copy,
  ExternalLink,
  Link2,
  Pencil,
  Rocket,
  Trash2,
  Undo2,
  Users,
  XCircle,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { buyLink } from '../../../../../../lib/product-list';
import type { ProductListRow } from './product-list';

/** The status changes a row offers, in the menu's order (ADR 0035). */
export function statusActions(row: ProductListRow): CatalogStatusAction[] {
  if (row.archived) return ['restore'];
  if (row.kind === 'course') {
    return row.status === 'draft' ? ['publish', 'archive'] : ['draft', 'archive'];
  }
  if (row.status === 'draft') return ['publish', 'archive'];
  if (row.status === 'active') return ['draft', 'retire', 'archive'];
  return ['publish', 'draft', 'archive'];
}

const STATUS_ICONS: Record<CatalogStatusAction, React.ReactNode> = {
  publish: <Rocket aria-hidden="true" />,
  draft: <Undo2 aria-hidden="true" />,
  retire: <XCircle aria-hidden="true" />,
  archive: <Archive aria-hidden="true" />,
  restore: <ArchiveRestore aria-hidden="true" />,
};

/** Where "Podgląd" opens: a course's page, or a product's checkout (it has no page of its own yet). */
export function previewLink(origin: string, row: ProductListRow): string {
  return row.kind === 'course' ? `${origin}${coursePath(row.slug)}` : buyLink(origin, row);
}

export interface RowHandlers {
  onStatus: (row: ProductListRow, action: CatalogStatusAction) => void;
  onDuplicate: (row: ProductListRow) => void;
  onCopyLink: (row: ProductListRow) => void;
  onDelete: (row: ProductListRow) => void;
}

/** The "⋯" menu of a row or card: everything the creator does with one item without opening it. */
export function RowMenu({
  row,
  origin,
  handlers,
}: {
  row: ProductListRow;
  origin: string;
  handlers: RowHandlers;
}) {
  const t = useTranslations('web.products.list.actions');
  const router = useRouter();
  const items: (MenuItem | 'separator')[] = [
    {
      label: t('edit'),
      icon: <Pencil aria-hidden="true" />,
      onSelect: () => router.push(row.href),
    },
    ...(row.kind === 'product'
      ? [
          {
            label: t('buyers'),
            icon: <Users aria-hidden="true" />,
            onSelect: () => router.push(`${row.href}/buyers`),
          },
        ]
      : []),
    {
      label: t('preview'),
      icon: <ExternalLink aria-hidden="true" />,
      onSelect: () => window.open(previewLink(origin, row), '_blank', 'noopener,noreferrer'),
    },
    {
      label: t('copyLink'),
      icon: <Link2 aria-hidden="true" />,
      onSelect: () => handlers.onCopyLink(row),
    },
    'separator',
    {
      label: t('duplicate'),
      icon: <Copy aria-hidden="true" />,
      onSelect: () => handlers.onDuplicate(row),
    },
    ...statusActions(row).map((action) => ({
      label: t(action),
      icon: STATUS_ICONS[action],
      onSelect: () => handlers.onStatus(row, action),
    })),
    'separator',
    {
      label: t('delete'),
      icon: <Trash2 aria-hidden="true" />,
      tone: 'danger' as const,
      onSelect: () => handlers.onDelete(row),
    },
  ];
  return <Menu label={t('menu', { title: row.title })} items={items} />;
}
