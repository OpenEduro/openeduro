import { NotFoundMessage } from '../not-found-message';

export { notFoundMetadata as generateMetadata } from '../../../lib/not-found-metadata';

/** An item that is not sold (any more), inside the store's frame. */
export default function StoreNotFound() {
  return <NotFoundMessage links />;
}
