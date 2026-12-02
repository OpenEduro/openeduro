import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Progress,
  RadioCards,
  Select,
  Skeleton,
  Textarea,
} from '@openeduro/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { CompositeDemo } from './composite-demo';

// Component reference for e2e and accessibility checks; only served when ENABLE_UI_SHOWCASE=1.
export default async function UiShowcasePage() {
  if (process.env.ENABLE_UI_SHOWCASE !== '1') notFound();
  const t = await getTranslations('web.showcase');
  // Currency names come from the platform's Intl data in the user's language, not from literals.
  const currencyName = new Intl.DisplayNames([await getLocale()], { type: 'currency' });
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-8">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <div className="flex flex-wrap gap-2">
        <Button>{t('save')}</Button>
        <Button variant="secondary">{t('cancel')}</Button>
        <Button variant="outline">{t('cancel')}</Button>
        <Button variant="destructive">{t('delete')}</Button>
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('email')}
        <Input type="email" invalid aria-describedby="email-error" />
      </label>
      <p id="email-error" className="text-sm text-danger-foreground">
        {t('emailError')}
      </p>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('bio')}
        <Textarea maxLength={200} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('currency')}
        <Select defaultValue="pln">
          <option value="pln">{currencyName.of('PLN')}</option>
          <option value="eur">{currencyName.of('EUR')}</option>
        </Select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox />
        {t('terms')}
      </label>
      <RadioCards
        aria-label={t('plan')}
        defaultValue="start"
        options={[
          { value: 'start', title: t('planStart'), description: t('planStartDescription') },
          { value: 'growth', title: t('planGrowth'), description: t('planGrowthDescription') },
        ]}
      />
      <Card>
        <CardHeader>
          <CardTitle>{t('progress')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Progress aria-label={t('progress')} value={40} />
          <div className="flex gap-2">
            <Badge variant="success">{t('published')}</Badge>
            <Badge>{t('draft')}</Badge>
          </div>
          <Skeleton className="h-4 w-1/2" />
        </CardContent>
      </Card>
      <CompositeDemo />
    </main>
  );
}
