import { withTenant } from '@openeduro/db';
import { setupTasks, type SetupTaskId } from '@openeduro/organization';
import { Button, cn, Link, Progress } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../lib/db';
import { hideSetup } from './actions';

/** Where each task is done: its onboarding step on its own, until settings screens exist (ADR 0014). */
const TASK_LINKS: Record<SetupTaskId, string> = {
  brand: '/admin/onboarding?step=brand',
  invoiceData: '/admin/onboarding?step=invoice',
};

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * Mockup `Main`: "Dokończ konfigurację", the optional setup still to do. Hidden when everything is done or the
 * creator pressed "Ukryj". Other modules add their tasks (payments, the first course) when they arrive.
 */
export async function SetupList({ tenantId }: { tenantId: string }) {
  const { hidden, tasks } = await withTenant(await getOrm(), tenantId, (em) =>
    setupTasks({ em, tenantId }),
  );
  const done = tasks.filter((task) => task.done).length;
  if (hidden || done === tasks.length) return null;
  const t = await getTranslations('web.setup');
  return (
    <section
      aria-labelledby="setup-list-title"
      className="flex max-w-3xl flex-col gap-4 rounded-lg border border-border p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="setup-list-title" className="text-lg font-semibold">
          {t('title', { done, total: tasks.length })}
        </h2>
        <form action={hideSetup}>
          <Button type="submit" variant="ghost" size="sm">
            {t('hide')}
          </Button>
        </form>
      </div>
      <Progress aria-label={t('progress')} value={Math.round((done / tasks.length) * 100)} />
      <ul className="flex flex-col gap-1">
        {tasks.map((task) => {
          const content = (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  task.done
                    ? 'bg-success-background text-success-foreground'
                    : 'border border-control-border text-text-secondary',
                )}
              >
                {task.done ? '✓' : null}
              </span>
              <span className="flex flex-col">
                <span className="font-medium">{t(`tasks.${task.id}.title`)}</span>
                <span className="text-sm text-text-secondary">
                  {t(`tasks.${task.id}.description`)}
                </span>
                <span className="sr-only">{task.done ? t('done') : t('todo')}</span>
              </span>
            </>
          );
          return (
            <li key={task.id}>
              {task.done ? (
                <div className="flex items-center gap-3 rounded-lg p-3">{content}</div>
              ) : (
                <Link
                  href={TASK_LINKS[task.id]}
                  className={cn(
                    'flex items-center gap-3 rounded-lg p-3 hover:bg-surface-muted',
                    focusRing,
                  )}
                >
                  {content}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
