import type { ReactNode } from 'react';
import { studentPlatform } from '../../../../lib/student-platform';
import { StudentBrand } from '../../learn/student-brand';

export { generateMetadata } from '../../learn/layout';

/**
 * Pages that links in emails open. Unlike the rest of the student area they also work while the platform is closed
 * (ADR 0015): whoever unsubscribes then must stay unsubscribed when the creator cancels the deletion.
 */
export default async function MailLinksLayout({ children }: { children: ReactNode }) {
  return <StudentBrand area={await studentPlatform()}>{children}</StudentBrand>;
}
