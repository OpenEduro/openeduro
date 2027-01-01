// @ts-check

/** Shared Vitest defaults. Each package spreads them into its own `vitest.config.ts`. */
export const vitestDefaults = {
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
    // A test that takes a second on a developer machine can go past Vitest's 5 seconds on a busy CI machine.
    testTimeout: 30_000,
  },
};
