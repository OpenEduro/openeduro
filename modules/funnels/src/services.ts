import type { EventBus, TenantContext } from '@openeduro/platform';
import type { FunnelItem, StepOf } from './rules';

/** The code a coupon step gives, without the person. */
export type GivenCoupon = Pick<StepOf<'coupon'>, 'discount' | 'currency' | 'appliesTo' | 'item'> & {
  value: number;
  endsAt: Date;
};

/** What a funnel asks of the rest of the platform; composed by the app, so the module depends on no other. */
export interface FunnelServices {
  events: EventBus;
  /** Whether the person has the course or product now; a course they only try is not theirs (ADR 0053). */
  hasItem(context: TenantContext, userId: string, item: FunnelItem): Promise<boolean>;
  /** What the person paid the platform, less refunds, by currency; in minor units. */
  spent(context: TenantContext, userId: string): Promise<ReadonlyMap<string, number>>;
  /** When the person last used the student area; null if they never did. */
  lastSeen(context: TenantContext, userId: string): Promise<Date | null>;
  itemExists(context: TenantContext, item: FunnelItem): Promise<boolean>;
  hasMarketingConsent(context: TenantContext, userId: string): Promise<boolean>;
  /** What the published page gives or sells; null for a page that is not published or gives nothing. */
  pageItem(context: TenantContext, pageId: string): Promise<FunnelItem | null>;
  isPagePublished(context: TenantContext, pageId: string): Promise<boolean>;
  /** What the person learned in the course: percent of its lessons, and which. */
  learned(
    context: TenantContext,
    userId: string,
    courseId: string,
  ): Promise<{ percent: number; lessonIds: ReadonlySet<string> }>;
  lessonExists(context: TenantContext, courseId: string, lessonId: string): Promise<boolean>;
  /**
   * Opens the course or product for good, or the course to try until a date. Whoever has access keeps theirs; one that
   * cannot be given (gone, or the course is full) is passed over.
   */
  giveAccess(
    context: TenantContext,
    request: { userId: string; item: FunnelItem; until: Date | null },
  ): Promise<void>;
  /** Gives the person a code of their own; told to the mailing service only with their marketing consent. */
  giveCoupon(context: TenantContext, request: GivenCoupon & { userId: string }): Promise<void>;
  timeZone(context: TenantContext): Promise<string>;
  /**
   * The creator's mailing service (ADR 0049); without one, funnels with tags cannot be published. Called in the step's
   * transaction, so it only queues what the service is asked.
   */
  mailing: {
    connected(context: TenantContext): Promise<boolean>;
    addTag(context: TenantContext, request: { userId: string; tag: string }): Promise<void>;
    removeTag(context: TenantContext, request: { userId: string; tag: string }): Promise<void>;
    /** Whether the person has the tag at `since` or later; null until the service answers (`personChanged`). */
    hasTag(
      context: TenantContext,
      request: { userId: string; tag: string; since: Date },
    ): Promise<boolean | null>;
  };
}
