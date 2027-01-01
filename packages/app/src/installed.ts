import { assignmentsModule } from '@openeduro/assignments';
import { authConfigFromEnv, createAuth, type Auth } from '@openeduro/auth';
import { bookingModule, calendarClientsFromEnv, type CalendarDeps } from '@openeduro/booking';
import { certificatesModule } from '@openeduro/certificates';
import { commentsModule } from '@openeduro/comments';
import { consentsModule } from '@openeduro/consents';
import { couponsModule } from '@openeduro/coupons';
import { coursesModule } from '@openeduro/courses';
import { enrolmentsModule } from '@openeduro/enrolments';
import {
  createS3Storage,
  filesModule,
  storageConfigFromEnv,
  type FileStorage,
} from '@openeduro/files';
import { funnelsModule, type FunnelServices } from '@openeduro/funnels';
import { i18nModule } from '@openeduro/i18n';
import { invoicingClientsFromEnv, invoicingModule, type InvoicingDeps } from '@openeduro/invoicing';
import {
  mailingClientsFromEnv,
  mailingModule,
  type MailingDeps,
  type MailingServices,
} from '@openeduro/mailing';
import { organizationModule } from '@openeduro/organization';
import { pagesModule } from '@openeduro/pages';
import { paymentsModule, stripeGatewayFromEnv, type PaymentDeps } from '@openeduro/payments';
import {
  createEventBus,
  createRegistry,
  secretBoxFromEnv,
  type EventBus,
  type ModuleDefinition,
  type Registry,
} from '@openeduro/platform';
import { productsModule } from '@openeduro/products';
import { quizzesModule } from '@openeduro/quizzes';
import { studentsModule } from '@openeduro/students';
import { bunnyClientFromEnv, videoModule, type VideoDeps } from '@openeduro/video';
import { workNoticeModule } from './assignments';
import {
  bookingCalendarModule,
  bookingNoticeModule,
  bookingPaymentModule,
  bookingTeamNoticeModule,
} from './booking';
import { certificateIssuingModule } from './certificates';
import { couponUsesModule } from './coupon-uses';
import { funnelNoticeModule } from './funnel-notices';
import { funnelEntryModule, funnelServices } from './funnels';
import { invoiceIssuingModule } from './invoices';
import { installmentNoticeModule } from './installment-notice';
import { mailingFeedModule, mailingServices } from './mailing';
import { orderConfirmationModule } from './order-confirmation';
import { platformDeletionModule } from './platform-deletion';
import { refundNoticeModule } from './refund-notice';
import { purchaseAccessModule } from './purchases';
import { quizNoticeModule } from './quizzes';
import { studentImportModule } from './student-import';
import { productWelcomeModule, studentWelcomeModule } from './students';

// Created on first use by the worker's jobs: building them here would need the auth and storage environment in every
// process that only reads the module list.
let registry: Registry | undefined;
let auth: Auth | undefined;
let storage: FileStorage | undefined;
let video: VideoDeps | undefined;
const fileStorage = () => (storage ??= createS3Storage(storageConfigFromEnv()));
const authInstance = () => (auth ??= createAuth(authConfigFromEnv()));
let payments: PaymentDeps | undefined;
let bus: Promise<EventBus> | undefined;
const paymentDeps = () => (payments ??= { ...stripeGatewayFromEnv(), box: secretBoxFromEnv() });
/** The bus of the installed modules, for listeners that emit (payments' Stripe events, access from orders). */
const eventBus = () => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)');
  bus ??= createEventBus({
    registry: (registry ??= createRegistry(installedModules)),
    databaseUrl,
  });
  return bus;
};
let invoicing: InvoicingDeps | undefined;
const invoicingDeps = () =>
  (invoicing ??= { box: secretBoxFromEnv(), clients: invoicingClientsFromEnv() });
let calendars: CalendarDeps | undefined;
const calendarDeps = () => (calendars ??= { box: secretBoxFromEnv(), ...calendarClientsFromEnv() });
let mailing: MailingDeps | undefined;
const mailingDeps = () =>
  (mailing ??= { box: secretBoxFromEnv(), clients: mailingClientsFromEnv() });
const mailingAsks = async (): Promise<MailingServices> =>
  mailingServices(await eventBus(), authInstance());
const funnelDeps = async (): Promise<FunnelServices> => funnelServices(await eventBus());
const videoDeps = () =>
  (video ??= { storage: fileStorage(), box: secretBoxFromEnv(), bunny: bunnyClientFromEnv() });

/**
 * The modules of the open-source app, in any order (the registry sorts them by dependency). A hosted edition
 * builds its own list from the same API and adds its modules (ADR 0004); it creates `platformDeletionModule` over
 * that list, so a platform's deletion covers every installed module (ADR 0015).
 */
export const installedModules: ModuleDefinition[] = [
  i18nModule,
  organizationModule,
  filesModule({ storage: fileStorage }),
  videoModule({ deps: videoDeps }),
  coursesModule,
  enrolmentsModule,
  commentsModule,
  quizzesModule({ events: eventBus }),
  quizNoticeModule({ auth: authInstance, events: eventBus }),
  assignmentsModule({ storage: fileStorage }),
  workNoticeModule({ auth: authInstance, events: eventBus }),
  certificatesModule,
  bookingModule,
  bookingPaymentModule({ auth: authInstance, payments: paymentDeps, events: eventBus }),
  bookingCalendarModule({ calendars: calendarDeps, events: eventBus }),
  bookingNoticeModule({ auth: authInstance }),
  bookingTeamNoticeModule({ auth: authInstance }),
  certificateIssuingModule({ auth: authInstance, events: eventBus }),
  studentsModule,
  consentsModule,
  studentWelcomeModule({ auth: authInstance }),
  pagesModule,
  productsModule,
  productWelcomeModule({ auth: authInstance }),
  couponsModule,
  paymentsModule({ deps: paymentDeps, events: eventBus }),
  purchaseAccessModule({ events: eventBus, auth: authInstance }),
  studentImportModule({ auth: authInstance, events: eventBus }),
  couponUsesModule(),
  invoicingModule({ deps: invoicingDeps, events: eventBus }),
  invoiceIssuingModule({ events: eventBus }),
  orderConfirmationModule({ auth: authInstance }),
  refundNoticeModule({ auth: authInstance }),
  installmentNoticeModule({ auth: authInstance, payments: paymentDeps }),
  funnelsModule({ services: funnelDeps }),
  funnelEntryModule({ services: funnelDeps }),
  funnelNoticeModule({ auth: authInstance, events: eventBus }),
  mailingModule({ deps: mailingDeps, services: mailingAsks }),
  mailingFeedModule({ events: eventBus, funnels: funnelDeps }),
  platformDeletionModule({
    registry: () => (registry ??= createRegistry(installedModules)),
    auth: authInstance,
    storage: fileStorage,
  }),
];
