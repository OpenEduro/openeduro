import type { CourseStatus, CourseVisibility } from '@openeduro/courses/rules';
import { Badge, type BadgeProps } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { courseBadge, type CourseBadge } from '../../../../../lib/course-forms';

const VARIANTS: Record<CourseBadge, NonNullable<BadgeProps['variant']>> = {
  draft: 'warning',
  published: 'success',
  hidden: 'neutral',
  private: 'info',
};

/** A course's status in lists: "Szkic", or a published course's visibility ("Opublikowany", "Ukryty", "Prywatny"). */
export function CourseStatusBadge({
  status,
  visibility,
}: {
  status: CourseStatus;
  visibility: CourseVisibility;
}) {
  const t = useTranslations('web.courses.status');
  const badge = courseBadge(status, visibility);
  return <Badge variant={VARIANTS[badge]}>{t(badge)}</Badge>;
}
