'use client';

import type { FunnelChoices } from '@openeduro/app';
import {
  ENTRY_ITEMS_MAX,
  sameItem,
  type FunnelDefinition,
  type FunnelEntry,
  type FunnelItem,
} from '@openeduro/funnels/rules';
import { Alert, Checkbox, FormField, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { funnelItemValue } from '../../../../../../lib/funnel-forms';
import { CheckboxField, ItemField, useErrorOf, type FormProps } from './panel-fields';

const ENTRY_KINDS = ['items', 'completed', 'consent', 'moved'] as const;

/** What a kind of entry starts with. */
function emptyEntry(kind: FunnelEntry['kind']): FunnelEntry {
  if (kind === 'items') return { kind, items: [], includeAdded: false };
  return kind === 'completed' ? { kind, courseId: null } : { kind };
}

/** Several courses and products, each with its box; what is gone since stays until the panel closes. */
function ItemsField({
  value,
  choices,
  error,
  onChange,
}: {
  value: readonly FunnelItem[];
  choices: FunnelChoices;
  error?: string;
  onChange: (items: FunnelItem[]) => void;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  // Kept while unticked, or the box would go with the focus on it.
  const [gone] = useState(() =>
    value.filter((item) => !choices.items.some((each) => sameItem(each, item))),
  );
  const groups = [
    { key: 'gone', label: t('gone'), items: gone.map((item) => ({ ...item, title: t('gone') })) },
    ...(['course', 'product'] as const).map((kind) => ({
      key: kind,
      label: t(`groups.${kind}`),
      items: choices.items.filter((item) => item.kind === kind),
    })),
  ].filter(({ items }) => items.length > 0);
  const full = value.length >= ENTRY_ITEMS_MAX;
  return (
    <fieldset
      className="flex flex-col gap-1.5"
      aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
    >
      <legend className="mb-1.5 text-sm font-medium text-text-primary">
        <RequiredLabel>{t('fields.entry')}</RequiredLabel>
      </legend>
      <div
        data-invalid={error ? true : undefined}
        className="flex max-h-72 flex-col gap-3 overflow-y-auto rounded-md border border-border p-3 data-invalid:border-danger"
      >
        {groups.length === 0 ? <p className="text-sm">{t('fields.entryNone')}</p> : null}
        {groups.map((group) => (
          <div key={group.key} className="flex flex-col gap-2">
            <span className="text-xs font-medium text-text-secondary">{group.label}</span>
            {group.items.map((item) => {
              const box = `${id}-${funnelItemValue(item)}`;
              const checked = value.some((each) => sameItem(each, item));
              return (
                <div key={item.id} className="flex items-start gap-3">
                  <Checkbox
                    id={box}
                    checked={checked}
                    disabled={full && !checked}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onCheckedChange={(ticked) =>
                      onChange(
                        ticked === true
                          ? [...value, { kind: item.kind, id: item.id }]
                          : value.filter((each) => !sameItem(each, item)),
                      )
                    }
                  />
                  <label htmlFor={box} className="min-w-0 text-sm break-words">
                    {item.title}
                  </label>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p id={`${id}-hint`} className="text-sm text-text-secondary">
        {t('fields.entryHint', { max: ENTRY_ITEMS_MAX })}
      </p>
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger-foreground">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Who enters the funnel (ADR 0054), and what takes them out of it. */
export function EntryForm({
  value,
  problems,
  choices,
  onChange,
}: FormProps<Pick<FunnelDefinition, 'entry' | 'goal'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const { entry, goal } = value;
  const noSteps = errorOf('no-steps').error;
  // Without a course or product there is no box to go to: the kind of entry is what can be changed.
  const itemsError = errorOf('entry-missing', 'entry-gone');
  const nothingToTick = entry.kind === 'items' && choices.items.length + entry.items.length === 0;
  const change = (next: FunnelEntry) => onChange({ goal, entry: next });
  return (
    <>
      {noSteps ? <Alert tone="error">{noSteps}</Alert> : null}
      <FormField
        id={id}
        label={t('fields.entryKind')}
        {...(entry.kind === 'consent' || entry.kind === 'moved'
          ? { hint: t(`fields.entryHints.${entry.kind}`) }
          : {})}
        {...(nothingToTick ? itemsError : {})}
      >
        {(field) => (
          <Select
            {...field}
            value={entry.kind}
            onChange={(event) =>
              change(
                emptyEntry(ENTRY_KINDS.find((kind) => kind === event.target.value) ?? entry.kind),
              )
            }
          >
            {ENTRY_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`entry.kinds.${kind}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {entry.kind === 'items' ? (
        <>
          <ItemsField
            value={entry.items}
            choices={choices}
            onChange={(items) => change({ ...entry, items })}
            {...(nothingToTick ? {} : itemsError)}
          />
          <CheckboxField
            label={t('fields.includeAdded')}
            hint={t('fields.includeAddedHint')}
            checked={entry.includeAdded}
            onChange={(includeAdded) => change({ ...entry, includeAdded })}
          />
        </>
      ) : null}
      {entry.kind === 'completed' ? (
        <ItemField
          label={t('fields.course')}
          hint={t('fields.entryHints.completed')}
          empty={t('choose')}
          required
          value={entry.courseId ? { kind: 'course', id: entry.courseId } : null}
          choices={{ ...choices, items: choices.items.filter(({ kind }) => kind === 'course') }}
          onChange={(course) => change({ ...entry, courseId: course?.id ?? null })}
          {...errorOf('entry-missing', 'entry-gone')}
        />
      ) : null}
      <ItemField
        label={t('fields.goal')}
        hint={t('fields.goalHint')}
        empty={t('noGoal')}
        value={goal}
        choices={choices}
        onChange={(item) => onChange({ entry, goal: item })}
        {...errorOf('goal-is-entry', 'goal-gone')}
      />
    </>
  );
}
