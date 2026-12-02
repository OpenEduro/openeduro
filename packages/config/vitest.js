// @ts-check

/** Shared Vitest defaults. Each package spreads them into its own `vitest.config.ts`. */
export const vitestDefaults = {
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
  },
};
