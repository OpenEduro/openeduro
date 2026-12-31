import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Funnel,
  FunnelAlert,
  ALERTS_PER_EMAIL_MAX,
  ALERT_MINUTES,
  FunnelNotice,
  FunnelRun,
  FunnelVersion,
  advanceRun,
  createFunnel,
  deleteFunnel,
  deleteStudentFunnels,
  duplicateFunnel,
  exportFunnels,
  exportStudentFunnels,
  getFunnel,
  closeNotice,
  consentChanged,
  emailedNotice,
  exportAlerts,
  exportNotices,
  itemReceived,
  lessonDone,
  listFunnels,
  pauseFunnel,
  publishFunnel,
  renameFunnel,
  resumeFunnel,
  saveFunnelDraft,
  searchFunnels,
  sendAlerts,
  studentNotices,
  personChanged,
  wakeRuns,
  type FunnelDefinition,
  type FunnelItem,
  type FunnelServices,
  type FunnelStep,
} from '../src/index';

// ADR 0046: people go through a funnel's steps; the database and the queue's times are real, other modules are stubs.

let db: TestDatabase;
const usage = usageGate(createRegistry([]));
const NOW = new Date('2027-01-05T10:00:00.000Z');
const hours = (count: number) => new Date(NOW.getTime() + count * 3_600_000);
const days = (count: number) => hours(count * 24);

