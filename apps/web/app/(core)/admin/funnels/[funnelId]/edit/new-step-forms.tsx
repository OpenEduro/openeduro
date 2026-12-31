'use client';

import {
  ALERT_TEXT_MAX_LENGTH,
  DATE_DAYS_MAX,
  NOTICE_BUTTON_MAX_LENGTH,
  NOTICE_TEXT_MAX_LENGTH,
  NOTICE_TITLE_MAX_LENGTH,
  type StepOf,
} from '@openeduro/funnels/rules';
import { FormField, Input, Select, Textarea } from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import {
  WEEKDAYS,
  dayFromNow,
  noticeLinkOf,
  noticeLinkValue,
  weekdayName,
} from '../../../../../../lib/funnel-forms';
import { ItemOptions, useErrorOf, type FormProps } from './panel-fields';

// The steps of ADR 0054: a date, an email to the team, a message to the person, and another funnel.

export function DateForm({ value, problems, onChange }: FormProps<StepOf<'date'>>) {
  const t = useTranslations('web.funnels.editor');
  const locale = useLocale();
  const id = useId();
  const errorOf = useErrorOf(problems);
  // The browser's day is close enough for the calendar's range; the module checks the date itself.
  const [range] = useState(() => ({ min: dayFromNow(0), max: dayFromNow(DATE_DAYS_MAX) }));
  return (
    <>
      <FormField id={`${id}-mode`} label={t('fields.dateMode')}>
        {(field) => (
          <Select
            {...field}
            value={value.mode}
            onChange={(event) =>
              onChange({ ...value, mode: event.target.value === 'date' ? 'date' : 'weekday' })
            }
          >
            <option value="weekday">{t('date.modes.weekday')}</option>
            <option value="date">{t('date.modes.date')}</option>
          </Select>
        )}
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        {value.mode === 'date' ? (
          <FormField
            id={`${id}-date`}
            label={<RequiredLabel>{t('fields.date')}</RequiredLabel>}
            {...errorOf('date-missing', 'date-too-far')}
          >
            {(field) => (
              <Input
                {...field}
                type="date"
                required
                {...range}
                value={value.date ?? ''}
                onChange={(event) =>
                  onChange({ ...value, date: event.target.value || null }, 'date')
                }
              />
            )}
          </FormField>
        ) : (
          <FormField id={`${id}-weekday`} label={t('fields.weekday')}>
            {(field) => (
              <Select
                {...field}
                value={value.weekday}
                onChange={(event) => onChange({ ...value, weekday: Number(event.target.value) })}
              >
                {WEEKDAYS.map((day) => (
                  <option key={day} value={day}>
                    {weekdayName(day, locale)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        )}
        <FormField id={`${id}-time`} label={t('fields.time')}>
          {(field) => (
            <Input
              {...field}
              type="time"
              required
              value={value.time}
              // An hour cleared or half typed keeps the last one.
              onChange={(event) => {
                if (event.target.value) onChange({ ...value, time: event.target.value }, 'time');
              }}
            />
          )}
        </FormField>
      </div>
      <p className="text-sm text-text-secondary">{t(`date.hints.${value.mode}`)}</p>
    </>
  );
}

export function AlertForm({ value, problems, onChange }: FormProps<StepOf<'alert'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  return (
    <FormField
      id={id}
      label={<RequiredLabel>{t('fields.alertText')}</RequiredLabel>}
      hint={t('fields.alertHint')}
      {...errorOf('alert-missing')}
    >
      {(field) => (
        <Textarea
          {...field}
          required
          rows={4}
          maxLength={ALERT_TEXT_MAX_LENGTH}
          value={value.text}
          onChange={(event) => onChange({ ...value, text: event.target.value }, 'text')}
        />
      )}
    </FormField>
  );
}

export function NoticeForm({ value, problems, choices, onChange }: FormProps<StepOf<'notice'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const missing = (text: string) => (text.trim() ? {} : errorOf('notice-missing'));
  const { link } = value;
  const page = link?.kind === 'page' && choices.pages.find((each) => each.id === link.id);
  const item = choices.items.find((each) => each.kind === link?.kind && each.id === link.id);
  return (
    <>
      <FormField
        id={`${id}-title`}
        label={<RequiredLabel>{t('fields.noticeTitle')}</RequiredLabel>}
        {...missing(value.title)}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="off"
            maxLength={NOTICE_TITLE_MAX_LENGTH}
            value={value.title}
            onChange={(event) => onChange({ ...value, title: event.target.value }, 'title')}
          />
        )}
      </FormField>
      <FormField
        id={`${id}-text`}
        label={<RequiredLabel>{t('fields.noticeText')}</RequiredLabel>}
        hint={t('fields.nameHint')}
        {...missing(value.text)}
      >
        {(field) => (
          <Textarea
            {...field}
            required
            rows={5}
            maxLength={NOTICE_TEXT_MAX_LENGTH}
            value={value.text}
            onChange={(event) => onChange({ ...value, text: event.target.value }, 'text')}
          />
        )}
      </FormField>
      <FormField
        id={`${id}-link`}
        label={t('fields.noticeLink')}
        {...errorOf('page-unavailable', 'item-gone')}
      >
        {(field) => (
          <Select
            {...field}
            value={noticeLinkValue(link)}
            onChange={(event) => {
              const next = noticeLinkOf(event.target.value);
              onChange({ ...value, link: next, button: value.button || t('notice.button') });
            }}
          >
            <option value="">{t('notice.noButton')}</option>
            {link && !page && !item ? (
              <option value={noticeLinkValue(link)}>{t('gone')}</option>
            ) : null}
            {choices.pages.length > 0 ? (
              <optgroup label={t('groups.page')}>
                {choices.pages.map((each) => (
                  <option key={each.id} value={noticeLinkValue({ kind: 'page', id: each.id })}>
                    {each.published ? each.name : t('fields.pageDraft', { name: each.name })}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <ItemOptions items={choices.items} />
          </Select>
        )}
      </FormField>
      {link ? (
        <FormField
          id={`${id}-button`}
          label={<RequiredLabel>{t('fields.noticeButton')}</RequiredLabel>}
          {...errorOf('button-missing')}
        >
          {(field) => (
            <Input
              {...field}
              required
              autoComplete="off"
              maxLength={NOTICE_BUTTON_MAX_LENGTH}
              value={value.button}
              onChange={(event) => onChange({ ...value, button: event.target.value }, 'button')}
            />
          )}
        </FormField>
      ) : null}
      <FormField
        id={`${id}-channel`}
        label={t('fields.channel')}
        hint={t(value.email ? 'notice.emailHint' : 'notice.panelHint')}
      >
        {(field) => (
          <Select
            {...field}
            value={value.email ? 'email' : 'panel'}
            onChange={(event) => onChange({ ...value, email: event.target.value === 'email' })}
          >
            <option value="email">{t('notice.channels.email')}</option>
            <option value="panel">{t('notice.channels.panel')}</option>
          </Select>
        )}
      </FormField>
    </>
  );
}

/** Where the person goes on; the funnel being edited is not among them. */
export function MoveForm({ value, problems, choices, onChange }: FormProps<StepOf<'move'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const { funnelId } = value;
  return (
    <FormField
      id={id}
      label={<RequiredLabel>{t('fields.funnel')}</RequiredLabel>}
      hint={t('fields.funnelHint')}
      {...errorOf('funnel-missing', 'funnel-gone', 'funnel-draft')}
    >
      {(field) => (
        <Select
          {...field}
          required
          value={funnelId ?? ''}
          onChange={(event) => onChange({ ...value, funnelId: event.target.value || null })}
        >
          <option value="">{t('choose')}</option>
          {funnelId && !choices.funnels.some((each) => each.id === funnelId) ? (
            <option value={funnelId}>{t('gone')}</option>
          ) : null}
          {choices.funnels.map((each) => (
            <option key={each.id} value={each.id}>
              {each.status === 'draft' || each.status === 'paused'
                ? t(`fields.funnelNot.${each.status}`, { name: each.name })
                : each.name}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}
