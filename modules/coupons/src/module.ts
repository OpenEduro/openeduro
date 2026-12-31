import { defineModule } from '@openeduro/platform';
import { Coupon, CouponOffer, CouponUse } from './entity';
import en from './messages/en.json' with { type: 'json' };
import { Migration20261214133557CouponInit } from './migrations/Migration20261214133557CouponInit';
import { Migration20261231114105PersonalCoupon } from './migrations/Migration20261231114105PersonalCoupon';
import pl from './messages/pl.json' with { type: 'json' };

/**
 * Coupons and the offers "Dodaj do koszyka teraz" (PLAN 3, ADR 0034). It knows carts only as lines and orders only by
 * their ids: `@openeduro/app` prices the cart, gives payments the discounted items and follows the orders' events, so
 * this module depends on no other. Parents first: a platform's deletion removes children first.
 */
export const couponsModule = defineModule({
  id: 'coupons',
  version: '1.0.0',
  dependsOn: [],
  entities: [Coupon, CouponUse, CouponOffer],
  migrations: [
    { name: 'Migration20261214133557CouponInit', class: Migration20261214133557CouponInit },
    {
      name: 'Migration20261231114105PersonalCoupon',
      class: Migration20261231114105PersonalCoupon,
    },
  ],
  emits: [],
  listens: [],
  messages: { pl, en },
});
