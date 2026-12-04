import { redirect } from 'next/navigation';
import { DATA_SETTINGS_PATH } from '../../../../../lib/platform';

/** "Ustawienia" opens its first section; the others arrive with their modules (PLAN 1.7). */
export default function SettingsPage(): never {
  redirect(DATA_SETTINGS_PATH);
}
