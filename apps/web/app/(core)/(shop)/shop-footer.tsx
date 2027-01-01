import { hasCertificates } from '@openeduro/certificates';
import { withTenant } from '@openeduro/db';
import { Link } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';
import { VERIFY_PATH } from '../../../lib/certificate-forms';
import { getOrm } from '../../../lib/db';
import { publicSeller } from '../../../lib/public-frame';
import type { StudentPlatform } from '../../../lib/student-platform';
import { LegalNav } from '../learn/legal-nav';

/**
 * The footer of the public screens (mockups Storefront, Checkout, ThankYou, NotFound): who sells here, the links to
 * the creator's terms and privacy policy (ADR 0042) and, once it issued any, where certificates are checked (ADR 0057).
 */
export async function ShopFooter({ area }: { area: StudentPlatform }) {
  const t = await getTranslations('web.store.footer');
  const seller = await publicSeller(area.platform.id);
  const tenantId = area.platform.id;
  const certificates = await withTenant(await getOrm(), tenantId, (em) =>
    hasCertificates({ em, tenantId }),
  );
  const year = new Date().getFullYear();
  return (
    <footer className="mt-auto flex flex-wrap gap-x-6 gap-y-2 border-t border-border bg-surface px-4 py-5 text-sm text-text-secondary sm:px-8">
      <span>
        {`© ${year} ${area.platform.name}`}
        {seller
          ? ` · ${seller.taxId ? t('sellerTaxId', { name: seller.name, taxId: seller.taxId }) : seller.name}`
          : null}
      </span>
      <LegalNav area={area} />
      {certificates ? (
        <Link
          href={VERIFY_PATH}
          className="underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t('verify')}
        </Link>
      ) : null}
      <span className="sm:ml-auto">{t('madeWith')}</span>
    </footer>
  );
}
