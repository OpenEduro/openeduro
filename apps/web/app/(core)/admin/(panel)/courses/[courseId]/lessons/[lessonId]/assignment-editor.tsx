'use client';

import type { AssignmentDetail } from '@openeduro/assignments';
import {
  FORMATS,
  FORMS,
  INSTRUCTIONS_MAX_LENGTH,
  INSTRUCTIONS_MIN_LENGTH,
} from '@openeduro/assignments/rules';
import type { LessonDetail } from '@openeduro/courses';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  FormField,
  FullScreenEditor,
  Input,
  RadioCards,
  Textarea,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  assignmentDraft,
  assignmentErrors,
  assignmentPayload,
  toggled,
  type AssignmentDraft,
  type AssignmentErrors,
  type AssignmentField,
} from '../../../../../../../../lib/assignment-forms';
import {
  lessonErrors,
  lessonValues,
  type FieldErrors,
} from '../../../../../../../../lib/course-forms';
import { typeList } from '../../../../../../../../lib/media-forms';
import { RequiredLabel } from '../../../../../../(auth)/form-kit';
import { useAssignmentErrorText } from '../../../../../../work-parts';
import { useLeaveWarning } from '../../../../../media-ui';
import { saveAssignmentAction, type SaveAssignmentResult } from './assignment-actions';
import { DeleteLesson } from './lesson-editor';
import {
  EditorState,
  LeaveDialog,
  LessonNameField,
  PlaceCard,
  lessonFields,
  type LessonFields,
} from './task-editor-parts';

type Change = (next: Partial<AssignmentDraft>) => void;

/**
 * Mockup `AssignmentEditor` (ADR 0056): what the student is asked for, what they may hand in, how it is graded and by
 * when, and the assignment's place in the program. Everything is saved at once from the top bar. X returns to the
 * program and asks first about unsaved changes.
 */
export function AssignmentEditor({
  lesson,
  assignment,
}: {
  lesson: LessonDetail;
  assignment: AssignmentDetail | null;
}) {
  const t = useTranslations('web.assignmentEditor');
  const tTask = useTranslations('web.taskEditor');
  const tLesson = useTranslations('web.courses.lesson');
  const router = useRouter();
  const formId = `${useId()}-form`;
  const programPath = `/admin/courses/${lesson.courseId}`;
  const [draft, setDraft] = useState<AssignmentDraft>(() => assignmentDraft(assignment));
  const [place, setPlace] = useState<LessonFields>(() => lessonFields(lessonValues(lesson)));
  const [revision, setRevision] = useState(assignment?.revision ?? 0);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<(SaveAssignmentResult & { ok: false })['notice']>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const leaveFocusRef = useRef<HTMLElement | null>(null);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();

  // What is on the server; the same text means nothing to save.
  const current = JSON.stringify({ draft, place });
  const [savedState, setSavedState] = useState(current);
  const [savedOnce, setSavedOnce] = useState(false);
  const dirty = current !== savedState;
  useLeaveWarning(dirty);

  const allErrors = assignmentErrors(draft);
  const allPlaceErrors: FieldErrors = lessonErrors({ ...lessonValues(lesson), ...place });
  const errors = submitted ? allErrors : {};
  const placeErrors = submitted ? allPlaceErrors : {};
  const change: Change = (next) => setDraft((value) => ({ ...value, ...next }));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(allErrors).length > 0 || Object.keys(allPlaceErrors).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveAssignmentAction(lesson.id, place, {
      revision,
      ...assignmentPayload(draft),
    }).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setRevision(result.revision);
      setSavedState(current);
      setSavedOnce(true);
      return;
    }
    setNotice(result?.notice ?? 'unexpected');
  }

  function close() {
    if (dirty) {
      leaveFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setLeaving(true);
    } else router.push(programPath);
  }

  return (
    <FullScreenEditor
      title={
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{lesson.title}</span>
          <span className="truncate text-xs font-normal text-text-secondary">
            {t('context', { course: lesson.courseTitle, module: lesson.moduleTitle })}
          </span>
        </span>
      }
      closeLabel={tLesson('close')}
      onClose={close}
      actions={
        <>
          <EditorState dirty={dirty} saved={savedOnce} />
          <Button type="submit" form={formId} aria-busy={pending || undefined}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        ref={formRef}
        noValidate
        onSubmit={save}
        className="grid w-full grid-cols-[minmax(0,1fr)] items-start gap-6 p-4 sm:p-8 lg:grid-cols-[minmax(0,1fr)_24rem]"
      >
        {notice ? (
          <Alert tone="error" className="lg:col-span-2">
            {t(`notices.${notice}`)}
          </Alert>
        ) : null}
        <div className="flex min-w-0 flex-col gap-6">
          <Section title={t('instructionsTitle')}>
            <LessonNameField
              label={t('name')}
              value={place.title}
              error={placeErrors.title}
              onChange={(title) => setPlace((value) => ({ ...value, title }))}
            />
            <InstructionsField draft={draft} errors={errors} onChange={change} />
          </Section>
          <FormsSection draft={draft} errors={errors} onChange={change} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <GradingSection draft={draft} errors={errors} onChange={change} />
          <PlaceCard
            title={t('lesson')}
            place={place}
            errors={placeErrors}
            onChange={(next) => setPlace((value) => ({ ...value, ...next }))}
          >
            <DeleteLesson lesson={lesson} programPath={programPath} />
          </PlaceCard>
        </div>
      </form>
      <LeaveDialog
        open={leaving}
        onOpenChange={setLeaving}
        text={tTask('leaveAssignment')}
        onLeave={() => router.push(programPath)}
        returnFocus={leaveFocusRef}
      />
    </FullScreenEditor>
  );
}

