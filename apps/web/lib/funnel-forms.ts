// Browser-safe: client forms import this file, so it takes only the funnels module's rules, never its functions.
import {
  COUPON_AMOUNT_MAX,
  FUNNEL_NAME_MAX_LENGTH,
  WAIT_DAYS_MAX,
  WAIT_HOURS_MAX,
  type FunnelDefinition,
  type FunnelItem,
  type FunnelProblem,
  type FunnelStep,
  type NoticeLink,
} from '@openeduro/funnels/rules';
import { parseMoney } from './price-forms';

// What the funnel screens (PLAN 4b, mockups FunnelsList and Funnel, ADR 0050) show for each field and refusal. Messages
// live under `web.funnels`; the module checks everything again.

export const FUNNELS_PATH = '/admin/funnels';
export const funnelEditorPath = (id: string) => `${FUNNELS_PATH}/${encodeURIComponent(id)}/edit`;
/** Funnels per page of the list. */
export const FUNNEL_LIST_PAGE_SIZE = 10;

// ---- Names -----------------------------------------------------------------------------------------------------

export type FunnelNameError = 'required' | 'maxLength';

export function funnelNameError(name: string): FunnelNameError | undefined {
  const length = name.trim().length;
  if (length === 0) return 'required';
  return length > FUNNEL_NAME_MAX_LENGTH ? 'maxLength' : undefined;
}

/** A name built from another ("Kopia: …") may get too long: its end is cut. */
export const fittingName = (name: string): string => name.slice(0, FUNNEL_NAME_MAX_LENGTH).trim();

// ---- Items -----------------------------------------------------------------------------------------------------

export const funnelItemValue = (item: FunnelItem | null): string =>
  item ? `${item.kind}:${item.id}` : '';

/** The item a select names; null for none. */
export function funnelItemOf(value: string): FunnelItem | null {
  const [kind, id] = value.split(':');
  return (kind === 'course' || kind === 'product') && id ? { kind, id } : null;
}

/** What an offer step names, as its select's value: a page, or a course or product itself. */
export const offerValue = ({
  pageId,
  item,
}: {
  pageId: string | null;
  item: FunnelItem | null;
}): string => (pageId ? `page:${pageId}` : funnelItemValue(item));

export function offerOf(value: string): { pageId: string | null; item: FunnelItem | null } {
  const pageId = value.startsWith('page:') ? value.slice('page:'.length) : null;
  return { pageId: pageId || null, item: pageId === null ? funnelItemOf(value) : null };
}

/** Where a notice's button leads, as its select's value. */
export const noticeLinkValue = (link: NoticeLink | null): string =>
  link ? `${link.kind}:${link.id}` : '';

export function noticeLinkOf(value: string): NoticeLink | null {
  const id = value.startsWith('page:') ? value.slice('page:'.length) : '';
  return id ? { kind: 'page', id } : funnelItemOf(value);
}

// ---- Days ------------------------------------------------------------------------------------------------------

/** 1 is Monday, 7 is Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** The day's name; 1 January 2024 was a Monday. */
export const weekdayName = (day: number, locale: string): string =>
  new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2024, 0, day)),
  );

/** The day so many days from now, as a date field takes it. */
export const dayFromNow = (days: number, now: Date = new Date()): string =>
  new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

// ---- Numbers ---------------------------------------------------------------------------------------------------

/** A typed whole number within the range, or null: a draft holds only what the module accepts. */
export function wholeNumber(text: string, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 && value <= max ? value : null;
}

/** A typed amount in minor units a coupon can take off, or null. */
export function couponAmount(text: string): number | null {
  const amount = parseMoney(text);
  return amount !== null && amount >= 1 && amount <= COUPON_AMOUNT_MAX ? amount : null;
}

export const waitMax = (unit: 'hours' | 'days'): number =>
  unit === 'hours' ? WAIT_HOURS_MAX : WAIT_DAYS_MAX;

// ---- What is unfinished ----------------------------------------------------------------------------------------

/** The step a definition has under an id; for null, what the funnel itself starts and ends with. */
const partOf = ({ entry, goal, steps }: FunnelDefinition, stepId: string | null) =>
  stepId === null ? { entry, goal } : (steps.find(({ id }) => id === stepId) ?? null);

/** A step's settings without its place, as a move does not finish it. */
function settingsOf(part: ReturnType<typeof partOf>): string {
  const places = ['next', 'yes', 'no'];
  return JSON.stringify(part, (key, value: unknown) => (places.includes(key) ? undefined : value));
}

/** What the server refused stays shown until the creator changes that step. */
export const stillRefused = (
  problems: readonly FunnelProblem[],
  before: FunnelDefinition,
  after: FunnelDefinition,
): FunnelProblem[] =>
  problems.filter(
    ({ stepId }) => settingsOf(partOf(before, stepId)) === settingsOf(partOf(after, stepId)),
  );

/** One list without repeats: the editor's own check and the server's. */
export function mergeProblems(
  own: readonly FunnelProblem[],
  server: readonly FunnelProblem[],
): FunnelProblem[] {
  const key = ({ stepId, code }: FunnelProblem) => `${stepId ?? ''}:${code}`;
  const known = new Set(own.map(key));
  return [...own, ...server.filter((problem) => !known.has(key(problem)))];
}

/** How many places need finishing: a step with two problems counts once. */
export const unfinishedCount = (problems: readonly FunnelProblem[]): number =>
  new Set(problems.map(({ stepId }) => stepId)).size;

/** An id no step has yet. */
export function freshStepId(steps: readonly FunnelStep[], random: () => string): string {
  const taken = new Set(steps.map(({ id }) => id));
  let id = random();
  while (taken.has(id)) id = random();
  return id;
}

// ---- Refusals --------------------------------------------------------------------------------------------------

export type FunnelNotice =
  'conflict' | 'notFound' | 'invalidDefinition' | 'notPublished' | 'unexpected';

export type FunnelFailure =
  | { kind: 'name' }
  | { kind: 'limit' }
  | { kind: 'incomplete'; problems: FunnelProblem[] }
  | { kind: 'notice'; notice: FunnelNotice };

const NOTICES = new Map<unknown, FunnelNotice>([
  ['conflict', 'conflict'],
  ['not-found', 'notFound'],
  ['invalid-definition', 'invalidDefinition'],
  ['not-published', 'notPublished'],
]);

/**
 * Turns what a funnels action caught into its view. Errors are told apart by name: this file cannot import their
 * classes.
 */
export function funnelFailure(error: unknown): FunnelFailure {
  const unexpected: FunnelFailure = { kind: 'notice', notice: 'unexpected' };
  if (!(error instanceof Error)) return unexpected;
  if (error.name === 'UsageLimitReached') return { kind: 'limit' };
  if (error.name === 'ZodError') return { kind: 'name' };
  if (error.name !== 'FunnelError') return unexpected;
  const { code, problems } = error as Error & { code?: unknown; problems?: FunnelProblem[] };
  if (code === 'incomplete') return { kind: 'incomplete', problems: [...(problems ?? [])] };
  const notice = NOTICES.get(code);
  return notice ? { kind: 'notice', notice } : unexpected;
}