type Emitted = { name: string; payload: unknown; startAfter: Date | undefined };
let emitted: Emitted[] = [];
/** What people have: `user:item`. */
const owned = new Set<string>();
const consented = new Set<string>();
const pages = new Map<string, FunnelItem | null>();
let tags: string[] = [];
/** What the mailing service answered, and since when each question was. */
const answers = new Map<string, boolean>();
let questions: Date[] = [];
const progress = new Map<string, { percent: number; lessonIds: Set<string> }>();
const spent = new Map<string, Map<string, number>>();
const seen = new Map<string, Date>();
/** What the funnels gave. */
const given: object[] = [];
const own = (userId: string, item: FunnelItem) => owned.add(`${userId}:${item.id}`);
const services: FunnelServices = {
  events: {
    emit: (_context, event, payload, options) => {
      emitted.push({ name: event.name, payload, startAfter: options?.startAfter });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  } satisfies EventBus,
  hasItem: (_context, userId, item) => Promise.resolve(owned.has(`${userId}:${item.id}`)),
  itemExists: (_context, item) => Promise.resolve(item.id !== GONE),
  hasMarketingConsent: (_context, userId) => Promise.resolve(consented.has(userId)),
  isPagePublished: (_context, pageId) => Promise.resolve(pages.has(pageId)),
  spent: (_context, userId) => Promise.resolve(spent.get(userId) ?? new Map<string, number>()),
  lastSeen: (_context, userId) => Promise.resolve(seen.get(userId) ?? null),
  pageItem: (_context, pageId) => Promise.resolve(pages.get(pageId) ?? null),
  timeZone: () => Promise.resolve('Europe/Warsaw'),
  learned: (_context, userId, courseId) =>
    Promise.resolve(progress.get(`${userId}:${courseId}`) ?? { percent: 0, lessonIds: new Set() }),
  lessonExists: (_context, _courseId, lessonId) => Promise.resolve(lessonId !== GONE),
  giveAccess: (_context, request) => {
    given.push({ access: request });
    return Promise.resolve();
  },
  giveCoupon: (_context, request) => {
    given.push({ coupon: request });
    return Promise.resolve();
  },
  mailing: {
    connected: () => Promise.resolve(true),
    removeTag: (_context, { userId, tag }) => {
      tags.push(`${userId}:-${tag}`);
      return Promise.resolve();
    },
    addTag: (_context, { userId, tag }) => {
      tags.push(`${userId}:${tag}`);
      return Promise.resolve();
    },
    hasTag: (_context, { userId, tag, since }) => {
      questions.push(since);
      return Promise.resolve(answers.get(`${userId}:${tag}`) ?? null);
    },
  },
};
const GONE = randomUUID();

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [Funnel, FunnelVersion, FunnelRun, FunnelNotice, FunnelAlert],
  });
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(() => {
  emitted = [];
  tags = [];
  questions = [];
  given.length = 0;
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const product = (): FunnelItem => ({ kind: 'product', id: randomUUID() });
const tag = (id: string, next: string | null, name = id): FunnelStep => ({
  id,
  type: 'action',
  action: { kind: 'add-tag', tag: name },
  next,
});
const wait = (id: string, next: string | null, amount = 2): FunnelStep => ({
  id,
  type: 'wait',
  amount,
  unit: 'days',
  workdays: false,
  next,
});
const page = (id: string, item: FunnelItem, next: string | null): FunnelStep => {
  const pageId = randomUUID();
  pages.set(pageId, item);
  return { id, type: 'page', pageId, item: null, timeoutDays: 5, next };
};
const define = (
  item: FunnelItem,
  steps: FunnelStep[],
  over: Partial<FunnelDefinition> = {},
): FunnelDefinition => ({
  entry: { kind: 'items', items: [item], includeAdded: false },
  goal: null,
  start: steps[0]?.id ?? null,
  steps,
  ...over,
});

async function save(tenant: string, id: string, definition: FunnelDefinition) {
  await inTenant(tenant, async (ctx) => {
    const revision = (await getFunnel(ctx, id))?.revision ?? 0;
    await saveFunnelDraft(ctx, id, { revision, definition });
  });
}
async function published(tenant: string, definition: FunnelDefinition): Promise<string> {
  const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Lejek' }));
  await save(tenant, id, definition);
  await inTenant(tenant, (ctx) => publishFunnel(ctx, services, id));
  return id;
}
/** The person gets the item, as the app reports it. */
const receive = (
  tenant: string,
  userId: string,
  item: FunnelItem,
  now = NOW,
  source: 'own' | 'added' = 'own',
  at = new Date(),
) => {
  own(userId, item);
  return inTenant(tenant, (ctx) => itemReceived(ctx, services, { userId, item, source, at }, now));
};
const runs = (tenant: string, userId: string) =>
  inTenant(tenant, (ctx) => exportStudentFunnels(ctx, userId));
/** Runs the newest queued step, as the worker would. */
async function due(tenant: string, now: Date, job = emitted.at(-1)) {
  expect(job?.name).toBe('funnels.run-due');
  await inTenant(tenant, (ctx) =>
    advanceRun(ctx, services, job?.payload as { runId: string; step: number }, now),
  );
}

describe('funnels of a platform', () => {
  it('are created, renamed, listed and searched; a stale save is refused', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: ' Żółty ebook ' }));
    await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Webinar' }));
    const list = (query?: string) =>
      inTenant(tenant, (ctx) => listFunnels(ctx, { query, page: 1, pageSize: 10 }));
    expect((await list()).funnels.map(({ name, status }) => [name, status])).toEqual([
      ['Webinar', 'draft'],
      ['Żółty ebook', 'draft'],
    ]);
    expect((await list('ZOLTY')).funnels.map((funnel) => funnel.id)).toEqual([id]);
    expect((await list('%')).total).toBe(0);
    await inTenant(tenant, (ctx) => renameFunnel(ctx, id, 'Ebook'));
    await save(tenant, id, define(product(), [wait('a', null)]));
    await expect(
      inTenant(tenant, (ctx) =>
        saveFunnelDraft(ctx, id, { revision: 0, definition: define(product(), []) }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      inTenant(tenant, (ctx) =>
        saveFunnelDraft(ctx, id, { revision: 1, definition: { steps: 'x' } }),
      ),
    ).rejects.toMatchObject({ code: 'invalid-definition' });
    expect((await inTenant(tenant, (ctx) => getFunnel(ctx, id)))?.name).toBe('Ebook');
  });

  it('are listed with their steps and the people inside, and found by the panel search', async () => {
    const tenant = randomUUID();
    const item = product();
    const id = await published(tenant, define(item, [wait('a', 'b'), wait('b', null)]));
    await receive(tenant, randomUUID(), item);
    const left = randomUUID();
    await receive(tenant, left, item);
    await inTenant(tenant, (ctx) => deleteStudentFunnels(ctx, left));
    await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Pusty' }));
    const { funnels } = await inTenant(tenant, (ctx) =>
      listFunnels(ctx, { page: 1, pageSize: 10 }),
    );
    expect(funnels.map(({ name, steps, people }) => [name, steps, people])).toEqual([
      ['Lejek', 2, 1],
      ['Pusty', 0, 0],
    ]);
    const find = (from: string) => inTenant(from, (ctx) => searchFunnels(ctx, 'lej', { limit: 5 }));
    expect(await find(tenant)).toEqual([{ kind: 'funnel', id, title: 'Lejek' }]);
    expect(await find(randomUUID())).toEqual([]);
  });

  it('are copied as a draft without their people, and started from a template', async () => {
    const tenant = randomUUID();
    const item = product();
    const id = await published(tenant, define(item, [wait('a', null)]));
    await receive(tenant, randomUUID(), item);
    const copy = await inTenant(tenant, (ctx) => duplicateFunnel(ctx, usage, id, 'Kopia'));
    const [first, second] = await inTenant(tenant, async (ctx) => [
      await getFunnel(ctx, id),
      await getFunnel(ctx, copy),
    ]);
    expect(second).toMatchObject({ name: 'Kopia', status: 'draft', draft: first?.draft });
    const { funnels } = await inTenant(tenant, (ctx) =>
      listFunnels(ctx, { query: 'kopia', page: 1, pageSize: 10 }),
    );
    expect(funnels[0]?.people).toBe(0);
    await expect(
      inTenant(randomUUID(), (ctx) => duplicateFunnel(ctx, usage, id, 'Obcy')),
    ).rejects.toMatchObject({ code: 'not-found' });
    await expect(
      inTenant(tenant, (ctx) =>
        duplicateFunnel(ctx, refusingUsageGate({ used: 20, limit: 20 }), id, 'x'),
      ),
    ).rejects.toMatchObject({ kind: 'funnel' });
    const made = await inTenant(tenant, (ctx) =>
      createFunnel(ctx, usage, { name: 'Z szablonu', template: 'material-to-course' }),
    );
    const steps = (await inTenant(tenant, (ctx) => getFunnel(ctx, made)))?.draft.steps;
    expect(steps).toHaveLength(5);
  });

  it('are not published when the draft was saved elsewhere since', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Lejek' }));
    await save(tenant, id, define(product(), [wait('a', null)]));
    const publish = (seen: number) =>
      inTenant(tenant, (ctx) => publishFunnel(ctx, services, id, seen));
    await expect(publish(0)).rejects.toMatchObject({ code: 'conflict' });
    expect(await publish(1)).toMatchObject({ revision: 1 });
  });

  it('refuse text the database cannot keep', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Lejek' }));
    await expect(
      inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'a\u0000b' })),
    ).rejects.toThrow();
    await expect(
      save(tenant, id, define(product(), [tag('t', null, 'a\u0000b')])),
    ).rejects.toMatchObject({ code: 'invalid-definition' });
  });

  it('ask the usage gate before creating (ADR 0018)', async () => {
    await expect(
      inTenant(randomUUID(), (ctx) =>
        createFunnel(ctx, refusingUsageGate({ used: 20, limit: 20 }), { name: 'x' }),
      ),
    ).rejects.toMatchObject({ kind: 'funnel' });
  });

  it('are published only when every step is finished and its page and items are there', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Lejek' }));
    const publish = (with_: FunnelServices = services) =>
      inTenant(tenant, (ctx) => publishFunnel(ctx, with_, id));
    await expect(publish()).rejects.toMatchObject({
      code: 'incomplete',
      problems: [
        { stepId: null, code: 'entry-missing' },
        { stepId: null, code: 'no-steps' },
      ],
    });
    const unknownPage: FunnelStep = {
      id: 'p',
      type: 'page',
      pageId: randomUUID(),
      item: null,
      timeoutDays: 3,
      next: 'c',
    };
    const gone: FunnelItem = { kind: 'course', id: GONE };
    await save(
      tenant,
      id,
      define(
        gone,
        [
          unknownPage,
          {
            id: 'c',
            type: 'condition',
            rule: { kind: 'has-item', item: gone },
            yes: 't',
            no: null,
          },
          tag('t', null),
        ],
        { goal: { kind: 'product', id: GONE } },
      ),
    );
    const withoutMailing = {
      ...services,
      mailing: { ...services.mailing, connected: () => Promise.resolve(false) },
    };
    await expect(publish(withoutMailing)).rejects.toMatchObject({
      problems: [
        { stepId: null, code: 'entry-gone' },
        { stepId: null, code: 'goal-gone' },
        { stepId: 'p', code: 'page-unavailable' },
        { stepId: 'c', code: 'item-gone' },
        { stepId: 't', code: 'mailing-missing' },
      ],
    });
    expect((await inTenant(tenant, (ctx) => getFunnel(ctx, id)))?.status).toBe('draft');
  });

  it('keep platforms apart', async () => {
    const [mine, other] = [randomUUID(), randomUUID()];
    const item = product();
    const id = await published(mine, define(item, [wait('a', null)]));
    await expect(inTenant(other, (ctx) => getFunnel(ctx, id))).resolves.toBeNull();
    await expect(inTenant(other, (ctx) => pauseFunnel(ctx, id))).rejects.toMatchObject({
      code: 'not-found',
    });
    const user = randomUUID();
    await receive(other, user, item);
    expect(await runs(other, user)).toEqual([]);
    await expectTenantIsolation({
      orm: db.orm,
      entity: Funnel,
      owner: randomUUID(),
      makeData: () => ({
        name: 'x',
        searchKey: 'x',
        draft: define(product(), []),
        revision: 0,
        draftSavedAt: NOW,
      }),
    });
  });
});

