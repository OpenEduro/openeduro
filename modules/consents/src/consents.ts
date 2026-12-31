import { createHash } from 'node:crypto';
import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { Consent } from './entity';
import { marketingChanged } from './events';
import {
  CONSENT_KINDS,
  CONSENT_SOURCES,
  CONSENT_TEXT_MAX,
  LEGAL_DOCUMENTS,
  type ConsentKind,
  type ConsentSource,
  type LegalLink,
} from './rules';

/** Held consents outlive the emailed link (24 hours, ADR 0032), then go: nobody confirmed them. */
const HELD_MS = 48 * 60 * 60 * 1000;

const GIVEN_SCHEMA = z.object({
  locale: z.string().min(2).max(16),
  source: z.enum(CONSENT_SOURCES),
  orderId: z.uuid().nullish(),
  consents: z.array(
    z.object({
      kind: z.enum(CONSENT_KINDS),
      text: z.string().trim().min(1).max(CONSENT_TEXT_MAX),
      links: z.array(z.object({ document: z.enum(LEGAL_DOCUMENTS), url: z.url() })).default([]),
    }),
  ),
});
/** Consents given together, each with the text and the links the person saw. */
export type GivenConsents = z.input<typeof GIVEN_SCHEMA>;

type ConsentRow = InferEntity<typeof Consent>;
export interface ConsentView {
  kind: ConsentKind;
  text: string;
  links: LegalLink[];
  locale: string;
  source: ConsentSource;
  orderId: string | null;
  givenAt: Date;
  confirmedAt: Date | null;
  withdrawnAt: Date | null;
}

const viewOf = (row: ConsentRow): ConsentView => ({
  // Rows are only written through GIVEN_SCHEMA.
  kind: row.kind as ConsentKind,
  text: row.text,
  links: row.links,
  locale: row.locale,
  source: row.source as ConsentSource,
  orderId: row.orderId ?? null,
  givenAt: row.givenAt,
  confirmedAt: row.confirmedAt ?? null,
  withdrawnAt: row.withdrawnAt ?? null,
});

const ACTIVE_MARKETING = { kind: 'marketing', withdrawnAt: null } as const;

/** One person's consents change one after another, so at most one marketing consent is active. */
async function lockPerson({ em, tenantId }: TenantContext, userId: string): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `consents:${tenantId}:${userId}`,
  ]);
}

/**
 * Whether the person's marketing consent lasts and a new one adds nothing. One given with an order depends on that order
 * being paid, so a consent given without an order takes its place.
 */
async function marketingLasts(
  { em }: TenantContext,
  userId: string,
  orderId: string | null,
  now: Date,
): Promise<boolean> {
  const row = await em.findOne(Consent, { ...ACTIVE_MARKETING, userId });
  if (!row) return false;
  if (!row.orderId || orderId) return true;
  row.withdrawnAt = now;
  await em.flush();
  return false;
}

function addRows(
  { em, tenantId }: TenantContext,
  { locale, source, orderId, consents }: z.output<typeof GIVEN_SCHEMA>,
  owner: { userId: string | null; heldFor: string | null },
  now: Date,
): void {
  for (const { kind, text, links } of consents) {
    em.create(Consent, {
      tenantId,
      ...owner,
      kind,
      text,
      links,
      locale,
      source,
      orderId: orderId ?? null,
      givenAt: now,
      confirmedAt: null,
      withdrawnAt: null,
    });
  }
}

