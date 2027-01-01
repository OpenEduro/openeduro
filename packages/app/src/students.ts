import type { MikroORM } from '@mikro-orm/postgresql';
import type { Auth } from '@openeduro/auth';
import { getCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolStudent, getEnrolment, studentEnrolled } from '@openeduro/enrolments';
import { getProfile } from '@openeduro/organization';
import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import { productAccess, productAccessGranted } from '@openeduro/products';
import { studentBrand } from './student-brand';

export interface StudentServices {
  auth: Auth;
  orm: MikroORM;
  events: EventBus;
}

export interface AddStudentInput {
  courseId: string;
  email: string;
  accessUntil: Date | null;
  welcome: boolean;
}

/**
 * Adds a student to a course by email (mockup CourseStudents, ADR 0028): the person becomes a student of the
 * platform (a new account, or an existing one that keeps its role) and is enrolled, which queues the welcome email.
 * The account lives in the `auth` schema, the enrolment in the tenant's transaction, so a refused enrolment (e.g. the
 * course is full) can leave a student of the platform without a course; they see an empty student area.
 */
export async function addStudentToCourse(
  { auth, orm, events }: StudentServices,
  tenantId: string,
  input: AddStudentInput,
): Promise<{ enrolmentId: string; userId: string }> {
  // Whether the account existed is not passed on: in a hosted edition it would tell a creator that the person has an
  // account on another platform (ADR 0028).
  const { userId } = await auth.ensureStudent(tenantId, input.email);
  const enrolmentId = await withTenant(orm, tenantId, (em) =>
    enrolStudent({ em, tenantId }, events, {
      courseId: input.courseId,
      userId,
      accessUntil: input.accessUntil,
      welcome: input.welcome,
    }),
  );
  return { enrolmentId, userId };
}

/**
 * Emails a student who was enrolled with the welcome (mockup EmailWelcome): the course, the end of the access in the
 * platform's time zone and a sign-in link on the platform's address. Runs in the worker; a failed send is retried.
 */
export function studentWelcomeModule({ auth }: { auth: () => Auth }): ModuleDefinition {
  return defineModule({
    id: 'student-welcome',
    version: '1.0.0',
    dependsOn: ['organization', 'courses', 'enrolments'],
    listens: [
      on(studentEnrolled, 'job', async ({ enrolmentId, welcome }, context) => {
        if (!welcome) return;
        const enrolment = await getEnrolment(context, enrolmentId);
        const course = enrolment ? await getCourse(context, enrolment.courseId) : null;
        if (!enrolment || !course) return;
        const { timeZone } = await getProfile(context);
        await auth().sendStudentWelcome({
          organizationId: context.tenantId,
          userId: enrolment.userId,
          courseTitle: course.title,
          accessUntil: enrolment.accessUntil,
          timeZone: timeZone ?? 'UTC',
          brand: await studentBrand(context),
        });
      }),
    ],
  });
}

/**
 * Emails a student who got a product (PLAN 3 products: bought, given by hand or claimed free): its title and a sign-in
 * link on the platform's address, where "Twoje produkty" has its files. Runs in the worker; a failed send is retried.
 */
export function productWelcomeModule({ auth }: { auth: () => Auth }): ModuleDefinition {
  return defineModule({
    id: 'product-welcome',
    version: '1.0.0',
    dependsOn: ['organization', 'products'],
    listens: [
      on(productAccessGranted, 'job', async ({ accessId, notify }, context) => {
        if (!notify) return;
        const access = await productAccess(context, accessId);
        if (!access) return;
        const { timeZone } = await getProfile(context);
        await auth().sendStudentWelcome({
          organizationId: context.tenantId,
          userId: access.userId,
          courseTitle: access.title,
          accessUntil: access.accessUntil,
          timeZone: timeZone ?? 'UTC',
          item: access.kind === 'meetings' ? 'meetings' : 'product',
          brand: await studentBrand(context),
        });
      }),
    ],
  });
}
