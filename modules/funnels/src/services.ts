import type { EventBus, TenantContext } from '@openeduro/platform';
import type { FunnelItem } from './rules';

/** What a funnel asks of the rest of the platform; composed by the app, so the module depends on no other. */
export interface FunnelServices {
  events: EventBus;
  /** Whether the person can use the course or product now. */
  hasItem(context: TenantContext, userId: string, item: FunnelItem): Promise<boolean>;
  itemExists(context: TenantContext, item: FunnelItem): Promise<boolean>;
  hasMarketingConsent(context: TenantContext, userId: string): Promise<boolean>;
  /** What the published page gives or sells; null for a page that is not published or gives nothing. */
  pageItem(context: TenantContext, pageId: string): Promise<FunnelItem | null>;
  timeZone(context: TenantContext): Promise<string>;
  /**
   * The creator's mailing service (ADR 0049); without one, funnels with tags cannot be published. Called in the step's
   * transaction, so it only queues what the service is asked.
   */
  mailing: {
    connected(context: TenantContext): Promise<boolean>;
    addTag(context: TenantContext, request: { userId: string; tag: string }): Promise<void>;
    /** Whether the person has the tag at `since` or later; null until the service answers (`tagsAnswered`). */
    hasTag(
      context: TenantContext,
      request: { userId: string; tag: string; since: Date },
    ): Promise<boolean | null>;
  };
}