/** Records what the person agreed to. A marketing consent that lasts already is kept as it is. */
export async function recordConsents(
  context: TenantContext,
  events: EventBus,
  { userId, ...input }: GivenConsents & { userId: string },
  now: Date = new Date(),
): Promise<void> {
  const given = GIVEN_SCHEMA.parse(input);
  const person = z.uuid().parse(userId);
  await lockPerson(context, person);
  const lasting =
    given.consents.some(({ kind }) => kind === 'marketing') &&
    (await marketingLasts(context, person, given.orderId ?? null, now));
  const consents = given.consents.filter(({ kind }) => kind !== 'marketing' || !lasting);
  addRows(context, { ...given, consents }, { userId: person, heldFor: null }, now);
  await context.em.flush();
  if (consents.some(({ kind }) => kind === 'marketing')) {
    await events.emit(context, marketingChanged, { userId: person });
  }
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** Keeps consents until the emailed link's `token` confirms them; they name nobody and count for nothing until then. */
export async function holdConsents(
  context: TenantContext,
  { token, ...input }: GivenConsents & { token: string },
  now: Date = new Date(),
): Promise<void> {
  await context.em.nativeDelete(Consent, {
    heldFor: { $ne: null },
    givenAt: { $lt: new Date(now.getTime() - HELD_MS) },
  });
  addRows(context, GIVEN_SCHEMA.parse(input), { userId: null, heldFor: hashOf(token) }, now);
  await context.em.flush();
}

/**
 * The link was confirmed: its consents are the person's from now on. A marketing consent they withdrew after ticking the
 * box stays withdrawn: an older link never brings it back.
 */
export async function confirmHeldConsents(
  context: TenantContext,
  events: EventBus,
  { token, userId }: { token: string; userId: string },
  now: Date = new Date(),
): Promise<void> {
  const person = z.uuid().parse(userId);
  await lockPerson(context, person);
  const rows = await context.em.find(Consent, { heldFor: hashOf(token) });
  let changed = false;
  for (const row of rows) {
    if (row.kind === 'marketing') {
      const withdrawnSince = await context.em.count(Consent, {
        kind: 'marketing',
        userId: person,
        withdrawnAt: { $gte: row.givenAt },
      });
      if (withdrawnSince > 0 || (await marketingLasts(context, person, null, now))) {
        context.em.remove(row);
        continue;
      }
      changed = true;
    }
    row.userId = person;
    row.heldFor = null;
    row.confirmedAt = now;
  }
  await context.em.flush();
  if (changed) await events.emit(context, marketingChanged, { userId: person });
}

/** Withdraws the marketing consent, if one lasts. */
export async function withdrawMarketing(
  context: TenantContext,
  events: EventBus,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const person = z.uuid().parse(userId);
  await lockPerson(context, person);
  const withdrawn = await context.em.nativeUpdate(
    Consent,
    { ...ACTIVE_MARKETING, userId: person },
    { withdrawnAt: now },
  );
  if (withdrawn > 0) await events.emit(context, marketingChanged, { userId: person });
}

/** The marketing consents that last now, by person; those without one are left out. */
export async function marketingConsents(
  { em }: TenantContext,
  userIds: readonly string[],
): Promise<Map<string, ConsentView>> {
  if (userIds.length === 0) return new Map();
  const rows = await em.find(Consent, { ...ACTIVE_MARKETING, userId: { $in: [...userIds] } });
  return new Map(rows.flatMap((row) => (row.userId ? [[row.userId, viewOf(row)] as const] : [])));
}

/** Everyone who agreed to news and offers and did not withdraw it: the only people a mailing may reach. */
export async function marketingUserIds({ em }: TenantContext): Promise<string[]> {
  const rows = await em.find(
    Consent,
    { ...ACTIVE_MARKETING, userId: { $ne: null } },
    { fields: ['userId'], orderBy: { userId: 'asc' } },
  );
  return rows.flatMap((row) => row.userId ?? []);
}

/** What the buyer agreed to with an order. */
export async function orderConsents(
  { em }: TenantContext,
  orderId: string,
): Promise<ConsentView[]> {
  const rows = await em.find(Consent, { orderId: z.uuid().parse(orderId) });
  return rows.map(viewOf);
}

/** Every person's consents, or one person's, the oldest first (ADR 0015). */
export async function exportConsents(
  { em }: TenantContext,
  { userId }: { userId?: string } = {},
): Promise<(ConsentView & { userId: string })[]> {
  const rows = await em.find(
    Consent,
    { userId: userId ? z.uuid().parse(userId) : { $ne: null } },
    { orderBy: { givenAt: 'asc', id: 'asc' } },
  );
  return rows.flatMap((row) => (row.userId ? [{ userId: row.userId, ...viewOf(row) }] : []));
}

/** Deletes a person's consents when they delete their account; those that prove an order's contract stay with it. */
export async function deleteStudentConsents({ em }: TenantContext, userId: string): Promise<void> {
  await em.nativeDelete(Consent, {
    userId: z.uuid().parse(userId),
    $or: [{ kind: 'marketing' }, { orderId: null }],
  });
}
