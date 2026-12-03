import { i18nModule } from '@openeduro/i18n';
import { organizationModule } from '@openeduro/organization';
import type { ModuleDefinition } from '@openeduro/platform';

/**
 * The modules of the open-source app, in any order (the registry sorts them by dependency). A hosted edition
 * builds its own list from the same API and adds its modules (ADR 0004).
 */
export const installedModules: ModuleDefinition[] = [i18nModule, organizationModule];
