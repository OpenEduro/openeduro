// @ts-check

/**
 * Licenses allowed for production dependencies (CLAUDE.md, invariant 5).
 * Commercial builds combine this core with proprietary code, so copyleft licenses are not allowed.
 * Adding a license type needs maintainer approval.
 */
export const ALLOWED_LICENSES = [
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  // Approved by the maintainer on 2026-12-04 (mdn-data, css-tree's CSS syntax data, PLAN 1.10 B4); a public domain
  // dedication, more permissive than MIT.
  'CC0-1.0',
  'ISC',
  'MIT',
  // Approved by the maintainer on 2026-12-02 (nodemailer); more permissive than MIT.
  'MIT-0',
];

/** Approved exceptions for specific packages. Each one needs maintainer approval and a reason. */
export const LICENSE_EXCEPTIONS = [
  {
    // Approved by the maintainer on 2026-12-02: the Geist fonts (SIL Open Font License 1.1, allows bundling).
    namePrefix: 'geist',
    license: 'SIL OPEN FONT LICENSE',
    reason:
      'Font files bundled with the web app; OFL-1.1 permits embedding and does not apply to our code.',
  },
  {
    namePrefix: '@img/sharp-libvips-',
    license: 'LGPL-3.0-or-later',
    // Approved by the maintainer on 2026-12-02. Distributions (self-host package) must ship the LGPL notice.
    reason:
      'Prebuilt libvips used unmodified by sharp for Next.js image optimization; dynamically linked.',
  },
];

/**
 * @typedef {{ name: string, license: string }} LicensedPackage
 * @typedef {{ namePrefix: string, license: string }} LicenseException
 */

/**
 * @param {string} expression SPDX id or simple expression such as `(MIT OR Apache-2.0)`
 * @param {readonly string[]} allowed
 */
function isAllowedExpression(expression, allowed) {
  const ids = expression.replace(/[()]/g, '').trim();
  if (ids.includes(' AND ')) {
    return ids.split(' AND ').every((id) => allowed.includes(id.trim()));
  }
  return ids.split(' OR ').some((id) => allowed.includes(id.trim()));
}

/**
 * @param {LicensedPackage} pkg
 * @param {readonly LicenseException[]} exceptions
 */
function isException(pkg, exceptions) {
  return exceptions.some(
    (exception) => pkg.name.startsWith(exception.namePrefix) && pkg.license === exception.license,
  );
}

/**
 * Returns the packages whose license is neither allowed nor an approved exception.
 * @param {Record<string, readonly LicensedPackage[]>} report output of `pnpm -r licenses list --prod --json`
 * @param {readonly string[]} [allowed]
 * @param {readonly LicenseException[]} [exceptions]
 * @returns {{ name: string, license: string }[]}
 */
export function findDisallowedLicenses(
  report,
  allowed = ALLOWED_LICENSES,
  exceptions = LICENSE_EXCEPTIONS,
) {
  return Object.values(report)
    .flat()
    .filter((pkg) => !isAllowedExpression(pkg.license, allowed) && !isException(pkg, exceptions))
    .map(({ name, license }) => ({ name, license }));
}
