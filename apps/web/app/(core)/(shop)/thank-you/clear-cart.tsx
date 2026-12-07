'use client';

import { useEffect } from 'react';
import { writeCart } from '../../../../lib/cart';

/** A paid order empties the cart it came from (ADR 0032). Renders nothing. */
export function ClearCart() {
  useEffect(() => {
    writeCart(window.localStorage, []);
  }, []);
  return null;
}