interface SectionProps {
  draft: AssignmentDraft;
  errors: AssignmentErrors;
  onChange: Change;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const ids = useId();
  return (
    <Card aria-labelledby={`${ids}-title`}>
      <CardHeader>
        <CardTitle id={`${ids}-title`}>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

function InstructionsField({ draft, errors, onChange }: SectionProps) {
  const t = useTranslations('web.assignmentEditor');
  const tCourses = useTranslations('web.courses');
  const errorText = useAssignmentErrorText();
  return (
    <FormField
      id={`${useId()}-instructions`}
      label={<RequiredLabel>{t('instructions')}</RequiredLabel>}
      aside={tCourses('counter', {
        count: draft.instructions.length,
        max: INSTRUCTIONS_MAX_LENGTH,
      })}
      hint={t('instructionsHint', { min: INSTRUCTIONS_MIN_LENGTH })}
      error={errorText(errors.instructions)}
    >
      {(field) => (
        <Textarea
          {...field}
          required
          rows={8}
          value={draft.instructions}
          onChange={(event) => onChange({ instructions: event.target.value })}
        />
      )}
    </FormField>
  );
}

/** Several choices under one label; the first box carries the error, so a failed save leads to it. */
function Choices<T extends string>({
  label,
  options,
  chosen,
  error,
  hint,
  className,
  onChange,
}: {
  label: string;
  options: readonly { value: T; title: string }[];
  chosen: readonly T[];
  error: string | undefined;
  hint?: string;
  className: string;
  onChange: (next: T[]) => void;
}) {
  const ids = useId();
  const describedBy =
    [hint ? `${ids}-hint` : '', error ? `${ids}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={describedBy}>
      <legend className="mb-2 text-sm font-medium">
        <RequiredLabel>{label}</RequiredLabel>
      </legend>
      <div className={className}>
        {options.map(({ value, title }, index) => (
          <label key={value} className="flex items-start gap-3 text-sm">
            <Checkbox
              checked={chosen.includes(value)}
              aria-invalid={(error !== undefined && index === 0) || undefined}
              aria-describedby={index === 0 && error ? `${ids}-error` : undefined}
              onCheckedChange={(state) => onChange(toggled(chosen, value, state === true))}
            />
            {title}
          </label>
        ))}
      </div>
      {hint ? (
        <p id={`${ids}-hint`} className="text-sm text-text-secondary">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${ids}-error`} className="text-sm text-danger-foreground">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** "Forma oddania": what may be handed in, and the types and the size of a file. */
function FormsSection({ draft, errors, onChange }: SectionProps) {
  const t = useTranslations('web.assignmentEditor');
  const errorText = useAssignmentErrorText();
  const { forms } = draft;
  return (
    <Section title={t('formsTitle')}>
      <Choices
        label={t('forms')}
        options={FORMS.map((form) => ({ value: form, title: t(`formNames.${form}`) }))}
        chosen={forms}
        error={errorText(errors.forms)}
        className="flex flex-col gap-3"
        onChange={(next) => onChange({ forms: next })}
      />
      {forms.includes('file') ? (
        <Choices
          label={t('formats')}
          options={FORMATS.map((format) => ({ value: format, title: typeList([format]) }))}
          chosen={draft.formats}
          error={errorText(errors.formats)}
          className="grid grid-cols-3 gap-3 sm:grid-cols-5 xl:grid-cols-7"
          onChange={(next) => onChange({ formats: next })}
        />
      ) : null}
      {forms.includes('file') || forms.includes('recording') ? (
        <NumberField
          name="megabytes"
          unit="MB"
          hint={t('megabytesHint')}
          draft={draft}
          errors={errors}
          onChange={onChange}
        />
      ) : null}
    </Section>
  );
}

type NumberName = Extract<
  AssignmentField,
  'megabytes' | 'points' | 'pass' | 'dueDays' | 'attempts'
>;

function NumberField({
  name,
  unit,
  hint,
  draft,
  errors,
  onChange,
}: SectionProps & { name: NumberName; unit?: string; hint?: string }) {
  const t = useTranslations('web.assignmentEditor');
  const errorText = useAssignmentErrorText();
  const error = errorText(errors[name]);
  return (
    <FormField
      id={`${useId()}-${name}`}
      label={<RequiredLabel>{t(name)}</RequiredLabel>}
      hint={error ? undefined : hint}
      error={error}
    >
      {(field) => (
        <span className="flex items-center gap-2">
          <Input
            {...field}
            required
            inputMode="numeric"
            className="w-24"
            value={draft[name]}
            onChange={(event) => onChange({ [name]: event.target.value })}
          />
          {unit ? (
            <span aria-hidden="true" className="text-sm text-text-secondary">
              {unit}
            </span>
          ) : null}
        </span>
      )}
    </FormField>
  );
}

/** "Ocena i termin". */
function GradingSection(props: SectionProps) {
  const { draft, onChange } = props;
  const t = useTranslations('web.assignmentEditor');
  const ids = useId();
  return (
    <Section title={t('gradingTitle')}>
      <NumberField name="points" hint={t('pointsHint')} {...props} />
      <NumberField name="pass" unit={t('pointsUnit')} hint={t('passHint')} {...props} />
      <NumberField name="attempts" hint={t('attemptsHint')} {...props} />
      <div className="flex flex-col gap-2">
        <span id={`${ids}-due`} className="text-sm font-medium">
          <RequiredLabel>{t('due')}</RequiredLabel>
        </span>
        <RadioCards
          aria-labelledby={`${ids}-due`}
          value={draft.due}
          onValueChange={(due) => onChange({ due: due === 'days' ? 'days' : 'none' })}
          options={[
            { value: 'none', title: t('dueNone') },
            { value: 'days', title: t('dueAfter') },
          ]}
        />
      </div>
      {draft.due === 'days' ? (
        <NumberField name="dueDays" unit={t('dueUnit')} hint={t('dueHint')} {...props} />
      ) : null}
      <label className="flex items-start gap-3 text-sm font-medium">
        <Checkbox
          checked={draft.notify}
          onCheckedChange={(state) => onChange({ notify: state === true })}
        />
        {t('notify')}
      </label>
      <p className="text-sm text-text-secondary">{t('changesNote')}</p>
    </Section>
  );
}
