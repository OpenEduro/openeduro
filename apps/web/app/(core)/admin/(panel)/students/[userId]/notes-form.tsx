'use client';

import {
  Alert,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  SaveBar,
  Textarea,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { NOTE_MAX, parseTags } from '@openeduro/students/rules';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { notesErrors, type PersonNotice } from '../../../../../../lib/people';
import { useLeaveWarning } from '../../../media-ui';
import { saveNotesAction } from '../actions';

/** "Tagi i notatka" (mockup StudentDetail): what the creator records about the student, for the panel only. */
export function NotesForm({
  userId,
  tags,
  note,
}: {
  userId: string;
  tags: readonly string[];
  note: string;
}) {
  const t = useTranslations('web.people');
  const router = useRouter();
  const [saved, setSaved] = useState({ tags: tags.join(', '), note });
  const [values, setValues] = useState(saved);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<PersonNotice>();
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors = submitted ? notesErrors(values) : {};
  useLeaveWarning(values.tags !== saved.tags || values.note !== saved.note);

  function change(next: Partial<typeof values>) {
    setValues((current) => ({ ...current, ...next }));
    setDone(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    setDone(false);
    if (Object.keys(notesErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveNotesAction(userId, values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setSubmitted(false);
      // As they were stored: tags lowered, once each.
      const parsed = parseTags(values.tags);
      const kept = { ...values, tags: 'tags' in parsed ? parsed.tags.join(', ') : values.tags };
      setSaved(kept);
      setValues((current) => (current === values ? kept : current));
      setDone(true);
      router.refresh();
      return;
    }
    const failure = result?.failure;
    setNotice(failure && 'notice' in failure ? failure.notice : 'unexpected');
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      aria-labelledby="student-notes"
      className="flex min-w-0 flex-col gap-4 self-start"
    >
      <Card>
        <CardHeader>
          <CardTitle id="student-notes">{t('detail.notes')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
          <FormField
            id="student-tags"
            label={t('dialog.tags')}
            hint={errors.tags ? undefined : t('dialog.tagsHint')}
            {...(errors.tags ? { error: t(`errors.${errors.tags}`) } : {})}
          >
            {(field) => (
              <Input
                {...field}
                autoComplete="off"
                value={values.tags}
                onChange={(event) => change({ tags: event.target.value })}
              />
            )}
          </FormField>
          <FormField
            id="student-note"
            label={t('detail.note')}
            aside={t('detail.noteCount', { length: values.note.length, max: NOTE_MAX })}
            hint={t('detail.noteHint')}
            {...(errors.note ? { error: t(`errors.${errors.note}`) } : {})}
          >
            {(field) => (
              <Textarea
                {...field}
                rows={6}
                value={values.note}
                onChange={(event) => change({ note: event.target.value })}
              />
            )}
          </FormField>
        </CardContent>
      </Card>
      <SaveBar
        saveLabel={t('detail.save')}
        extra={
          <span role="status" className="text-sm font-medium text-success-foreground">
            {done ? t('detail.saved') : null}
          </span>
        }
      />
    </form>
  );
}
