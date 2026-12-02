// `pnpm --filter @openeduro/design-tokens generate`: rewrites tokens.css from docs/design-system.json.
import { writeFileSync } from 'node:fs';
import { themeCss, tokensCss } from '../tokens';

writeFileSync(new URL('../../tokens.css', import.meta.url), tokensCss());
writeFileSync(new URL('../../theme.css', import.meta.url), themeCss());
console.log('tokens.css and theme.css updated');