describe('a person in a funnel', () => {
  it('goes through actions, waits and pages, each step once', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const [ebook, course] = [product(), product()];
    consented.add(user);
    await published(
      tenant,
      define(ebook, [
        tag('lead', 'w'),
        wait('w', 'p'),
        page('p', course, 'thanks'),
        tag('thanks', null),
      ]),
    );
    await receive(tenant, user, ebook);
    expect(tags).toEqual([`${user}:lead`]);
    expect(await runs(tenant, user)).toMatchObject([{ status: 'active', stepId: 'w' }]);
    const first = emitted.at(-1);
    expect(first?.startAfter).toEqual(days(2));

    // Too early (e.g. woken by a resume), then in time, then the same job again.
    await due(tenant, days(1));
    expect(await runs(tenant, user)).toMatchObject([{ stepId: 'w' }]);
    await due(tenant, days(2), first);
    expect(await runs(tenant, user)).toMatchObject([{ stepId: 'p' }]);
    expect(emitted.at(-1)?.startAfter).toEqual(days(7));
    const queued = emitted.length;
    await due(tenant, days(2), first);
    expect(emitted).toHaveLength(queued);

    // The page did its work before its limit.
    await receive(tenant, user, course, days(3));
    expect(tags).toEqual([`${user}:lead`, `${user}:thanks`]);
    expect(await runs(tenant, user)).toMatchObject([
      { status: 'done', stepId: null, finishedAt: days(3) },
    ]);
    await due(tenant, days(7));
    expect(tags).toHaveLength(2);

    // Once per person, also after the funnel ended for them.
    await receive(tenant, user, ebook, days(8));
    expect(await runs(tenant, user)).toHaveLength(1);
  });

  it('goes on past a page after its limit, and at once when the page’s item is theirs', async () => {
    const tenant = randomUUID();
    const [late, quick] = [randomUUID(), randomUUID()];
    const [ebook, course] = [product(), product()];
    await published(tenant, define(ebook, [page('p', course, 'w'), wait('w', null)]));
    await receive(tenant, late, ebook);
    await due(tenant, days(5));
    expect(await runs(tenant, late)).toMatchObject([{ stepId: 'w' }]);
    own(quick, course);
    await receive(tenant, quick, ebook);
    expect(await runs(tenant, quick)).toMatchObject([{ stepId: 'w' }]);
  });

  it('takes the branch of the condition, and jumps', async () => {
    const tenant = randomUUID();
    const [ebook, course] = [product(), product()];
    const [has, hasNot] = [randomUUID(), randomUUID()];
    consented.add(has).add(hasNot);
    await published(
      tenant,
      define(ebook, [
        {
          id: 'c',
          type: 'condition',
          rule: { kind: 'has-item', item: course },
          yes: 'buyer',
          no: 'jump',
        },
        tag('buyer', null),
        { id: 'jump', type: 'goto', target: 'buyer' },
      ]),
    );
    own(has, course);
    await receive(tenant, has, ebook);
    await receive(tenant, hasNot, ebook);
    expect(tags).toEqual([`${has}:buyer`, `${hasNot}:buyer`]);
    expect((await runs(tenant, has))[0]?.steps).toBe(2);
    expect((await runs(tenant, hasNot))[0]?.steps).toBe(3);
  });

  it('waits at a condition for the mailing service to tell their tags, for a day at most', async () => {
    const tenant = randomUUID();
    const item = product();
    const asked: FunnelStep = {
      id: 'c',
      type: 'condition',
      rule: { kind: 'has-tag', tag: 'klik' },
      yes: 'tak',
      no: 'nie',
    };
    await published(tenant, define(item, [asked, wait('tak', null), wait('nie', null)]));
    const [ola, jan, ewa] = [randomUUID(), randomUUID(), randomUUID()];
    for (const user of [ola, jan, ewa]) await receive(tenant, user, item);
    const at = async (user: string) => (await runs(tenant, user))[0]?.stepId;
    expect(await at(ola)).toBe('c');
    const answered = (user: string, now: Date) =>
      inTenant(tenant, (ctx) => personChanged(ctx, services, user, now));
    // About another question: they go on waiting.
    await answered(ola, hours(1));
    expect(await at(ola)).toBe('c');
    // Always the same question, however late it is looked at.
    expect(new Set(questions.map((since) => since.getTime()))).toEqual(new Set([NOW.getTime()]));
    answers.set(`${ola}:klik`, true).set(`${jan}:klik`, false);
    await answered(ola, hours(1));
    await answered(jan, hours(1));
    expect([await at(ola), await at(jan)]).toEqual(['tak', 'nie']);
    expect(await at(ewa)).toBe('c');
    await answered(ewa, hours(25));
    expect(await at(ewa)).toBe('nie');
  });

  it('gets a tag only with the marketing consent they have at that moment', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const ebook = product();
    await published(tenant, define(ebook, [tag('a', 'w'), wait('w', 'b'), tag('b', null)]));
    await receive(tenant, user, ebook);
    expect(tags).toEqual([]);
    consented.add(user);
    await due(tenant, days(2));
    expect(tags).toEqual([`${user}:b`]);
    expect(await runs(tenant, user)).toMatchObject([{ status: 'done' }]);
  });

  it('leaves as soon as they have the goal, and does not enter with it', async () => {
    const tenant = randomUUID();
    const [buyer, owner] = [randomUUID(), randomUUID()];
    const [ebook, course] = [product(), product()];
    await published(tenant, define(ebook, [wait('w', null)], { goal: course }));
    await receive(tenant, buyer, ebook);
    await receive(tenant, buyer, course, days(1));
    expect(await runs(tenant, buyer)).toMatchObject([{ status: 'goal', finishedAt: days(1) }]);
    own(owner, course);
    await receive(tenant, owner, ebook);
    expect(await runs(tenant, owner)).toEqual([]);
  });

  it('enters when the creator added them only if the funnel says so', async () => {
    const tenant = randomUUID();
    const [item, open] = [product(), product()];
    await published(tenant, define(item, [wait('w', null)]));
    await published(
      tenant,
      define(open, [wait('w', null)], {
        entry: { kind: 'items', items: [open], includeAdded: true },
      }),
    );
    const user = randomUUID();
    await receive(tenant, user, item, NOW, 'added');
    expect(await runs(tenant, user)).toEqual([]);
    await receive(tenant, user, open, NOW, 'added');
    expect(await runs(tenant, user)).toHaveLength(1);
  });

  it('does not enter with an item they got before the funnel was published', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    const before = new Date(Date.now() - 1000);
    await published(tenant, define(item, [wait('w', null)]));
    await receive(tenant, user, item, NOW, 'own', before);
    expect(await runs(tenant, user)).toEqual([]);
  });

  it('does not enter once the item is gone: refunded, or the account deleted meanwhile', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    await published(tenant, define(item, [wait('w', null)]));
    await inTenant(tenant, (ctx) =>
      itemReceived(ctx, services, { userId: user, item, source: 'own', at: new Date() }, NOW),
    );
    expect(await runs(tenant, user)).toEqual([]);
  });

  it('enters once when two reports of the same item race', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    await published(tenant, define(item, [wait('w', null)]));
    await Promise.all([receive(tenant, user, item), receive(tenant, user, item)]);
    expect(await runs(tenant, user)).toHaveLength(1);
    expect(emitted.filter(({ name }) => name === 'funnels.run-due')).toHaveLength(1);
  });

  it('moves on while another person’s step in the same funnel is not finished yet', async () => {
    const tenant = randomUUID();
    const item = product();
    await published(tenant, define(item, [wait('a', 'b'), wait('b', null)]));
    const [first, second] = [randomUUID(), randomUUID()];
    await receive(tenant, first, item);
    const firstJob = emitted.at(-1)?.payload as { runId: string; step: number };
    await receive(tenant, second, item);
    const secondJob = emitted.at(-1)?.payload as { runId: string; step: number };
    await inTenant(tenant, async (ctx) => {
      await advanceRun(ctx, services, firstJob, days(2));
      // The first transaction still holds its locks: the second must not need them.
      await inTenant(tenant, async (other) => {
        await other.em.execute("set local lock_timeout = '2s'");
        await advanceRun(other, services, secondJob, days(2));
      });
    });
    expect((await runs(tenant, first))[0]?.stepId).toBe('b');
    expect((await runs(tenant, second))[0]?.stepId).toBe('b');
  });

  it('is let go after too many steps of a loop', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [wait('w', 'g', 1), { id: 'g', type: 'goto', target: 'w' }]),
    );
    await receive(tenant, user, item);
    let now = NOW;
    for (let turn = 0; turn < 200; turn += 1) {
      const [run] = await runs(tenant, user);
      if (run?.status !== 'active') break;
      now = new Date(now.getTime() + 86_400_000);
      await due(tenant, now);
    }
    expect(await runs(tenant, user)).toMatchObject([{ status: 'stopped', steps: 200 }]);
  });
});

