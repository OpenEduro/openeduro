import { notFound } from 'next/navigation';
import { requirePlatform } from '../../../../../lib/platform';

/** Panel sections that are not built yet, and mistyped addresses: the panel's 404 page, inside the shell. */
export default async function UnknownSection(): Promise<never> {
  // The same checks as every panel page (e.g. a platform waiting for its deletion goes to its data settings).
  await requirePlatform();
  notFound();
}
