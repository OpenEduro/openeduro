'use client';

import type { LessonDetail } from '@openeduro/courses';
import {
  LESSON_KINDS,
  LESSON_RELEASES,
  LESSON_TITLE_MAX_LENGTH,
  completionsFor,
  type LessonCompletion,
} from '@openeduro/courses/rules';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  FormField,
  FullScreenEditor,
  Input,
  RadioCards,
  Select,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useId, useRef, useState, type FormEvent } from 'react';
import {
  lessonErrors,
  lessonValues,
  withKind,
  type CourseNotice,
  type FieldErrors,
  type LessonValues,
} from '../../../../../../../../lib/course-forms';
import type { LessonMediaView } from '../../../../../../../../lib/media-forms';
import { RequiredLabel } from '../../../../../../(auth)/form-kit';
import { deleteLessonAction, saveLessonAction } from '../../../actions';
import { useCourseErrorText, withoutField } from '../../../form-errors';
import { AudioSection } from './audio-section';
import { ContentSection, type LessonContentState } from './content-section';
import { FilesSection } from './files-section';
import { VideoSection } from './video-section';

/**
 * Mockup `LessonEditor`: "Podstawowe", the video or the audio of the chosen kind, "Treść" (its own full-screen editor,
 * PLAN 2.3c), "Materiały do pobrania" and "Dostęp i ukończenie". The form is saved from the top bar; media are saved as
 * soon as they are uploaded; "Podgląd" opens the lesson in the student area. X returns to the program.
 */