describe('what a funnel gives and waits for (ADR 0053)', () => {
  const at = async (tenant: string, user: string) => {
    const [run] = await runs(tenant, user);
    return run?.stepId ?? run?.status;
  };
  const changed = (tenant: string, user: string, now: Date) =>
    inTenant(tenant, (ctx) => personChanged(ctx, services, user, now));

  it('gives access and a coupon counted from the moment they get there', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const [ebook, course, gift] = [product(), product(), product()];
    const start: FunnelItem = { kind: 'course', id: course.id };
    await published(
      tenant,
      define(ebook, [
        { id: 'try', type: 'access', item: start, forGood: false, days: 7, next: 'keep' },
        { id: 'keep', type: 'access', item: gift, forGood: true, days: null, next: 'code' },
        {
          id: 'code',
          type: 'coupon',
          discount: 'percent',
          value: 30,
          currency: 'PLN',
          appliesTo: 'items',
          item: start,
          validFor: 48,
          unit: 'hours',
          next: 'all',
        },
        {
          id: 'all',
          type: 'coupon',
          discount: 'amount',
          value: 5_000,
          currency: 'EUR',
          appliesTo: 'courses',
          // Left from another choice: it says nothing here.
          item: start,
          validFor: 3,
          unit: 'days',
          next: null,
        },
      ]),
    );
    await receive(tenant, user, ebook);
    const code = { userId: user, currency: 'PLN', endsAt: days(2) };
    expect(given).toEqual([
      { access: { userId: user, item: start, until: days(7) } },
      { access: { userId: user, item: gift, until: null } },
      {
        coupon: { ...code, discount: 'percent', value: 30, appliesTo: 'items', item: start },
      },
      {
        coupon: {
          userId: user,
          currency: 'EUR',
          endsAt: days(3),
          discount: 'amount',
          value: 5_000,
          appliesTo: 'courses',
          item: null,
        },
      },
    ]);
    expect(await at(tenant, user)).toBe('done');
  });

  it('takes a tag off with the marketing consent only', async () => {
    const tenant = randomUUID();
    const [ola, ewa] = [randomUUID(), randomUUID()];
    consented.add(ola);
    const item = product();
    await published(tenant, define(item, [{ id: 'u', type: 'untag', tag: 'lead', next: null }]));
    await receive(tenant, ola, item);
    await receive(tenant, ewa, item);
    expect(tags).toEqual([`${ola}:-lead`]);
  });

  it('waits for a course or product offered without a page', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const [ebook, course] = [product(), product()];
    await published(
      tenant,
      define(ebook, [
        { id: 'o', type: 'page', pageId: null, item: course, timeoutDays: 5, next: 'w' },
        wait('w', null),
      ]),
    );
    await receive(tenant, user, ebook);
    expect(await at(tenant, user)).toBe('o');
    await receive(tenant, user, course, days(1));
    expect(await at(tenant, user)).toBe('w');
  });

  it('goes on at once when the lesson or course is done, or by the limit without it', async () => {
    const tenant = randomUUID();
    const item = product();
    const [courseId, lessonId] = [randomUUID(), randomUUID()];
    await published(
      tenant,
      define(item, [
        {
          id: 'lesson',
          type: 'until',
          rule: { kind: 'lesson-done', courseId, lessonId },
          timeoutDays: 3,
          yes: 'course',
          no: 'late',
        },
        {
          id: 'course',
          type: 'until',
          rule: { kind: 'course-progress', courseId, percent: 100 },
          timeoutDays: 5,
          yes: 'happy',
          no: null,
        },
        wait('happy', null),
        wait('late', null),
      ]),
    );
    const [ola, jan] = [randomUUID(), randomUUID()];
    await receive(tenant, ola, item);
    expect(emitted.at(-1)?.startAfter).toEqual(days(3));
    await receive(tenant, jan, item);
    const jansLimit = emitted.at(-1);

    // Another lesson: they go on waiting.
    progress.set(`${ola}:${courseId}`, { percent: 50, lessonIds: new Set([randomUUID()]) });
    await changed(tenant, ola, days(1));
    expect(await at(tenant, ola)).toBe('lesson');
    progress.set(`${ola}:${courseId}`, { percent: 99, lessonIds: new Set([lessonId]) });
    await changed(tenant, ola, days(1));
    expect(await at(tenant, ola)).toBe('course');
    expect(emitted.at(-1)?.startAfter).toEqual(days(6));
    // Completed without a report (its last lesson was deleted): noticed at the limit.
    progress.set(`${ola}:${courseId}`, { percent: 100, lessonIds: new Set([lessonId]) });
    await due(tenant, days(6));
    expect(await at(tenant, ola)).toBe('happy');

    await due(tenant, days(3), jansLimit);
    expect(await at(tenant, jan)).toBe('late');
  });

  it('asks a condition about the progress there is, and waits for nothing', async () => {
    const tenant = randomUUID();
    const item = product();
    const courseId = randomUUID();
    await published(
      tenant,
      define(item, [
        {
          id: 'half',
          type: 'condition',
          rule: { kind: 'course-progress', courseId, percent: 50 },
          yes: 'tak',
          no: 'nie',
        },
        wait('tak', null),
        wait('nie', null),
      ]),
    );
    const [half, less] = [randomUUID(), randomUUID()];
    progress.set(`${half}:${courseId}`, { percent: 50, lessonIds: new Set() });
    progress.set(`${less}:${courseId}`, { percent: 49, lessonIds: new Set() });
    await receive(tenant, half, item);
    await receive(tenant, less, item);
    expect([await at(tenant, half), await at(tenant, less)]).toEqual(['tak', 'nie']);
  });

  it('is published only with items, lessons and a mailing service that are there', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Lejek' }));
    const gone: FunnelItem = { kind: 'course', id: GONE };
    const courseId = randomUUID();
    await save(
      tenant,
      id,
      define(product(), [
        { id: 'o', type: 'page', pageId: null, item: gone, timeoutDays: 5, next: 'a' },
        { id: 'a', type: 'access', item: gone, forGood: true, days: null, next: 'l' },
        {
          id: 'l',
          type: 'until',
          rule: { kind: 'lesson-done', courseId, lessonId: GONE },
          timeoutDays: 3,
          yes: 'p',
          no: null,
        },
        {
          id: 'p',
          type: 'condition',
          rule: { kind: 'course-progress', courseId: GONE, percent: 100 },
          yes: 't',
          no: null,
        },
        { id: 't', type: 'untag', tag: 'lead', next: null },
      ]),
    );
    const withoutMailing = {
      ...services,
      mailing: { ...services.mailing, connected: () => Promise.resolve(false) },
    };
    await expect(
      inTenant(tenant, (ctx) => publishFunnel(ctx, withoutMailing, id)),
    ).rejects.toMatchObject({
      problems: [
        { stepId: 'o', code: 'item-gone' },
        { stepId: 'a', code: 'item-gone' },
        { stepId: 'l', code: 'lesson-gone' },
        { stepId: 'p', code: 'item-gone' },
        { stepId: 't', code: 'mailing-missing' },
      ],
    });
  });
});

