import { notFound } from 'next/navigation';

/**
 * Any address no route has. With two root layouts (the app's and the pages built with the page builder, ADR 0027)
 * there is no layout above them to render Next.js's own "not found"; this sends it through the app's layout, in the
 * visitor's language.
 */
export default function Missing() {
  notFound();
}
