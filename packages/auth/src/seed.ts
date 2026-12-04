import type { Auth } from './auth';

/** Demo tenant used by the mockups. Development only: `pnpm db:seed` only runs for a local app. */
export const DEMO = {
  name: 'Anna Kowalska',
  email: 'anna@example.com',
  // The mockup's "Demo1234!" has 9 characters; the password rules need at least 10.
  password: 'Demo12345!',
  organization: { name: 'Akademia Anny', slug: 'akademia-anny' },
  /** A student of Akademia Anny (PLAN 2.3a): signs in on its student area with this password or an emailed link. */
  student: { name: 'Tomasz Kowalczyk', email: 'tomasz@example.com', password: 'Demo12345!' },
} as const;

/**
 * Creates Anna (verified) and her organization "Akademia Anny". Safe to run again: it only fills in what is
 * missing, so a run that failed halfway can simply be repeated.
 */
export async function seedDemo(
  auth: Auth,
): Promise<{ userId: string; organizationId: string; created: boolean }> {
  const ctx = await auth.$context;
  const existing = await ctx.internalAdapter.findUserByEmail(DEMO.email);
  const user =
    existing?.user ??
    (
      await auth.api.signUpEmail({
        body: { name: DEMO.name, email: DEMO.email, password: DEMO.password },
      })
    ).user;
  if (!user.emailVerified) await ctx.internalAdapter.updateUser(user.id, { emailVerified: true });

  const found = await ctx.adapter.findOne<{ id: string }>({
    model: 'organization',
    where: [{ field: 'slug', value: DEMO.organization.slug }],
  });
  const organization =
    found ??
    (await auth.api.createOrganization({ body: { ...DEMO.organization, userId: user.id } }));
  if (!organization) throw new Error('Could not create the demo organization');
  return { userId: user.id, organizationId: organization.id, created: !existing || !found };
}
