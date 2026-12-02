import { APP_ROLE, createOrm, migrate } from '@openeduro/db';
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDatabase, testAppUrl, testDatabaseName, testDatabaseUrl } from '../src/index';

const dbName = testDatabaseName();

afterAll(async () => {
  await dropTestDatabase(dbName);
});

describe('migrate (pnpm db:migrate)', () => {
  it('creates the database, applies core migrations, then reports nothing new', async () => {
    const first = await migrate({ adminUrl: testDatabaseUrl(), dbName });
    const second = await migrate({ adminUrl: testDatabaseUrl(), dbName });

    expect(first).toEqual(['Migration20261202000000AppRole', 'Migration20261202010000AuthSchema']);
    expect(second).toEqual([]);
  });

  it('lets the application role log in with the password from the app URL', async () => {
    await migrate({ adminUrl: testDatabaseUrl(), dbName, appUrl: testAppUrl() });
    const app = await createOrm({ clientUrl: testAppUrl(), dbName, entities: [] });
    try {
      const [who] = await app.em.getConnection().execute('select current_user as name');

      expect(who?.name).toBe(APP_ROLE);
    } finally {
      await app.close(true);
    }
  });

  it('survives several databases being migrated at the same time', async () => {
    const names = Array.from({ length: 4 }, () => testDatabaseName());
    // allSettled, not all: clean up only after every migration has finished, or a late one leaves a database.
    const results = await Promise.allSettled(
      names.map((name) =>
        migrate({ adminUrl: testDatabaseUrl(), appUrl: testAppUrl(), dbName: name }),
      ),
    );
    await Promise.all(names.map((name) => dropTestDatabase(name)));

    expect(results.map((result) => result.status)).toEqual(names.map(() => 'fulfilled'));
  });

  it('refuses an app URL that does not use the application role', async () => {
    await expect(
      migrate({ adminUrl: testDatabaseUrl(), dbName, appUrl: testDatabaseUrl() }),
    ).rejects.toThrow(/must connect as openeduro_app/);
  });
});
