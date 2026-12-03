import { describe, expect, it } from 'vitest';
import { deviceForWidth, inheritanceChain } from './devices';

// PLAN 1.10 (B1), ADR 0020: five fixed devices from docs/design-system.json. Desktop is the base; smaller devices
// inherit downwards (tablet, then phone), larger ones upwards (wide, then ultra-wide), as in the CSS cascade.

describe('inheritanceChain', () => {
  it.each([
    ['desktop', ['desktop']],
    ['tablet', ['tablet', 'desktop']],
    ['mobile', ['mobile', 'tablet', 'desktop']],
    ['wide', ['wide', 'desktop']],
    ['ultraWide', ['ultraWide', 'wide', 'desktop']],
  ] as const)('%s inherits from %j', (device, chain) => {
    expect(inheritanceChain(device)).toEqual(chain);
  });
});

describe('deviceForWidth', () => {
  it.each([
    ['100%', 'desktop'],
    [1600, 'ultraWide'],
    [1536, 'ultraWide'],
    [1535, 'wide'],
    [1280, 'wide'],
    [1279, 'desktop'],
    [1024, 'desktop'],
    [1023, 'tablet'],
    [768, 'tablet'],
    [767, 'mobile'],
    [390, 'mobile'],
  ] as const)('reads the editor width %j as %s', (width, device) => {
    expect(deviceForWidth(width)).toBe(device);
  });
});
