'use client';

import { Select, type FieldProps } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { targetValue, type AccessOption } from '../../../../../lib/people';

/** The courses and products to give access to; the first option is `empty` ("Bez dostępu", "Wybierz…"). */
export function TargetSelect({
  field,
  options,
  empty,
  required,
  value,
  onChange,
}: {
  field: FieldProps;
  options: readonly AccessOption[];
  empty: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('web.people.kinds');
  return (
    <Select
      {...field}
      {...(required ? { required } : {})}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{empty}</option>
      {options.map((option) => (
        <option key={targetValue(option)} value={targetValue(option)}>
          {t(option.kind, { title: option.title })}
        </option>
      ))}
    </Select>
  );
}
