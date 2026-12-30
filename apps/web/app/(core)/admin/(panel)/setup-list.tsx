import { getLegalLinks } from '@openeduro/consents';
import { hasCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { getInvoicingSettings } from '@openeduro/invoicing';
import { setupTasks, type SetupTaskId } from '@openeduro/organization';
import { paymentSettings } from '@openeduro/payments';
import { Button, cn, Link, Progress } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../lib/db';
import { BRAND_SETTINGS_PATH, LEGAL_SETTINGS_PATH } from '../../../../lib/settings-paths';
import { hideSetup } from './actions';

/** The organization module's tasks and those of other modules, composed here so no module reads another's data. */
type TaskId = SetupTaskId | 'payments' | 'invoicing' | 'legal' | 'firstCourse';

/** Where each task is done: its settings screen, or its onboarding step on its own until it has one (ADR 0014). */
const TASK_LINKS: Record<TaskId, string> = {
  brand: BRAND_SETTINGS_PATH,
  invoiceData: '/admin/onboarding?step=invoice',
  payments: '/admin/settings/payments',
  invoicing: '/admin/settings/payments#invoicing-service',
  legal: LEGAL_SETTINGS_PATH,
  firstCourse: '/admin/courses/new',
};

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * Mockup `Main`: "Dokończ konfigurację", the optional setup still to do. Hidden when everything is done or the
 * creator pressed "Ukryj". Other modules add their tasks when they arrive: the courses module's "Utwórz pierwszy
 * kurs" is done once the platform has a course (PLAN 2.1), the payments module's "Połącz Stripe" once its
 * Stripe account takes payments (PLAN 3), and invoicing's "Podłącz program do faktur" once an invoicing service is
 * connected: without one no document is issued (PLAN 3 invoicing, ADR 0033);
 * the consents module's "Dodaj regulamin" once either document is set (ADR 0042).
 */
export async function SetupList({ tenantId }: { tenantId: string }) {
  const { hidden, tasks } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const organization = await setupTasks(context);
    const payments: { id: TaskId; done: boolean } = {
      id: 'payments',
      done: (await paymentSettings(context)).state === 'connected',
    };
    const invoicing: { id: TaskId; done: boolean } = {
      id: 'invoicing',
      done: (await getInvoicingSettings(context)).connection !== null,
    };
    const links = await getLegalLinks(context);
    const legal: { id: TaskId; done: boolean } = {
      id: 'legal',
      done: links.terms !== null || links.privacy !== null,
    };
    const course: { id: TaskId; done: boolean } = {
      id: 'firstCourse',
      done: await hasCourses(context),
    };
    return {
      hidden: organization.hidden,
      tasks: [...organization.tasks, payments, invoicing, legal, course],
    };
  });
  const done = tasks.filter((task) => task.done).length;
  if (hidden || done === tasks.length) return null;
  const t = await getTranslations('web.setup');
  return (
    <section
      aria-labelledby="setup-list-title"
      className="flex flex-col gap-4 rounded-lg border border-border p-5"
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