describe('versions and pausing', () => {
  it('finishes the version a person entered; new people get the new one', async () => {
    const tenant = randomUUID();
    const [first, second] = [randomUUID(), randomUUID()];
    consented.add(first).add(second);
    const ebook = product();
    const id = await published(tenant, define(ebook, [wait('w', 'old'), tag('old', null)]));
    await receive(tenant, first, ebook);
    const job = emitted.at(-1);
    await save(tenant, id, define(ebook, [tag('new', null)]));
    const status = async () => (await inTenant(tenant, (ctx) => getFunnel(ctx, id)))?.status;
    expect(await status()).toBe('changed');
    // More versions than are kept: the one still in use stays.
    for (let number = 0; number < 25; number += 1) {
      await save(tenant, id, define(ebook, [tag('new', null)]));
      await inTenant(tenant, (ctx) => publishFunnel(ctx, services, id));
    }
    expect(await status()).toBe('active');
    await receive(tenant, second, ebook);
    await due(tenant, days(2), job);
    expect(tags).toEqual([`${second}:new`, `${first}:old`]);
    const [exported] = await inTenant(tenant, (ctx) => exportFunnels(ctx));
    expect(exported?.versions).toHaveLength(21);
    expect(new Set(exported?.runs.map((run) => run.version))).toEqual(new Set([1, 26]));
    expect(exported?.runs).toHaveLength(2);
  });

  it('stands still while paused, lets nobody in, and goes on when resumed', async () => {
    const tenant = randomUUID();
    const [inside, outside] = [randomUUID(), randomUUID()];
    const [ebook, course] = [product(), product()];
    const id = await published(tenant, define(ebook, [wait('w', 'p'), page('p', course, null)]));
    await receive(tenant, inside, ebook);
    const job = emitted.at(-1);
    await inTenant(tenant, (ctx) => pauseFunnel(ctx, id));
    expect((await inTenant(tenant, (ctx) => getFunnel(ctx, id)))?.status).toBe('paused');
    await due(tenant, days(2), job);
    await receive(tenant, outside, ebook);
    expect(await runs(tenant, inside)).toMatchObject([{ stepId: 'w' }]);
    expect(await runs(tenant, outside)).toEqual([]);

    await inTenant(tenant, (ctx) => resumeFunnel(ctx, services.events, id));
    expect(emitted.at(-1)).toMatchObject({ name: 'funnels.resumed', payload: { funnelId: id } });
    await inTenant(tenant, (ctx) => wakeRuns(ctx, services.events, id));
    await due(tenant, days(4));
    expect(await runs(tenant, inside)).toMatchObject([{ stepId: 'p' }]);
    // Bought while paused: noticed when it goes on.
    await inTenant(tenant, (ctx) => pauseFunnel(ctx, id));
    await receive(tenant, inside, course, days(5));
    expect(await runs(tenant, inside)).toMatchObject([{ status: 'active' }]);
    await inTenant(tenant, (ctx) => resumeFunnel(ctx, services.events, id));
    await inTenant(tenant, (ctx) => wakeRuns(ctx, services.events, id));
    await due(tenant, days(5));
    expect(await runs(tenant, inside)).toMatchObject([{ status: 'done' }]);
  });

  it('forgets a deleted person, and everybody with a deleted funnel', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [randomUUID(), randomUUID()];
    const ebook = product();
    const id = await published(tenant, define(ebook, [wait('w', null)]));
    await receive(tenant, ola, ebook);
    const job = emitted.at(-1);
    await receive(tenant, jan, ebook);
    await inTenant(tenant, (ctx) => deleteStudentFunnels(ctx, ola));
    await due(tenant, days(2), job);
    expect(await runs(tenant, ola)).toEqual([]);
    expect(await runs(tenant, jan)).toHaveLength(1);
    await inTenant(tenant, (ctx) => deleteFunnel(ctx, id));
    expect(await runs(tenant, jan)).toEqual([]);
    await due(tenant, days(2));
  });
});

