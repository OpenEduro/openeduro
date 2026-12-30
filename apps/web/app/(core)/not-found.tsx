import { headers } from 'next/headers';
import { getAuth } from '../../lib/auth';
import { studentPlatform } from '../../lib/student-platform';
import { StoreFrame } from './(store)/store-frame';
import { NotFoundMessage } from './not-found-message';

export { notFoundMetadata as generateMetadata } from '../../lib/not-found-metadata';

/**
 * Any address of the app that leads nowhere (mockup NotFound, ADR 0041): in the platform's frame on its address, plain
 * on an address that serves no platform.
 */
export default async function NotFound() {
  const platform = await getAuth().platformOfHost((await headers()).get('host') ?? '');
  if (!platform) {
    return (
      <main className="flex min-h-screen flex-col">
        <NotFoundMessage links={false} />
      </main>
    );
  }
  return (
    <StoreFrame area={await studentPlatform()}>
      <NotFoundMessage links />
    </StoreFrame>
  );
}
