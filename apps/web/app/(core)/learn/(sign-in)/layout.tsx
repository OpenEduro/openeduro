import type { ReactNode } from 'react';
import { studentPlatform } from '../../../../lib/student-platform';
import { PlatformFrame } from '../platform-frame';

/** The sign-in screens of the student area (mockup StudentLogin): the platform's mark above a centred card. */
export default async function StudentSignInLayout({ children }: { children: ReactNode }) {
  return <PlatformFrame area={await studentPlatform()}>{children}</PlatformFrame>;
}
