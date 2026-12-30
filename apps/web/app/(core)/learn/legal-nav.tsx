import { cn } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';
import { legalLinks } from '../../../lib/legal';
import type { StudentPlatform } from '../../../lib/student-platform';

/** The creator's terms and privacy policy (ADR 0042) in the footers of public screens and the student area. */
export async function LegalNav({ area, className }: { area: StudentPlatform; className?: string }) {
  const links = await legalLinks(area);
  if (links.length === 0) return null;
  const t = await getTranslations('web.legal');
  return (
    <nav aria-label={t('nav')} className={cn('text-sm text-text-secondary', className)}>
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        {links.map(({ document, url }) => (
          <li key={document}>
            <a
              href={url}
              className="underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t(`documents.${document}`)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
