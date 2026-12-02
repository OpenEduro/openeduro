import { definePlaywrightConfig } from '@openeduro/config/playwright';

const port = Number(process.env.E2E_PORT ?? 3100);

export default definePlaywrightConfig({ port, startCommand: `pnpm start --port ${port}` });
