'use client';

import type { CourseCertificates } from '@openeduro/certificates';
import {
  CERTIFICATE_ISSUING,
  CERTIFICATE_TEMPLATES,
  HEADING_MAX_LENGTH,
  ISSUER_MAX_LENGTH,
  PREFIX_MAX_LENGTH,
  SIGNER_MAX_LENGTH,
  VALID_MONTHS_MAX,
  addMonths,
  certificateNumber,
  type CertificateSettings,
} from '@openeduro/certificates/rules';
import type { CourseDetail } from '@openeduro/courses';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  ConfirmDialog,
  FormField,
  Input,
  Link,
  RadioCards,
  SaveBar,
  Select,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  certificateErrors,
  certificatePath,
  certificatePayload,
  certificateValues,
  issuedPath,
  type CertificateFieldError,
  type CertificateNotice,
  type CertificateValues,
} from '../../../../../../../lib/certificate-forms';
import { RequiredLabel } from '../../../../../(auth)/form-kit';
import { CertificateView } from '../../../../../certificate-view';
import { CourseHeader } from '../course-header';
import { issueMissingAction, saveCertificateAction } from './actions';
import type { SampleFacts } from './load';

/** The form of mockup `CertificateEditor` beside what it makes; "Wydane certyfikaty" leads to the list. */
export function CertificateEditor({
  course,
  settings,
  revision: loaded,
  certificates,
  sample: { color, ...sample },
}: {
  course: CourseDetail;
  settings: CertificateSettings;
  revision: number;
  certificates: CourseCertificates;
  sample: SampleFacts;
}) {
  const t = useTranslations('web.certificates');
  const router = useRouter();
  const ids = useId();
  const [revision, setRevision] = useState(loaded);
  const [baseline, setBaseline] = useState(() => certificateValues(settings));
  const [values, setValues] = useState(baseline);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<CertificateNotice>();
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const found = certificateErrors(values);
  const errors = submitted ? found : {};
  const text = (error: CertificateFieldError | undefined) =>
    error && t(`errors.${error.key}`, 'values' in error ? error.values : {});
  /** The error's props of a field, none without an error. */
  const errorOf = (field: keyof typeof found) => {
    const error = text(errors[field]);
    return error === undefined ? {} : { error };
  };

  function change(next: Partial<CertificateValues>) {
    setValues((current) => ({ ...current, ...next }));
    setSaved(false);
  }

  function cancel() {
    // What is being saved becomes the baseline: going back now would show the old values as saved.
    if (pendingRef.current) return;
    setValues(baseline);
    setSubmitted(false);
    setNotice(undefined);
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    setSaved(false);
    if (Object.keys(found).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveCertificateAction(
      course.id,
      certificatePayload(values, revision),
    ).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (!result?.ok) {
      setNotice(result?.notice ?? 'unexpected');
      return;
    }
    setRevision(result.value);
    setBaseline(values);
    setSaved(true);
    // Who still waits for a certificate depends on what was saved.
    router.refresh();
  }

  const line = (field: 'heading' | 'issuer' | 'signer', max: number) => (
    <FormField
      id={field}
      label={<RequiredLabel>{t(`editor.${field}`)}</RequiredLabel>}
      aside={`${values[field].trim().length}/${max}`}
      {...errorOf(field)}
    >
      {(props) => (
        <Input
          {...props}
          required
          autoComplete="off"
          value={values[field]}
          onChange={(event) => change({ [field]: event.target.value })}
        />
      )}
    </FormField>
  );

  return (
    <div className="flex flex-col gap-6">
      <CourseHeader
        course={course}
        tab="certificate"
        actions={
          <Button asChild variant="outline">
            <Link id={`${ids}-issued`} href={issuedPath(course.id)}>
              {t('editor.issued', { count: certificates.issued })}
            </Link>
          </Button>
        }
      />
      {baseline.enabled ? (
        <Waiting courseId={course.id} certificates={certificates} issuedId={`${ids}-issued`} />
      ) : null}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <form
          ref={formRef}
          noValidate
          onSubmit={submit}
          aria-busy={pending || undefined}
          className="flex min-w-0 flex-col gap-6"
        >
          {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
          <Card>
            <CardHeader>
              <CardTitle>{t('editor.issuingSection')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <Checkbox
                  id={`${ids}-enabled`}
                  className="mt-0.5"
                  checked={values.enabled}
                  onCheckedChange={(state) => change({ enabled: state === true })}
                  aria-describedby={`${ids}-enabled-hint`}
                />
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${ids}-enabled`} className="text-sm font-medium">
                    {t('editor.enabled')}
                  </label>
                  <p id={`${ids}-enabled-hint`} className="text-sm text-text-secondary">
                    {t('editor.enabledHint')}
                  </p>
                </div>
              </div>
              <FormField id="issuing" label={t('editor.issuing')}>
                {(props) => (
                  <Select
                    {...props}
                    value={values.issuing}
                    onChange={(event) => {
                      const issuing = CERTIFICATE_ISSUING.find(
                        (each) => each === event.target.value,
                      );
                      if (issuing) change({ issuing });
                    }}
                  >
                    {CERTIFICATE_ISSUING.map((each) => (
                      <option key={each} value={each}>
                        {t(`editor.issuings.${each}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('editor.lookSection')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <fieldset>
                <legend id={`${ids}-template`} className="mb-2 text-sm font-medium">
                  {t('editor.template')}
                </legend>
                <RadioCards
                  aria-labelledby={`${ids}-template`}
                  value={values.template}
                  onValueChange={(value) => {
                    const template = CERTIFICATE_TEMPLATES.find((each) => each === value);
                    if (template) change({ template });
                  }}
                  options={CERTIFICATE_TEMPLATES.map((each) => ({
                    value: each,
                    title: t(`editor.templates.${each}.title`),
                    description: t(`editor.templates.${each}.description`),
                  }))}
                  className="sm:grid-cols-3"
                />
              </fieldset>
              {line('heading', HEADING_MAX_LENGTH)}
              {line('issuer', ISSUER_MAX_LENGTH)}
              {line('signer', SIGNER_MAX_LENGTH)}
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <FormField
                  id="prefix"
                  label={<RequiredLabel>{t('editor.prefix')}</RequiredLabel>}
                  {...(errors.prefix ? {} : { hint: t('editor.prefixHint') })}
                  {...errorOf('prefix')}
                >
                  {(props) => (
                    <Input
                      {...props}
                      required
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={PREFIX_MAX_LENGTH}
                      value={values.prefix}
                      onChange={(event) => change({ prefix: event.target.value.toUpperCase() })}
                    />
                  )}
                </FormField>
                <FormField id="validity" label={t('editor.validity')}>
                  {(props) => (
                    <Select
                      {...props}
                      value={values.validity}
                      onChange={(event) =>
                        change({ validity: event.target.value === 'months' ? 'months' : 'always' })
                      }
                    >
                      <option value="always">{t('editor.validities.always')}</option>
                      <option value="months">{t('editor.validities.months')}</option>
                    </Select>
                  )}
                </FormField>
                {values.validity === 'months' ? (
                  <FormField
                    id="months"
                    label={<RequiredLabel>{t('editor.months')}</RequiredLabel>}
                    {...(errors.months
                      ? {}
                      : { hint: t('editor.monthsHint', { max: VALID_MONTHS_MAX }) })}
                    {...errorOf('months')}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        required
                        inputMode="numeric"
                        autoComplete="off"
                        value={values.months}
                        onChange={(event) => change({ months: event.target.value })}
                      />
                    )}
                  </FormField>
                ) : null}
              </div>
              <p className="text-sm text-text-secondary">{t('editor.note')}</p>
            </CardContent>
          </Card>
          <SaveBar
            saveLabel={t('editor.save')}
            extra={
              <>
                <span role="status" className="mr-auto text-sm text-success-foreground">
                  {saved ? t('editor.saved') : ''}
                </span>
                <Button variant="ghost" onClick={cancel}>
                  {t('cancel')}
                </Button>
              </>
            }
          />
        </form>
        <section
          aria-label={t('editor.preview')}
          className="flex min-w-0 flex-col gap-3 xl:sticky xl:top-6"
        >
          <CertificateView
            template={values.template}
            color={color}
            content={{
              ...sample,
              heading: values.heading.trim() || '…',
              issuer: values.issuer.trim() || '…',
              signer: values.signer.trim() || '…',
              number: certificateNumber(
                values.prefix.trim() || '…',
                sample.issuedOn.slice(0, 4),
                1,
              ),
              expiresOn:
                values.validity === 'always' || found.months
                  ? null
                  : addMonths(sample.issuedOn, Number(values.months)),
            }}
          />
          {revision > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button asChild variant="outline" size="sm">
                <a href={`${certificatePath(course.id)}/sample`} download>
                  <Download aria-hidden="true" />
                  {t('editor.sample')}
                </a>
              </Button>
              <span className="text-sm text-text-secondary">{t('editor.sampleHint')}</span>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

/** Who completed the course without getting its certificate (D2), and how many wait for a name (D3). */
function Waiting({
  courseId,
  certificates: { missing, waiting },
  issuedId,
}: {
  courseId: string;
  certificates: CourseCertificates;
  /** The link to the issued ones, which takes the focus when the button goes with what it asked for. */
  issuedId: string;
}) {
  const t = useTranslations('web.certificates');
  const router = useRouter();
  const snackbar = useSnackbar();
  const [asking, setAsking] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef(false);
  const [notice, setNotice] = useState<CertificateNotice>();
  const count = missing.length;
  if (count === 0 && waiting === 0) return null;

  async function issue() {
    const result = await issueMissingAction(courseId).catch(() => null);
    if (!result?.ok) {
      setNotice(result?.notice ?? 'unexpected');
      throw new Error('refused');
    }
    doneRef.current = true;
    snackbar.show(t('missing.done', { count: result.value }));
    router.refresh();
  }

  return (
    <Alert tone="info">
      <div className="flex flex-col gap-2">
        {count > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>{t('missing.text', { count })}</p>
            <Button
              ref={openerRef}
              size="sm"
              onClick={() => {
                setNotice(undefined);
                doneRef.current = false;
                setAsking(true);
              }}
            >
              {t('missing.issue', { count })}
            </Button>
          </div>
        ) : null}
        {waiting > 0 ? <p>{t('missing.waiting', { count: waiting })}</p> : null}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('missing.title', { count })}
        description={t('missing.description')}
        confirmLabel={t('missing.issue', { count })}
        cancelLabel={t('cancel')}
        closeLabel={t('close')}
        onConfirm={issue}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (doneRef.current) document.getElementById(issuedId)?.focus();
          else openerRef.current?.focus();
        }}
      >
        {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      </ConfirmDialog>
    </Alert>
  );
}