describe('who enters (ADR 0054)', () => {
  const only = [wait('w', null)];

  it('lets in with any of the chosen items, once', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const [first, second] = [product(), product()];
    await published(
      tenant,
      define(first, only, {
        entry: { kind: 'items', items: [first, second], includeAdded: false },
      }),
    );
    await receive(tenant, user, second);
    await receive(tenant, user, first);
    expect(await runs(tenant, user)).toHaveLength(1);
  });

  it('lets in whoever completed the course, not whoever is on the way', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const courseId = randomUUID();
    await published(tenant, define(product(), only, { entry: { kind: 'completed', courseId } }));
    const lesson = () =>
      inTenant(tenant, (ctx) => lessonDone(ctx, services, { userId: user, courseId }));
    progress.set(`${user}:${courseId}`, { percent: 90, lessonIds: new Set() });
    await lesson();
    expect(await runs(tenant, user)).toEqual([]);
    progress.set(`${user}:${courseId}`, { percent: 100, lessonIds: new Set() });
    await lesson();
    expect(await runs(tenant, user)).toMatchObject([{ status: 'active', stepId: 'w' }]);
  });

  it('lets in with a marketing consent that holds', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    await published(tenant, define(product(), only, { entry: { kind: 'consent' } }));
    const changed = () => inTenant(tenant, (ctx) => consentChanged(ctx, services, user));
    await changed();
    expect(await runs(tenant, user)).toEqual([]);
    consented.add(user);
    await changed();
    await changed();
    expect(await runs(tenant, user)).toHaveLength(1);
  });

  it('moves to another funnel, which nothing else opens, and ends the first', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    const move = (funnelId: string | null): FunnelStep => ({ id: 'm', type: 'move', funnelId });
    const target = await published(tenant, define(product(), only, { entry: { kind: 'moved' } }));
    const source = await published(tenant, define(item, [move(target)]));
    await receive(tenant, user, item);
    const both = await runs(tenant, user);
    expect(both.find(({ funnelId }) => funnelId === source)?.status).toBe('done');
    expect(both.find(({ funnelId }) => funnelId === target)).toMatchObject({
      status: 'active',
      stepId: 'w',
    });
  });

  it('only ends when the other funnel is paused, or was theirs already', async () => {
    const tenant = randomUUID();
    const [item, other] = [product(), product()];
    const target = await published(tenant, define(other, [tag('a', null)]));
    await published(tenant, define(item, [{ id: 'm', type: 'move', funnelId: target }]));
    const been = randomUUID();
    await receive(tenant, been, other);
    await receive(tenant, been, item);
    expect((await runs(tenant, been)).map(({ status }) => status)).toEqual(['done', 'done']);
    await inTenant(tenant, (ctx) => pauseFunnel(ctx, target));
    const late = randomUUID();
    await receive(tenant, late, item);
    expect((await runs(tenant, late)).map(({ status }) => status)).toEqual(['done']);
  });

  it('ends although two funnels lead to each other', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const [item, other] = [product(), product()];
    const there = await published(tenant, define(other, [tag('a', null)]));
    const back = await published(
      tenant,
      define(item, [{ id: 'm', type: 'move', funnelId: there }]),
    );
    await save(tenant, there, define(other, [{ id: 'm', type: 'move', funnelId: back }]));
    await inTenant(tenant, (ctx) => publishFunnel(ctx, services, there));
    await receive(tenant, user, item);
    expect((await runs(tenant, user)).map(({ status }) => status)).toEqual(['done', 'done']);
  });

  it('is published only with a funnel that is there, and another one', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Lejek' }));
    for (const funnelId of [id, randomUUID()]) {
      await save(tenant, id, define(product(), [{ id: 'm', type: 'move', funnelId }]));
      await expect(
        inTenant(tenant, (ctx) => publishFunnel(ctx, services, id)),
      ).rejects.toMatchObject({ problems: [{ stepId: 'm', code: 'funnel-gone' }] });
    }
    // Everybody who came to the step would be lost until somebody publishes the other one.
    const draft = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Szkic' }));
    await save(tenant, id, define(product(), [{ id: 'm', type: 'move', funnelId: draft }]));
    await expect(inTenant(tenant, (ctx) => publishFunnel(ctx, services, id))).rejects.toMatchObject(
      { problems: [{ stepId: 'm', code: 'funnel-draft' }] },
    );
  });
});

