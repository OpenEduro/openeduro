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
   * Tags the person at the creator's mailing service; without one, funnels with tags cannot be published. It runs in the
   * step's transaction, so it only queues the call.
   */
  addTag?(context: TenantContext, request: { userId: string; tag: string }): Promise<void>;
}
