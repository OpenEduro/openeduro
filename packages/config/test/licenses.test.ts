import { describe, expect, it } from 'vitest';
import { findDisallowedLicenses } from '../licenses.js';

const pkg = (name: string, license: string) => ({ name, versions: ['1.0.0'], license });

describe('findDisallowedLicenses (CLAUDE.md invariant 5)', () => {
  it('returns nothing when every license is on the allowlist', () => {
    const report = { MIT: [pkg('a', 'MIT')], 'Apache-2.0': [pkg('b', 'Apache-2.0')] };

    expect(findDisallowedLicenses(report)).toEqual([]);
  });

  it('reports copyleft licenses that are not on the allowlist', () => {
    const report = { MIT: [pkg('a', 'MIT')], 'GPL-3.0-only': [pkg('gpl-lib', 'GPL-3.0-only')] };

    expect(findDisallowedLicenses(report)).toEqual([{ name: 'gpl-lib', license: 'GPL-3.0-only' }]);
  });

  it('reports packages without a known license', () => {
    const report = { Unknown: [pkg('mystery', 'Unknown')] };

    expect(findDisallowedLicenses(report)).toEqual([{ name: 'mystery', license: 'Unknown' }]);
  });

  it('accepts an OR expression when one alternative is allowed', () => {
    const report = { '(MIT OR GPL-3.0-only)': [pkg('dual', '(MIT OR GPL-3.0-only)')] };

    expect(findDisallowedLicenses(report)).toEqual([]);
  });

  it('rejects an AND expression when one part is not allowed', () => {
    const report = { '(MIT AND GPL-3.0-only)': [pkg('both', '(MIT AND GPL-3.0-only)')] };

    expect(findDisallowedLicenses(report)).toEqual([
      { name: 'both', license: '(MIT AND GPL-3.0-only)' },
    ]);
  });

  it('accepts an approved exception only for the named package and license', () => {
    const report = {
      'LGPL-3.0-or-later': [
        pkg('@img/sharp-libvips-darwin-arm64', 'LGPL-3.0-or-later'),
        pkg('some-other-lgpl-lib', 'LGPL-3.0-or-later'),
      ],
    };

    expect(findDisallowedLicenses(report)).toEqual([
      { name: 'some-other-lgpl-lib', license: 'LGPL-3.0-or-later' },
    ]);
  });

  it('accepts combine-errors without a declared license, but no other package named like it', () => {
    const report = {
      Unknown: [pkg('combine-errors', 'Unknown'), pkg('combine-errors-extra', 'Unknown')],
    };

    expect(findDisallowedLicenses(report)).toEqual([
      { name: 'combine-errors-extra', license: 'Unknown' },
    ]);
  });
});
