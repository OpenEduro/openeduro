'use client';

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import type { FileProblem, ParsedStudents } from '@openeduro/students/rules';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  readStudentFile,
  type AccessOption,
  type PersonErrorKey,
  type PersonNotice,
} from '../../../../../../lib/people';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { startImportAction } from '../actions';
import { LabelledCheckbox } from '../labelled-checkbox';
import { TargetSelect } from '../target-select';

type Preview = Extract<ParsedStudents, { rows: unknown }>;
type FileError = FileProblem | 'choose' | 'none-ready';

/** Wrong rows listed in the preview; the rest are counted. */
const PROBLEMS_SHOWN = 20;

/** The import's file, read in the browser for the preview, and what everyone in it gets. */
export function ImportForm({ options }: { options: readonly AccessOption[] }) {
  const t = useTranslations('web.people');
  const router = useRouter();
  const ids = useId();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fileError, setFileError] = useState<FileError>();
  const [reading, setReading] = useState(false);
  const [target, setTarget] = useState('');
  const [targetError, setTargetError] = useState<PersonErrorKey>();
  const [welcome, setWelcome] = useState(false);
  const [consent, setConsent] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<PersonNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  // The file chosen last: a slower read of an earlier one must not replace its preview.
  const chosenRef = useRef<File | null>(null);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();

  async function choose(next: File | null) {
    chosenRef.current = next;
    setFile(next);
    setPreview(null);
    setFileError(undefined);
    setNotice(undefined);
    if (!next) return;
    setReading(true);
    const parsed = await readStudentFile(next).catch(() => ({ error: 'not-text' as const }));
    if (chosenRef.current !== next) return;
    setReading(false);
    if ('error' in parsed) {
      setFileError(parsed.error);
      return;
    }
    setPreview(parsed);
    if (parsed.rows.length === 0) setFileError('none-ready');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || reading) return;
    setSubmitted(true);
    setNotice(undefined);
    if (!file) setFileError('choose');
    if (!file || !preview || fileError || !consent) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const form = new FormData();
    form.set('file', file);
    form.set('target', target);
    form.set('welcome', String(welcome && target !== ''));
    form.set('consent', 'true');
    const result = await startImportAction(form).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      router.refresh();
      return;
    }
    const failure = result?.failure ?? { notice: 'unexpected' as const };
    if ('field' in failure) {
      setTargetError(failure.error);
      focusFirstInvalid();
      return;
    }
    setNotice(failure.notice);
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="grid gap-6 lg:grid-cols-2"
    >
      {notice ? (
        <div className="lg:col-span-2">
          <Alert tone="error">{t(`errors.${notice}`)}</Alert>
        </div>
      ) : null}
      <Card aria-labelledby={`${ids}-file-title`}>
        <CardHeader>
          <CardTitle id={`${ids}-file-title`}>{t('importer.fileTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            id={`${ids}-file`}
            label={<RequiredLabel>{t('importer.file')}</RequiredLabel>}
            hint={t('importer.intro')}
            {...(fileError ? { error: t(`importer.files.${fileError}`) } : {})}
          >
            {(field) => (
              <Input
                {...field}
                type="file"
                className="cursor-pointer py-1.5 file:mr-3 file:cursor-pointer file:rounded-md file:bg-surface-muted file:px-3 file:py-1 file:text-sm file:font-medium"
                accept=".csv,text/csv"
                required
                onChange={(event) => void choose(event.target.files?.[0] ?? null)}
              />
            )}
          </FormField>
          <div role="status" className="flex flex-col gap-2 text-sm">
            {reading ? t('importer.reading') : null}
            {preview ? (
              <>
                <p className="font-medium">{t('importer.ready', { count: preview.rows.length })}</p>
                {preview.problems.length > 0 ? (
                  <p>{t('importer.wrong', { count: preview.problems.length })}</p>
                ) : null}
              </>
            ) : null}
          </div>
          {preview && preview.problems.length > 0 ? (
            <ul
              aria-label={t('importer.wrong', { count: preview.problems.length })}
              className="divide-y divide-border rounded-lg border border-border text-sm"
            >
              {preview.problems.slice(0, PROBLEMS_SHOWN).map((problem) => (
                <li key={problem.line} className="flex flex-wrap justify-between gap-x-4 px-3 py-2">
                  <span className="min-w-0 break-all">
                    {t('importer.line', {
                      line: problem.line,
                      email: problem.email || t('importer.noEmail'),
                    })}
                  </span>
                  <span className="text-danger-foreground">
                    {t(`importer.problems.${problem.reason}`)}
                  </span>
                </li>
              ))}
              {preview.problems.length > PROBLEMS_SHOWN ? (
                <li className="px-3 py-2 text-text-secondary">
                  {t('importer.more', { count: preview.problems.length - PROBLEMS_SHOWN })}
                </li>
              ) : null}
            </ul>
          ) : null}
        </CardContent>
      </Card>
      <Card aria-labelledby={`${ids}-settings-title`} className="self-start">
        <CardHeader>
          <CardTitle id={`${ids}-settings-title`}>{t('importer.settings')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            id={`${ids}-target`}
            label={t('importer.access')}
            {...(targetError ? { error: t(`errors.${targetError}`) } : {})}
          >
            {(field) => (
              <TargetSelect
                field={field}
                options={options}
                empty={t('dialog.noAccess')}
                value={target}
                onChange={(value) => {
                  setTarget(value);
                  setTargetError(undefined);
                }}
              />
            )}
          </FormField>
          {target ? (
            <LabelledCheckbox
              label={t('importer.welcome')}
              hint={t('importer.welcomeHint')}
              checked={welcome}
              onChange={setWelcome}
            />
          ) : null}
          <LabelledCheckbox
            label={<RequiredLabel>{t('importer.consent')}</RequiredLabel>}
            error={submitted && !consent ? t('errors.consent') : undefined}
            checked={consent}
            onChange={setConsent}
          />
          <p className="text-sm text-text-secondary">{t('importer.existing')}</p>
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {t('importer.submit')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
