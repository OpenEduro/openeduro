// Planted failure for `floating-promises.test.ts`: lint ignores this directory, the test lints it on purpose.
async function assertCanCreate(): Promise<void> {}

export async function createWithoutWaiting(): Promise<void> {
  assertCanCreate();
}

export async function createAfterWaiting(): Promise<void> {
  await assertCanCreate();
}