describe('dates, money and being away (ADR 0054)', () => {
  const date = (over: Partial<Extract<FunnelStep, { type: 'date' }>>): FunnelStep => ({
    id: 'd',
    type: 'date',
    mode: 'date',
    date: null,
    weekday: 1,
    time: '09:00',
    next: null,
    ...over,
  });

  it('waits for the date by the platform’s clock; one that passed keeps nobody', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [
        date({ id: 'past', date: '2027-01-01', next: 'd' }),
        date({ date: '2027-01-10' }),
      ]),
    );
    await receive(tenant, user, item);
    expect(await runs(tenant, user)).toMatchObject([
      { stepId: 'd', dueAt: new Date('2027-01-10T08:00:00.000Z') },
    ]);
    await due(tenant, new Date('2027-01-10T08:00:00.000Z'));
    expect(await runs(tenant, user)).toMatchObject([{ status: 'done' }]);
  });

  it('waits a week between Mondays also when the clocks differ', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [date({ mode: 'weekday', next: 'g' }), { id: 'g', type: 'goto', target: 'd' }]),
    );
    await receive(tenant, user, item);
    expect((await runs(tenant, user))[0]?.dueAt).toEqual(new Date('2027-01-11T08:00:00.000Z'));
    await due(tenant, new Date('2027-01-11T07:59:58.000Z'));
    expect((await runs(tenant, user))[0]?.dueAt).toEqual(new Date('2027-01-18T08:00:00.000Z'));
  });

  it('refuses to publish a date more than a year away', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) => createFunnel(ctx, usage, { name: 'Lejek' }));
    await save(tenant, id, define(product(), [date({ date: '2099-01-01' })]));
    await expect(inTenant(tenant, (ctx) => publishFunnel(ctx, services, id))).rejects.toMatchObject(
      { problems: [{ stepId: 'd', code: 'date-too-far' }] },
    );
  });

  it('asks what the person spent, in the chosen currency only', async () => {
    const tenant = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [
        {
          id: 'c',
          type: 'condition',
          rule: { kind: 'spent', amount: 50_000, currency: 'PLN' },
          yes: 'tak',
          no: 'nie',
        },
        wait('tak', null),
        wait('nie', null),
      ]),
    );
    const at = async (paid: [string, number][]) => {
      const user = randomUUID();
      spent.set(user, new Map(paid));
      await receive(tenant, user, item);
      return (await runs(tenant, user))[0]?.stepId;
    };
    expect(await at([['PLN', 50_000]])).toBe('tak');
    expect(
      await at([
        ['PLN', 49_999],
        ['EUR', 90_000],
      ]),
    ).toBe('nie');
    expect(await at([])).toBe('nie');
  });

  it('waits until the person has been away long enough, looking again after each visit', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [
        {
          id: 'u',
          type: 'until',
          rule: { kind: 'inactive', days: 14 },
          timeoutDays: 60,
          yes: 'tak',
          no: 'nie',
        },
        wait('tak', null),
        wait('nie', null),
      ]),
    );
    await receive(tenant, user, item);
    // Never seen: counted from the entry; the step itself lasts its 60 days.
    expect(emitted.at(-1)?.startAfter).toEqual(days(14));
    expect((await runs(tenant, user))[0]?.dueAt).toEqual(days(60));
    seen.set(user, days(10));
    await due(tenant, days(14));
    expect(emitted.at(-1)?.startAfter).toEqual(days(24));
    // Something else about them changed: they wait on, and no further look is queued.
    const before = emitted.length;
    await inTenant(tenant, (ctx) => personChanged(ctx, services, user, days(15)));
    expect(emitted).toHaveLength(before);
    await due(tenant, days(24));
    expect((await runs(tenant, user))[0]?.stepId).toBe('tak');
  });

  it('counts a wait from its funnel at the earliest: whoever bought today is not away', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    const rule = { kind: 'inactive', days: 14 } as const;
    await published(
      tenant,
      define(item, [
        { id: 'c', type: 'condition', rule, yes: 'u', no: null },
        { id: 'u', type: 'until', rule, timeoutDays: 60, yes: null, no: null },
      ]),
    );
    seen.set(user, days(-100));
    await receive(tenant, user, item);
    // The condition asks how it is; the step after it waits.
    expect((await runs(tenant, user))[0]?.stepId).toBe('u');
    expect(emitted.at(-1)?.startAfter).toEqual(days(14));
  });

  it('goes the other way when they kept coming', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [
        {
          id: 'u',
          type: 'until',
          rule: { kind: 'inactive', days: 14 },
          timeoutDays: 20,
          yes: null,
          no: 'nie',
        },
        wait('nie', null),
      ]),
    );
    await receive(tenant, user, item);
    seen.set(user, days(13));
    await due(tenant, days(14));
    expect(emitted.at(-1)?.startAfter).toEqual(days(20));
    seen.set(user, days(19));
    await due(tenant, days(20));
    expect((await runs(tenant, user))[0]?.stepId).toBe('nie');
  });
});

