'use client';

import { COMMENT_MAX, COMMENT_MIN } from '@openeduro/comments/rules';
import { Alert, Button, Dialog, FormField, Textarea } from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { CommentView } from '../../../../../../../lib/learning';
import {
  commentAge,
  commentError,
  initials,
  type CommentErrorKey,
} from '../../../../../../../lib/learning-view';
import { deleteCommentAction, olderCommentsAction, postCommentAction } from './actions';

type Notice = 'published' | 'deleted' | 'unavailable' | 'deleteFailed' | 'olderFailed';

/** How long ago a comment was written, by the platform's calendar: "dziś", "wczoraj", "2 dni temu", a date. */
function useAge(now: Date, timeZone: string) {
  const t = useTranslations('web.learn.comments');
  const format = useFormatter();
  return (createdAt: Date) => {
    const age = commentAge(createdAt, now, timeZone);
    if (age.kind === 'today') return t('today');
    if (age.kind === 'yesterday') return t('yesterday');
    if (age.kind === 'days') return t('daysAgo', { days: age.days });
    return format.dateTime(age.at, {
      day: '2-digit',
      month: '2-digit',
      ...(age.thisYear ? {} : { year: 'numeric' }),
      timeZone,
    });
  };
}

/** A comment: the author's initials and name ("· autorka" for the platform's owner or admin), when, and the text. */
function CommentItem({
  comment,
  age,
  onDelete,
}: {
  comment: CommentView;
  age: string;
  onDelete: (comment: CommentView, age: string, button: HTMLButtonElement) => void;
}) {
  const t = useTranslations('web.learn.comments');
  const name = comment.author ?? t('deletedAuthor');
  const author = comment.byManager ? t('byManager', { name }) : name;
  return (
    <li
      data-comment-id={comment.id}
      tabIndex={-1}
      className="flex gap-3 border-t border-border pt-3 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-xs font-semibold"
      >
        {initials(name)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <strong className="font-semibold">{author}</strong>
          <span className="text-sm text-text-secondary">{age}</span>
          {comment.mayDelete ? (
            <button
              type="button"
              onClick={(event) => onDelete(comment, age, event.currentTarget)}
              aria-label={t('deleteLabel', { author, age })}
              className="ml-auto rounded-sm text-sm font-medium text-danger-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t('delete')}
            </button>
          ) : null}
        </p>
        {/* Plain text: line breaks kept, nothing interpreted. */}
        <p className="mt-0.5 break-words whitespace-pre-line">{comment.body}</p>
      </div>
    </li>
  );
}

/**
 * "Pytania i komentarze" under a lesson (mockup Lesson; ADR 0029): the form, then the comments, newest first, with
 * "Pokaż starsze". The author deletes their own comments, the platform's owners and admins anyone's, after a
 * confirmation. The server checks the text and the right to the lesson again.
 */
export function LessonComments({
  courseId,
  lessonId,
  initialComments,
  initialTotal,
  now,
  timeZone,
}: {
  courseId: string;
  lessonId: string;
  initialComments: CommentView[];
  initialTotal: number;
  now: Date;
  timeZone: string;
}) {
  const t = useTranslations('web.learn.comments');
  const ids = useId();
  const age = useAge(now, timeZone);
  const [comments, setComments] = useState(initialComments);
  const [total, setTotal] = useState(initialTotal);
  const [body, setBody] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<{
    key: CommentErrorKey | 'tooMany';
    count: number;
  }>();
  // "Pokaż starsze": how many came, and the first of them, which takes the focus.
  const [loaded, setLoaded] = useState<{ count: number; firstId: string | null }>();
  const listRef = useRef<HTMLUListElement>(null);
  const [notice, setNotice] = useState<Notice>();
  const [pending, setPending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [deleting, setDeleting] = useState<{ comment: CommentView; age: string }>();
  const pendingRef = useRef(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  // The dialog has no trigger of its own: the comment's "Usuń" gets the focus back when it is cancelled.
  const deleteButton = useRef<HTMLButtonElement | null>(null);

  const problem = submitted ? (commentError(body) ?? serverError) : serverError;
  const errorText = problem
    ? t(`errors.${problem.key}`, { min: COMMENT_MIN, max: COMMENT_MAX, count: problem.count })
    : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setServerError(undefined);
    setNotice(undefined);
    if (commentError(body)) {
      fieldRef.current?.focus();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await postCommentAction({ courseId, lessonId, body }).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setComments((current) => [result.comment, ...current]);
      setTotal((current) => current + 1);
      setBody('');
      setSubmitted(false);
      setNotice('published');
      return;
    }
    if (result && 'error' in result) {
      setServerError({ key: result.error, count: result.count });
      fieldRef.current?.focus();
      return;
    }
    setNotice('unavailable');
  }

  async function confirmDelete() {
    if (!deleting || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    const result = await deleteCommentAction({ commentId: deleting.comment.id }).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    const removed = deleting.comment.id;
    setDeleting(undefined);
    if (!result?.ok) {
      setNotice('deleteFailed');
      return;
    }
    setComments((current) => current.filter((comment) => comment.id !== removed));
    setTotal((current) => Math.max(0, current - 1));
    setNotice('deleted');
  }

  async function showOlder() {
    const last = comments.at(-1);
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    const page = await olderCommentsAction({
      courseId,
      lessonId,
      before: { createdAt: last.createdAt, id: last.id },
    }).catch(() => null);
    setLoadingOlder(false);
    if (!page) {
      setNotice('olderFailed');
      return;
    }
    const shown = new Set(comments.map((comment) => comment.id));
    const fresh = page.items.filter((comment) => !shown.has(comment.id));
    setComments((current) => [...current, ...fresh]);
    setTotal(page.total);
    setLoaded({ count: fresh.length, firstId: fresh[0]?.id ?? null });
  }

  useEffect(() => {
    if (!loaded?.firstId) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(loaded.firstId)}"]`)
      ?.focus();
  }, [loaded]);

  const headingId = `${ids}-heading`;
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-border p-5"
    >
      <h2 id={headingId} className="text-base font-semibold">
        {t('title', { count: total })}
      </h2>
      <form
        noValidate
        onSubmit={submit}
        aria-busy={pending || undefined}
        className="flex flex-col gap-3"
      >
        <FormField
          id={`${ids}-comment`}
          label={t('label')}
          aside={t('counter', { count: body.length, max: COMMENT_MAX })}
          hint={errorText ? undefined : t('hint')}
          error={errorText}
        >
          {(field) => (
            <Textarea
              {...field}
              ref={fieldRef}
              rows={3}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                setServerError(undefined);
                if (notice === 'published') setNotice(undefined);
              }}
            />
          )}
        </FormField>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p
            ref={noticeRef}
            tabIndex={-1}
            role="status"
            className="mr-auto text-sm font-medium text-success-foreground focus:outline-none"
          >
            {notice === 'published' ? t('published') : null}
            {notice === 'deleted' ? t('deleted') : null}
          </p>
          <Button type="submit" aria-busy={pending || undefined}>
            {t('publish')}
          </Button>
        </div>
      </form>
      {notice === 'unavailable' ? <Alert tone="error">{t('errors.unavailable')}</Alert> : null}
      {notice === 'deleteFailed' ? <Alert tone="error">{t('deleteFailed')}</Alert> : null}
      {comments.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('empty')}</p>
      ) : (
        <ul ref={listRef} className="flex flex-col gap-3">
          {comments.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              age={age(comment.createdAt)}
              onDelete={(target, when, button) => {
                // A notice of an earlier action no longer applies.
                setNotice(undefined);
                deleteButton.current = button;
                setDeleting({ comment: target, age: when });
              }}
            />
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {loaded ? t('loaded', { count: loaded.count }) : null}
      </p>
      {notice === 'olderFailed' ? <Alert tone="error">{t('olderFailed')}</Alert> : null}
      {comments.length < total ? (
        <Button
          variant="outline"
          className="self-center"
          aria-busy={loadingOlder || undefined}
          onClick={showOlder}
        >
          {t('older')}
        </Button>
      ) : null}
      <Dialog
        open={deleting !== undefined}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
        title={t('confirmTitle')}
        description={t('confirmText')}
        closeLabel={t('close')}
        // Back to the comment's button; once the comment is gone with it, to the confirmation.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const button = deleteButton.current;
          if (notice !== 'deleted' && button?.isConnected) button.focus();
          else noticeRef.current?.focus();
        }}
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleting(undefined)}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" aria-busy={pending || undefined} onClick={confirmDelete}>
              {t('confirmDelete')}
            </Button>
          </>
        }
      />
    </section>
  );
}
