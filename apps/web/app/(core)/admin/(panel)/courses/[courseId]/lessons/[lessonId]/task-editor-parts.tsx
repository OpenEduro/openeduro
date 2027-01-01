'use client';

import { LESSON_TITLE_MAX_LENGTH } from '@openeduro/courses/rules';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  ConfirmDialog,
  FormField,
  Input,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode, type RefObject } from 'react';
import type {
  CourseFieldError,
  FieldErrors,
  LessonValues,
} from '../../../../../../../../lib/course-forms';
import { RequiredLabel } from '../../../../../../(auth)/form-kit';
import { useCourseErrorText } from '../../../form-errors';
import { ReleaseDetail, ReleaseSelect } from './release-fields';

// Pieces shared by the editors of a quiz (ADR 0055) and an assignment (ADR 0056), which save a lesson's place in the
// program together with what it asks.

/** What those editors change of the lesson itself. */
export type LessonFields = Pick<LessonValues, 'title' | 'release' | 'days' | 'date'>;

export const lessonFields = ({ title, release, days, date }: LessonValues): LessonFields => ({
  title,
  release,
  days,
  date,
});

/** "Niezapisane zmiany" or "✓ Zapisano" in the top bar. */
export function EditorState({ dirty, saved }: { dirty: boolean; saved: boolean }) {
  const t = useTranslations('web.taskEditor');
  return (
    <span
      role="status"
      className={cn(
        'hidden text-sm sm:inline',
        dirty ? 'text-text-secondary' : 'text-success-foreground',
      )}
    >
      {dirty ? t('unsaved') : saved ? t('saved') : null}
    </span>
  );
}

/** X with unsaved changes: leave without them, or stay where the focus was. */
export function LeaveDialog({
  open,
  onOpenChange,
  text,
  onLeave,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  text: string;
  onLeave: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.taskEditor');
  const tCourses = useTranslations('web.courses');
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('leaveTitle')}
      description={text}
      confirmLabel={t('leave')}
      cancelLabel={t('stay')}
      closeLabel={tCourses('close')}
      tone="danger"
      onConfirm={() => {
        onLeave();
        return Promise.resolve();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus.current?.focus();
      }}
    />
  );
}

/** The lesson's title, under the name its kind gives it. */
export function LessonNameField({
  label,
  value,
  error,
  onChange,
}: {
  label: string;
  value: string;
  error: CourseFieldError | undefined;
  onChange: (title: string) => void;
}) {
  const tCourses = useTranslations('web.courses');
  const errorText = useCourseErrorText();
  return (
    <FormField
      id={`${useId()}-name`}
      label={<RequiredLabel>{label}</RequiredLabel>}
      aside={tCourses('counter', { count: value.length, max: LESSON_TITLE_MAX_LENGTH })}
      error={errorText(error)}
    >
      {(field) => (
        <Input
          {...field}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}

/** The lesson's place in the program: when it opens, and what `children` adds (deleting it). */
export function PlaceCard({
  title,
  place,
  errors,
  onChange,
  name,
  className,
  children,
}: {
  title: string;
  place: LessonFields;
  errors: FieldErrors;
  onChange: (next: Partial<LessonFields>) => void;
  /** The title's field, unless it stands elsewhere. */
  name?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const ids = useId();
  return (
    <Card aria-labelledby={`${ids}-title`} className={className}>
      <CardHeader>
        <CardTitle id={`${ids}-title`}>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {name}
        <ReleaseSelect value={place.release} onChange={onChange} />
        <ReleaseDetail values={place} errors={errors} onChange={onChange} />
        <div>{children}</div>
      </CardContent>
    </Card>
  );
}
