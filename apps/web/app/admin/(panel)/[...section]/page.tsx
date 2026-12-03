import { notFound } from 'next/navigation';

/** Panel sections that are not built yet, and mistyped addresses: the panel's 404 page, inside the shell. */
export default function UnknownSection(): never {
  notFound();
}
