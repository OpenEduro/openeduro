// Fails when a production dependency has a license outside the allowlist (CLAUDE.md, invariant 5).
import { execFileSync } from 'node:child_process';
import { findDisallowedLicenses } from '@openeduro/config/licenses';

const output = execFileSync('pnpm', ['-r', 'licenses', 'list', '--prod', '--json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const report = JSON.parse(output);
const disallowed = findDisallowedLicenses(report);

if (disallowed.length > 0) {
  console.error('Production dependencies with licenses that are not allowed:');
  for (const { name, license } of disallowed) console.error(`  ${name}: ${license}`);
  console.error('Allowed licenses and exceptions: packages/config/licenses.js');
  process.exit(1);
}

const count = Object.values(report).flat().length;
console.log(`All ${count} production dependency licenses are allowed.`);