export function LessonEditor({
  lesson,
  media,
  content,
  previewUrl,
}: {
  lesson: LessonDetail;
  media: LessonMediaView;
  /** The state of the lesson's content (PLAN 2.3c). */
  content: LessonContentState;
  /** The lesson in the platform's student area, where its owners and admins preview it (PLAN 2.3b). */
  previewUrl: string;
}) {
  const t = useTranslations('web.courses.lesson');
  const tCourses = useTranslations('web.courses');
  const errorText = useCourseErrorText();
  const router = useRouter();
  const ids = useId();
  const formId = `${ids}-form`;
  const programPath = `/admin/courses/${lesson.courseId}`;
  const [values, setValues] = useState<LessonValues>(() => lessonValues(lesson));
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<CourseNotice>();
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // The sections with a file on its way: the kind cannot change meanwhile, so no section is closed mid-transfer.
  const [uploading, setUploading] = useState<ReadonlySet<string>>(new Set());
  const busy = useCallback(
    (section: string) => (active: boolean) =>
      setUploading((current) => {
        const next = new Set(current);
        if (active) next.add(section);
        else next.delete(section);
        return next;
      }),
    [],
  );
  const kindLocked = uploading.size > 0;
  const errors: FieldErrors = { ...(submitted ? lessonErrors(values) : {}), ...serverErrors };
  const titleError = errorText(errors.title);
  const daysError = errorText(errors.days);
  const dateError = errorText(errors.date);

  function change(next: Partial<LessonValues>) {
    setValues((current) => ({ ...current, ...next }));
    setSaved(false);
    setServerErrors((current) =>
      Object.keys(next).reduce((rest, field) => withoutField(rest, field), current),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    setSaved(false);
    if (Object.keys(lessonErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveLessonAction(lesson.id, values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setSaved(true);
      return;
    }
    const failure = result?.failure;
    if (failure?.kind === 'fields') {
      setServerErrors(failure.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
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
      closeLabel={t('close')}
      onClose={() => router.push(programPath)}
      actions={
        <>
          <span role="status" className="text-sm text-success-foreground">
            {saved ? t('saved') : null}
          </span>
          <Button variant="outline" size="sm" asChild>
            <a
              href={previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('previewLabel')}
            >
              {t('preview')}
            </a>
          </Button>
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
        onSubmit={submit}
        className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-8"
      >
        {notice ? <Alert tone="error">{tCourses(`errors.${notice}`)}</Alert> : null}
        <Card>
          <CardHeader>
            <CardTitle>{t('basics')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FormField
              id={`${ids}-title`}
              label={<RequiredLabel>{t('name')}</RequiredLabel>}
              aside={tCourses('counter', {
                count: values.title.length,
                max: LESSON_TITLE_MAX_LENGTH,
              })}
              error={titleError}
            >
              {(field) => (
                <Input
                  {...field}
                  required
                  value={values.title}
                  onChange={(event) => change({ title: event.target.value })}
                />
              )}
            </FormField>
            <fieldset>
              <legend id={`${ids}-kind`} className="mb-2 text-sm font-medium text-text-primary">
                <RequiredLabel>{t('kind')}</RequiredLabel>
              </legend>
              {kindLocked ? (
                <p id={`${ids}-kind-locked`} className="mb-2 text-sm text-text-secondary">
                  {t('kindLocked')}
                </p>
              ) : null}
              <RadioCards
                aria-labelledby={`${ids}-kind`}
                aria-describedby={kindLocked ? `${ids}-kind-locked` : undefined}
                value={values.kind}
                onValueChange={(kind) => {
                  const chosen = LESSON_KINDS.find((item) => item === kind);
                  if (!chosen) return;
                  setValues((current) => withKind(current, chosen));
                  setSaved(false);
                }}
                options={LESSON_KINDS.map((kind) => ({
                  value: kind,
                  title: t(`kinds.${kind}.title`),
                  description: t(`kinds.${kind}.description`),
                  disabled: kindLocked && kind !== values.kind,
                }))}
                className="sm:grid-cols-3"
              />
            </fieldset>
          </CardContent>
        </Card>
        {values.kind === 'video' ? (
          <VideoSection
            lessonId={lesson.id}
            provider={media.provider}
            video={media.video}
            onBusyChange={busy('video')}
          />
        ) : null}
        {values.kind === 'audio' ? (
          <AudioSection lessonId={lesson.id} audio={media.audio} onBusyChange={busy('audio')} />
        ) : null}
        <ContentSection
          courseId={lesson.courseId}
          lessonId={lesson.id}
          kind={values.kind}
          content={content}
        />
        <FilesSection lessonId={lesson.id} files={media.files} onBusyChange={busy('files')} />
        <Card>
          <CardHeader>
            <CardTitle>{t('access')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={`${ids}-release`}
                label={<RequiredLabel>{t('release')}</RequiredLabel>}
              >
                {(field) => (
                  <Select
                    {...field}
                    value={values.release}
                    onChange={(event) => {
                      const release = LESSON_RELEASES.find((item) => item === event.target.value);
                      if (release) change({ release });
                    }}
                  >
                    {LESSON_RELEASES.map((release) => (
                      <option key={release} value={release}>
                        {t(`releases.${release}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
              <FormField
                id={`${ids}-completion`}
                label={<RequiredLabel>{t('completion')}</RequiredLabel>}
              >
                {(field) => (
                  <Select
                    {...field}
                    value={values.completion}
                    onChange={(event) => {
                      const completion = completionsFor(values.kind).find(
                        (item: LessonCompletion) => item === event.target.value,
                      );
                      if (completion) change({ completion });
                    }}
                  >
                    {completionsFor(values.kind).map((completion) => (
                      <option key={completion} value={completion}>
                        {t(`completions.${completion}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            </div>
            {values.release === 'days' ? (
              <FormField
                id={`${ids}-days`}
                label={<RequiredLabel>{t('days')}</RequiredLabel>}
                hint={daysError ? undefined : t('daysHint')}
                error={daysError}
              >
                {(field) => (
                  <span className="flex items-center gap-2">
                    <Input
                      {...field}
                      required
                      inputMode="numeric"
                      className="w-24"
                      value={values.days}
                      onChange={(event) => change({ days: event.target.value })}
                    />
                    <span aria-hidden="true" className="text-sm text-text-secondary">
                      {t('daysUnit')}
                    </span>
                  </span>
                )}
              </FormField>
            ) : null}
            {values.release === 'date' ? (
              <FormField
                id={`${ids}-date`}
                label={<RequiredLabel>{t('date')}</RequiredLabel>}
                error={dateError}
              >
                {(field) => (
                  <Input
                    {...field}
                    required
                    type="date"
                    className="sm:max-w-xs"
                    value={values.date}
                    onChange={(event) => change({ date: event.target.value })}
                  />
                )}
              </FormField>
            ) : null}
            <div className="flex items-start gap-3">
              <Checkbox
                id={`${ids}-preview`}
                aria-describedby={`${ids}-preview-hint`}
                checked={values.freePreview}
                onCheckedChange={(state) => change({ freePreview: state === true })}
                className="mt-0.5"
              />
              <div className="flex flex-col gap-0.5">
                <label htmlFor={`${ids}-preview`} className="text-sm font-medium">
                  {t('freePreview')}
                </label>
                <p id={`${ids}-preview-hint`} className="text-sm text-text-secondary">
                  {t('freePreviewHint')}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <div className="flex justify-end">
          <DeleteLesson lesson={lesson} programPath={programPath} />
        </div>
      </form>
    </FullScreenEditor>
  );
}

/** "Usuń lekcję" with its confirmation; afterwards the program opens with a snackbar. */
function DeleteLesson({ lesson, programPath }: { lesson: LessonDetail; programPath: string }) {
  const t = useTranslations('web.courses.lesson');
  const tCourses = useTranslations('web.courses');
  const router = useRouter();
  const snackbar = useSnackbar();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<CourseNotice>();
  const [pending, setPending] = useState(false);

  async function remove() {
    if (pending) return;
    setPending(true);
    setNotice(undefined);
    const result = await deleteLessonAction(lesson.id).catch(() => null);
    if (result?.ok) {
      snackbar.show(t('deleted'));
      router.push(programPath);
      return;
    }
    setPending(false);
    setNotice(
      result?.ok === false && result.failure.kind === 'notice'
        ? result.failure.notice
        : 'unexpected',
    );
  }

  return (
    <Dialog
      trigger={<Button variant="outline">{t('delete')}</Button>}
      open={open}
      onOpenChange={setOpen}
      title={t('deleteTitle')}
      description={t('deleteDescription', { title: lesson.title })}
      closeLabel={tCourses('close')}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {tCourses('cancel')}
          </Button>
          <Button variant="destructive" onClick={remove} aria-busy={pending || undefined}>
            {t('delete')}
          </Button>
        </>
      }
    >
      {notice ? <Alert tone="error">{tCourses(`errors.${notice}`)}</Alert> : null}
    </Dialog>
  );
}
