import { getTranslations } from 'next-intl/server';

// Placeholder until the creator shell (PLAN item 1.5); the product name is not translated.
export default async function HomePage() {
  const t = await getTranslations('web.home');
  return (
    <main>
      <h1>OpenEduro</h1>
      <p>{t('tagline')}</p>
    </main>
  );
}
