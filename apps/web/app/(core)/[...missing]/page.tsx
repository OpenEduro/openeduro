import { notFound } from 'next/navigation';

export { notFoundMetadata as generateMetadata } from '../../../lib/not-found-metadata';

/** Every address of the app without a route of its own, so that its 404 page keeps its title (lib/not-found-metadata). */
export default function MissingPage() {
  notFound();
}