describe('what a funnel tells (ADR 0054)', () => {
  const notice = (over: Partial<Extract<FunnelStep, { type: 'notice' }>> = {}): FunnelStep => ({
    id: 'n',
    type: 'notice',
    title: 'Wróć, {imię}',
    text: 'Czeka na Ciebie nowa lekcja.',
    link: null,
    button: '',
    email: true,
    next: null,
    ...over,
  });
  const shown = (tenant: string, userId: string, now = NOW) =>
    inTenant(tenant, (ctx) => studentNotices(ctx, userId, now));
  const emails = () => emitted.filter(({ name }) => name === 'funnels.notice-email-due');

  it('is shown to the person until they put it away or 30 days passed', async () => {
    const tenant = randomUUID();
    const [user, stranger] = [randomUUID(), randomUUID()];
    const item = product();
    const link = { kind: 'course' as const, id: randomUUID() };
    await published(tenant, define(item, [notice({ link, button: 'Zobacz' })]));
    await receive(tenant, user, item);
    const [mine] = await shown(tenant, user);
    expect(mine).toMatchObject({ title: 'Wróć, {imię}', link, button: 'Zobacz' });
    expect(await shown(tenant, stranger)).toEqual([]);
    expect(await shown(tenant, user, days(31))).toEqual([]);
    const close = (userId: string) =>
      inTenant(tenant, (ctx) => closeNotice(ctx, { userId, noticeId: mine?.id ?? '' }));
    await close(stranger);
    expect(await shown(tenant, user)).toHaveLength(1);
    await close(user);
    expect(await shown(tenant, user)).toEqual([]);
  });

  it('is shown the newest first, also when several came at the same moment', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    const titles = ['a', 'b', 'c', 'd'];
    await published(
      tenant,
      define(
        item,
        titles.map((title, index) => notice({ id: title, title, next: titles[index + 1] ?? null })),
      ),
    );
    await receive(tenant, user, item);
    expect((await shown(tenant, user)).map(({ title }) => title)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('is emailed only with the consent, when the step says so, and once a day', async () => {
    const tenant = randomUUID();
    const [user, silent] = [randomUUID(), randomUUID()];
    consented.add(user);
    const [first, second, third, quiet] = [product(), product(), product(), product()];
    for (const item of [first, second, third]) await published(tenant, define(item, [notice()]));
    await published(tenant, define(quiet, [notice({ email: false })]));
    await receive(tenant, silent, first);
    await receive(tenant, user, quiet);
    expect(emails()).toEqual([]);
    await receive(tenant, user, first);
    await receive(tenant, user, second, hours(23));
    expect(emails()).toHaveLength(1);
    await receive(tenant, user, third, hours(25));
    expect(emails()).toHaveLength(2);
    const all = await inTenant(tenant, (ctx) => exportNotices(ctx, { userId: user }));
    expect(all.filter(({ emailedAt }) => emailedAt).map(({ emailedAt }) => emailedAt)).toEqual([
      NOW,
      hours(25),
    ]);
    expect(all).toHaveLength(4);
    const sent = (emails()[0]?.payload as { noticeId: string }).noticeId;
    expect(await inTenant(tenant, (ctx) => emailedNotice(ctx, sent))).toMatchObject({
      userId: user,
    });
    expect(await inTenant(tenant, (ctx) => emailedNotice(ctx, 'x'))).toBeNull();
  });

  it('tells the team at once, then everything of the next minutes together', async () => {
    const tenant = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [{ id: 'a', type: 'alert', text: 'Zadzwoń', next: null }]),
    );
    const people = [randomUUID(), randomUUID(), randomUUID()];
    const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);
    const told: string[][] = [];
    const send = (now: Date) =>
      inTenant(tenant, (ctx) =>
        sendAlerts(
          ctx,
          services.events,
          (alerts) => {
            told.push(alerts.map(({ userId }) => userId));
            return Promise.resolve();
          },
          now,
        ),
      );
    await receive(tenant, people[0] as string, item, NOW);
    expect(emitted.at(-1)).toMatchObject({ name: 'funnels.alerts-due', startAfter: undefined });
    await send(NOW);
    await receive(tenant, people[1] as string, item, minutes(2));
    expect(emitted.at(-1)?.startAfter).toEqual(minutes(15));
    await receive(tenant, people[2] as string, item, minutes(5));
    await send(minutes(6));
    expect(told).toEqual([[people[0]]]);
    expect(emitted.at(-1)?.startAfter).toEqual(minutes(15));
    await send(minutes(15));
    await send(minutes(15));
    expect(told).toEqual([[people[0]], [people[1], people[2]]]);
  });

  it('keeps what was not sent for the next try', async () => {
    const tenant = randomUUID();
    const item = product();
    await published(
      tenant,
      define(item, [{ id: 'a', type: 'alert', text: 'Zadzwoń', next: null }]),
    );
    await receive(tenant, randomUUID(), item);
    const attempt = (send: () => Promise<void>) =>
      inTenant(tenant, (ctx) => sendAlerts(ctx, services.events, send, NOW));
    await expect(attempt(() => Promise.reject(new Error('SMTP')))).rejects.toThrow('SMTP');
    let count = 0;
    await attempt(() => {
      count += 1;
      return Promise.resolve();
    });
    expect(count).toBe(1);
  });

  it('names at most so many people at once, and the rest in the next email', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      for (let count = 0; count <= ALERTS_PER_EMAIL_MAX; count += 1) {
        ctx.em.create(FunnelAlert, {
          tenantId: tenant,
          userId: randomUUID(),
          text: 'x',
          createdAt: NOW,
          sentAt: null,
        });
      }
      await ctx.em.flush();
    });
    const told: number[] = [];
    const send = (now: Date) =>
      inTenant(tenant, (ctx) =>
        sendAlerts(
          ctx,
          services.events,
          (alerts) => Promise.resolve(void told.push(alerts.length)),
          now,
        ),
      );
    const next = new Date(NOW.getTime() + ALERT_MINUTES * 60_000);
    await send(NOW);
    expect(emitted.at(-1)).toMatchObject({ name: 'funnels.alerts-due', startAfter: next });
    // The worker's clock may be a little behind the one that starts the jobs.
    await send(new Date(next.getTime() - 60_000));
    expect(told).toEqual([ALERTS_PER_EMAIL_MAX, 1]);
  });

  it('is forgotten with the person’s account and kept apart between platforms', async () => {
    const tenant = randomUUID();
    const user = randomUUID();
    const item = product();
    const steps = [
      notice({ next: 'a' }),
      { id: 'a', type: 'alert', text: 'x', next: null } as const,
    ];
    await published(tenant, define(item, steps));
    await receive(tenant, user, item);
    const own = { userId: user, text: 'x', createdAt: NOW };
    await expectTenantIsolation({
      orm: db.orm,
      entity: FunnelNotice,
      owner: randomUUID(),
      makeData: () => ({ ...own, title: 'x', button: '' }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: FunnelAlert,
      owner: randomUUID(),
      makeData: () => own,
    });
    expect(await inTenant(tenant, (ctx) => exportAlerts(ctx, { userId: user }))).toEqual([
      { userId: user, text: 'x', createdAt: NOW, sentAt: null },
    ]);
    await inTenant(tenant, (ctx) => deleteStudentFunnels(ctx, user));
    expect(await inTenant(tenant, (ctx) => exportNotices(ctx))).toEqual([]);
    expect(await inTenant(tenant, (ctx) => exportAlerts(ctx))).toEqual([]);
    expect(await inTenant(tenant, (ctx) => ctx.em.count(FunnelAlert, { userId: user }))).toBe(0);
  });
});
