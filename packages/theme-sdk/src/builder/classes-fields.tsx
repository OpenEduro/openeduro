'use client';

import { Button, Dialog, Input, Select } from '@openeduro/ui';
import { useGetPuck } from '@puckeditor/core';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useMemo, useRef, useState } from 'react';
import {
  CLASS_LIMITS,
  blockClassIds,
  newClassId,
  sanitizeClasses,
  type StyleClass,
} from '@openeduro/page-document/styles/classes';
import type { Styles } from '@openeduro/page-document/styles/model';
import { GROUP_PROPERTIES, PROPERTY_NAMES } from '@openeduro/page-document/styles/properties';
import { mapBlocks, walkBlocks } from '@openeduro/page-document/walk';
import { rootPatch } from './styles/live-styles';
import { usePanelState, usePuck } from './styles/panel-state';
import { StylesField } from './styles/style-panel';
import { useBuilderText } from './editor-fields';

/** What a class may style: every property but a table's sizes, which belong to one table. */
const CLASS_PROPERTIES = PROPERTY_NAMES.filter(
  (property) => !GROUP_PROPERTIES.table.includes(property),
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const rootPropsOf = (data: unknown): Record<string, unknown> => {
  const root = isRecord(data) ? data.root : undefined;
  return isRecord(root) && isRecord(root.props) ? root.props : {};
};

/** The page's classes, as the editor shows them. */
function usePageClasses(): StyleClass[] {
  const raw = usePuck((puck) => rootPropsOf(puck.appState.data).classes);
  return useMemo(() => sanitizeClasses(raw), [raw]);
}

/** Replaces the page's classes (its root's props). */
function useSetPageClasses(): (classes: StyleClass[]) => void {
  const getPuck = useGetPuck();
  return (classes) => {
    const { appState, dispatch } = getPuck();
    const root = appState.data.root;
    dispatch({
      type: 'replaceRoot',
      root: {
        ...root,
        // The page's own props are the builder's (`RootProps`); Puck types a root by its default config.
        props: { ...rootPropsOf(appState.data), classes } as typeof root.props,
      },
    });
  };
}

/** How many blocks use each class. */
function usageOf(data: unknown): Map<string, number> {
  const usage = new Map<string, number>();
  walkBlocks(data, ({ props }) => {
    for (const id of blockClassIds(props.classes)) usage.set(id, (usage.get(id) ?? 0) + 1);
  });
  return usage;
}

function useClassUsage(): Map<string, number> {
  const data = usePuck((puck) => puck.appState.data);
  return useMemo(() => usageOf(data), [data]);
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A block's classes (Zaawansowane): the page's classes it uses, added, removed, or created here. */
export function ClassPicker({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (ids: string[]) => void;
}) {
  const t = useBuilderText();
  const { announce } = usePanelState();
  const getPuck = useGetPuck();
  const labelId = useId();
  const nameId = useId();
  const errorId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const classes = usePageClasses();
  const mine = blockClassIds(value, new Set(classes.map(({ id }) => id)));
  const available = classes.filter(({ id }) => !mine.includes(id));
  const [choice, setChoice] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const nameOf = (id: string) => classes.find((item) => item.id === id)?.name ?? id;
  const chosen = available.find(({ id }) => id === choice) ?? available[0];

  const add = (id: string) => {
    if (mine.length >= CLASS_LIMITS.perBlock) {
      setError(t('classes.perBlockLimit', { max: CLASS_LIMITS.perBlock }));
      return false;
    }
    onChange([...mine, id]);
    return true;
  };
  const create = () => {
    // The name as it is kept, cut to the limit, is the one compared.
    const created = Array.from(name.trim()).slice(0, CLASS_LIMITS.name).join('');
    if (!created) return setError(t('classes.nameRequired'));
    if (classes.some((item) => sameName(item.name, created))) {
      return setError(t('classes.nameTaken'));
    }
    if (classes.length >= CLASS_LIMITS.classes) {
      return setError(t('classes.limit', { max: CLASS_LIMITS.classes }));
    }
    if (mine.length >= CLASS_LIMITS.perBlock) {
      return setError(t('classes.perBlockLimit', { max: CLASS_LIMITS.perBlock }));
    }
    const id = newClassId(new Set(classes.map((item) => item.id)));
    // The class and the block that uses it change together, as one step to undo.
    const { appState, dispatch, selectedItem } = getPuck();
    const blockId = selectedItem?.props.id;
    const content = mapBlocks(appState.data, ({ props }) =>
      props.id === blockId ? { ...props, classes: [...mine, id] } : props,
    );
    dispatch({
      type: 'setData',
      data: {
        ...appState.data,
        content: content.content as typeof appState.data.content,
        root: {
          ...appState.data.root,
          props: {
            ...rootPropsOf(appState.data),
            classes: [...classes, { id, name: created, styles: {} }],
          } as typeof appState.data.root.props,
        },
      },
    });
    setName('');
    setError(null);
    announce(t('classes.created', { name: created }));
    return undefined;
  };

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      data-oe-field
      className="flex min-w-0 flex-col gap-3"
    >
      <span id={labelId} className="text-sm font-medium text-text-primary">
        {t('classes.label')}
      </span>
      <p className="text-xs text-text-secondary">{t('classes.hint')}</p>
      {mine.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {mine.map((id) => (
            <li
              key={id}
              className="inline-flex items-center gap-1 rounded-full bg-accent py-0.5 pr-0.5 pl-3 text-xs font-medium text-accent-foreground"
            >
              {nameOf(id)}
              <button
                type="button"
                aria-label={t('classes.remove', { name: nameOf(id) })}
                className="inline-flex size-6 items-center justify-center rounded-full hover:bg-surface focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => {
                  onChange(mine.filter((other) => other !== id));
                  announce(t('classes.removed', { name: nameOf(id) }));
                  // The removed chip had the focus: it goes to the new class's name.
                  requestAnimationFrame(() => nameInput.current?.focus());
                }}
              >
                <X aria-hidden="true" size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-text-secondary">{t('classes.none')}</p>
      )}
      {chosen ? (
        <div className="flex items-center gap-2">
          <Select
            value={chosen.id}
            aria-label={t('classes.choose')}
            className="h-8 min-w-0 flex-1 text-sm"
            onChange={(event) => setChoice(event.target.value)}
          >
            {available.map(({ id, name: label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              if (add(chosen.id)) announce(t('classes.added', { name: chosen.name }));
            }}
          >
            {t('classes.add')}
          </Button>
        </div>
      ) : classes.length > 0 ? (
        <p className="text-xs text-text-secondary">{t('classes.noneLeft')}</p>
      ) : null}
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-xs text-text-primary">
          {t('classes.newName')}
        </label>
        <div className="flex items-start gap-2">
          <Input
            ref={nameInput}
            id={nameId}
            value={name}
            maxLength={CLASS_LIMITS.name}
            invalid={error !== null}
            {...(error ? { 'aria-describedby': errorId } : {})}
            className="h-8 min-w-0 flex-1 text-sm"
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              create();
            }}
          />
          <Button type="button" variant="secondary" size="sm" onClick={create}>
            {t('classes.create')}
          </Button>
        </div>
        <div aria-live="polite">
          {error ? (
            <p id={errorId} className="text-xs text-danger-foreground">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The styles of one of the page's classes, edited from a block that uses it (Styl → "Styl dla"). */
export function ClassStylesField({ classId }: { classId: string }) {
  const t = useTranslations('web.builder');
  const classes = usePageClasses();
  const setClasses = useSetPageClasses();
  // A number: the field draws again only when it changes.
  const count = usePuck((puck) => usageOf(puck.appState.data).get(classId) ?? 0);
  const edited = classes.find(({ id }) => id === classId);
  if (!edited) return null;
  const withStyles = (styles: Styles) =>
    classes.map((item) => (item.id === classId ? { ...item, styles } : item));
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-text-secondary">
        {t('classes.targetNote', { name: edited.name, count })}
      </p>
      <StylesField
        properties={CLASS_PROPERTIES}
        base={{}}
        value={edited.styles}
        onChange={(styles) => setClasses(withStyles(styles))}
        preview={(styles) => rootPatch({ classes: withStyles(styles) })}
      />
    </div>
  );
}

/** One class in the page's list: its name, renamed in place, how many blocks use it, and deleting it. */
function ClassRow({
  item,
  count,
  classes,
  onRename,
  onDelete,
}: {
  item: StyleClass;
  count: number;
  classes: StyleClass[];
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const t = useTranslations('web.builder');
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const trimmed = (draft ?? item.name).trim();
  const error =
    draft === null
      ? null
      : !trimmed
        ? t('classes.nameRequired')
        : classes.some((other) => other.id !== item.id && sameName(other.name, trimmed))
          ? t('classes.nameTaken')
          : null;
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Input
          value={draft ?? item.name}
          maxLength={CLASS_LIMITS.name}
          aria-label={t('classes.rename', { name: item.name })}
          invalid={error !== null}
          {...(error ? { 'aria-describedby': errorId } : {})}
          className="h-8 min-w-0 flex-1 text-sm"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            // A refused name stays, with its error, until it is fixed or Escape brings back the old one.
            if (error) return;
            if (draft !== null && trimmed !== item.name) onRename(trimmed);
            setDraft(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') setDraft(null);
          }}
        />
        <span className="shrink-0 text-xs text-text-secondary">
          {t('classes.usage', { count })}
        </span>
        <button
          type="button"
          aria-label={t('classes.delete', { name: item.name })}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-surface-muted hover:text-danger-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={onDelete}
        >
          <X aria-hidden="true" size={14} />
        </button>
      </div>
      <div aria-live="polite">
        {error ? (
          <p id={errorId} className="text-xs text-danger-foreground">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}

/** The page's classes (its settings): renamed in place, or deleted from the page and every block. */
export function ClassesManager({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (classes: StyleClass[]) => void;
}) {
  const t = useBuilderText();
  const { announce } = usePanelState();
  const getPuck = useGetPuck();
  const titleId = useId();
  const classes = sanitizeClasses(value);
  const usage = useClassUsage();
  const [deleting, setDeleting] = useState<StyleClass | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const remove = (gone: StyleClass) => {
    const { appState, dispatch } = getPuck();
    // The class leaves the page and every block that used it, in one step to undo.
    const content = mapBlocks(appState.data, ({ props }) =>
      Array.isArray(props.classes)
        ? { ...props, classes: blockClassIds(props.classes).filter((id) => id !== gone.id) }
        : props,
    );
    dispatch({
      type: 'setData',
      data: {
        ...appState.data,
        content: content.content as typeof appState.data.content,
        root: {
          ...appState.data.root,
          props: {
            ...rootPropsOf(appState.data),
            classes: classes.filter(({ id }) => id !== gone.id),
          } as typeof appState.data.root.props,
        },
      },
    });
    announce(t('classes.deleted', { name: gone.name }));
  };

  return (
    <section aria-labelledby={titleId} data-oe-field className="flex min-w-0 flex-col gap-3">
      <h3
        id={titleId}
        ref={heading}
        tabIndex={-1}
        className="text-sm font-medium text-text-primary focus-visible:outline-2 focus-visible:outline-ring"
      >
        {t('classes.pageTitle')}
      </h3>
      {classes.length === 0 ? (
        <p className="text-xs text-text-secondary">{t('classes.pageNone')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {classes.map((item) => (
            <ClassRow
              key={item.id}
              item={item}
              count={usage.get(item.id) ?? 0}
              classes={classes}
              onRename={(name) => {
                onChange(
                  classes.map((other) => (other.id === item.id ? { ...other, name } : other)),
                );
                announce(t('classes.renamed', { name }));
              }}
              onDelete={() => setDeleting(item)}
            />
          ))}
        </ul>
      )}
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={deleting ? t('classes.confirmTitle', { name: deleting.name }) : ''}
        description={t('classes.confirmBody', {
          count: deleting ? (usage.get(deleting.id) ?? 0) : 0,
        })}
        closeLabel={t('classes.cancel')}
        // The deleted class's button is gone: the focus goes to the list's heading.
        onCloseAutoFocus={(event) => {
          if (!heading.current) return;
          event.preventDefault();
          heading.current.focus();
        }}
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDeleting(null)}>
              {t('classes.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (deleting) remove(deleting);
                setDeleting(null);
              }}
            >
              {t('classes.confirm')}
            </Button>
          </div>
        }
      />
    </section>
  );
}
