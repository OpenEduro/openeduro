import { addComment } from '@openeduro/comments';
import { endCoupon, type NewCouponInput } from '@openeduro/coupons';
import {
  addLesson,
  addLessonFile,
  addModule,
  createCourse,
  publishCourse,
  saveLessonContent,
  setCoursePrice,
  setLessonAudio,
  updateCourseSettings,
  updateLesson,
  type LessonInput,
} from '@openeduro/courses';
import { completeLesson, enrolStudent } from '@openeduro/enrolments';
import {
  completeUpload,
  signUploadPart,
  startUpload,
  type FilePurpose,
  type FileStorage,
  type UploadTarget,
} from '@openeduro/files';
import { saveSeller } from '@openeduro/organization';
import { createPage, publishPage } from '@openeduro/pages';
import type { EventBus, TenantContext, UsageGate } from '@openeduro/platform';
import {
  addProductFile,
  archiveProduct,
  createProduct,
  grantProductAccess,
  setProductCover,
  setBundleItems,
  setProductStatus,
} from '@openeduro/products';
import { createCouponForPlatform, saveOffers } from './checkout';
import { samplePdf, samplePng, silentMp3 } from './qa-assets';
import { QA, calendarDate, daysFrom, type QaCourse, type QaProduct } from './qa-data';

// The catalog of Akademia Anny for `pnpm db:seed:qa`, created through the modules' public functions in one
// transaction: courses in every state, products, offers, coupons, students with progress, pages and invoice data.

export interface CatalogServices {
  events: EventBus;
  storage: FileStorage;
  usage: UsageGate;
}

export interface CatalogPeople {
  tomasz: string;
  ewa: string;
  ola: string;
}

const TIME_ZONE = 'Europe/Warsaw';
type Release =
  | Pick<Extract<LessonInput, { release: 'days' }>, 'release' | 'days'>
  | {
      release: 'immediately';
    }
  | { release: 'date'; date: string };

/** A lesson document of a heading and paragraphs, as the lesson editor saves it (ADR 0031). */
export function lessonDocument(title: string, paragraphs: readonly string[]): unknown {
  return {
    root: { props: {} },
    content: [
      { type: 'Heading', props: { id: 'Heading-1', text: title, level: 'h2', styles: {} } },
      ...paragraphs.map((text, index) => ({
        type: 'Text',
        props: { id: `Text-${index + 1}`, text: `<p>${text}</p>`, styles: {} },
      })),
    ],
  };
}

/** Puts bytes where a planned upload points, as the browser does; answers with the part's ETag. */
async function put(target: UploadTarget, bytes: Uint8Array): Promise<string> {
  const response = await fetch(target.url, {
    method: target.method,
    headers: target.headers,
    body: bytes,
  });
  if (!response.ok) throw new Error(`Storage refused the upload (${response.status})`);
  return response.headers.get('etag') ?? '';
}

/** Uploads a file the way the panel does (ADR 0025) and answers with its id, ready to attach. */
async function upload(
  ctx: TenantContext,
  { storage, usage }: CatalogServices,
  purpose: FilePurpose,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  const plan = await startUpload(ctx, storage, usage, { purpose, name, size: bytes.length });
  let parts: { partNumber: number; etag: string }[] | undefined;
  if (plan.method === 'single') {
    await put(plan.target, bytes);
  } else {
    const target = await signUploadPart(ctx, storage, plan.fileId, {
      partNumber: 1,
      size: bytes.length,
    });
    parts = [{ partNumber: 1, etag: await put(target, bytes) }];
  }
  const done = await completeUpload(ctx, storage, plan.fileId, parts);
  if (!done.ok) throw new Error(`The seed's file ${name} was refused`);
  return plan.fileId;
}

const courseSpec = (slug: string): QaCourse => {
  const found = QA.courses.find((course) => course.slug === slug);
  if (!found) throw new Error(`No QA course ${slug}`);
  return found;
};

async function newCourse(
  ctx: TenantContext,
  usage: UsageGate,
  slug: string,
  language: 'pl' | 'en' = 'pl',
): Promise<string> {
  const { title } = courseSpec(slug);
  return createCourse(ctx, usage, { start: 'empty', title, slug, language });
}

async function lesson(
  ctx: TenantContext,
  moduleId: string,
  title: string,
  kind: 'text' | 'video' | 'audio',
  options: { release?: Release; freePreview?: boolean; paragraphs?: readonly string[] } = {},
): Promise<string> {
  const id = await addLesson(ctx, moduleId, { title, kind });
  await updateLesson(ctx, id, {
    title,
    kind,
    completion: kind === 'video' ? 'watch' : 'button',
    freePreview: options.freePreview ?? false,
    ...(options.release ?? { release: 'immediately' }),
  } as LessonInput);
  if (kind === 'text') {
    const paragraphs = options.paragraphs ?? [`Treść lekcji „${title}”.`];
    await saveLessonContent(ctx, id, { revision: 0, document: lessonDocument(title, paragraphs) });
  }
  return id;
}

async function sell(ctx: TenantContext, courseId: string, slug: string): Promise<void> {
  const { price } = courseSpec(slug);
  if (price) {
    await setCoursePrice(ctx, courseId, {
      sale: 'on',
      amount: price.amount,
      currency: price.currency,
      compareAt: 'compareAt' in price ? price.compareAt : null,
      installments: 'installments' in price ? price.installments : null,
    });
  }
}

/** "Nawyki w 30 dni": every kind of lesson, a free preview, a lesson after 7 days and one on a later date. */
async function habitsCourse(ctx: TenantContext, services: CatalogServices, now: Date) {
  const id = await newCourse(ctx, services.usage, 'nawyki-w-30-dni');
  const start = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
  const welcome = await lesson(ctx, start, 'Witaj w kursie', 'text', {
    freePreview: true,
    paragraphs: ['Cześć! W tym kursie zbudujesz trzy nowe nawyki.', 'Zacznij od lekcji wideo.'],
  });
  await lesson(ctx, start, 'Jak działa nawyk', 'video');
  const audio = await lesson(ctx, start, 'Medytacja na start', 'audio');
  await setLessonAudio(
    ctx,
    services.events,
    audio,
    await upload(ctx, services, 'audio', 'medytacja.mp3', silentMp3(10)),
  );
  const materials = await lesson(ctx, start, 'Materiały do pobrania', 'text');
  await addLessonFile(
    ctx,
    materials,
    await upload(
      ctx,
      services,
      'attachment',
      'plan-nawykow.pdf',
      samplePdf('Plan nawyków', ['Tydzień 1: obserwuj.', 'Tydzień 2: zmieniaj.']),
    ),
  );
  const week = await addModule(ctx, id, { title: 'Tydzień 2', release: 'immediately' });
  await lesson(ctx, week, 'Plan tygodnia', 'text', { release: { release: 'days', days: 7 } });
  await lesson(ctx, week, 'Podsumowanie', 'text', {
    release: { release: 'date', date: calendarDate(daysFrom(now, 30)) },
  });
  await sell(ctx, id, 'nawyki-w-30-dni');
  await publishCourse(ctx, id);
  return { id, welcome, materials };
}

async function simpleCourse(
  ctx: TenantContext,
  usage: UsageGate,
  slug: string,
  lessons: readonly string[],
  language: 'pl' | 'en' = 'pl',
): Promise<string> {
  const id = await newCourse(ctx, usage, slug, language);
  const module = await addModule(ctx, id, {
    title: language === 'pl' ? 'Moduł 1' : 'Module 1',
    release: 'immediately',
  });
  for (const title of lessons) await lesson(ctx, module, title, 'text');
  await sell(ctx, id, slug);
  return id;
}

async function courses(ctx: TenantContext, services: CatalogServices, now: Date) {
  const habits = await habitsCourse(ctx, services, now);
  const morning = await simpleCourse(ctx, services.usage, 'poranna-rutyna', [
    'Pobudka bez drzemki',
    'Pierwsza godzina dnia',
  ]);
  await updateCourseSettings(ctx, morning, {
    slug: 'poranna-rutyna',
    visibility: 'public',
    prerequisiteCourseId: null,
    capacity: 50,
    access: 'days',
    days: 365,
  });
  await publishCourse(ctx, morning);
  const english = await simpleCourse(
    ctx,
    services.usage,
    'habits-in-english',
    ['Why habits stick'],
    'en',
  );
  await publishCourse(ctx, english);
  const group = await simpleCourse(ctx, services.usage, 'grupa-mentoringowa', ['Zasady grupy']);
  await updateCourseSettings(ctx, group, {
    slug: 'grupa-mentoringowa',
    visibility: 'private',
    prerequisiteCourseId: null,
    capacity: null,
    access: 'lifetime',
  });
  await publishCourse(ctx, group);
  // A draft whose text lesson is still empty: publishing it names the lesson to fill.
  const draft = await newCourse(ctx, services.usage, 'szkic-kursu');
  const draftModule = await addModule(ctx, draft, { title: 'Moduł 1', release: 'immediately' });
  await addLesson(ctx, draftModule, { title: 'Pusta lekcja', kind: 'text' });
  return { habits, morning, group };
}

const productSpec = (slug: string): QaProduct => {
  const found = QA.products.find((product) => product.slug === slug);
  if (!found) throw new Error(`No QA product ${slug}`);
  return found;
};

async function newProduct(
  ctx: TenantContext,
  usage: UsageGate,
  slug: string,
  now: Date,
): Promise<string> {
  const spec = productSpec(slug);
  return createProduct(ctx, usage, {
    kind: spec.kind,
    title: spec.title,
    slug,
    description: `${spec.title}: produkt testowy.`,
    price: spec.price
      ? {
          amount: spec.price.amount,
          currency: spec.price.currency,
          compareAt: spec.price.compareAt ?? null,
        }
      : null,
    leadMagnet: spec.leadMagnet ?? false,
    requireConfirmation: true,
    saleEndsAt: spec.saleEnded ? daysFrom(now, -1) : null,
    promo: spec.promo
      ? { amount: spec.promo, startsAt: daysFrom(now, -1), endsAt: daysFrom(now, 7) }
      : null,
    longDescription: spec.cover
      ? `<h2>Co dostajesz</h2><ul><li>${spec.title}: nagranie</li><li><strong>Arkusz</strong> do pracy</li></ul>`
      : null,
  });
}

async function fileProduct(
  ctx: TenantContext,
  services: CatalogServices,
  slug: string,
  now: Date,
): Promise<string> {
  const id = await newProduct(ctx, services.usage, slug, now);
  const { title, status } = productSpec(slug);
  const pdf = samplePdf(title, ['Plik produktu z seeda QA.']);
  await addProductFile(ctx, id, {
    fileId: await upload(ctx, services, 'product', `${slug}.pdf`, pdf),
  });
  if (status === 'active') await setProductStatus(ctx, id, 'active');
  const { cover, archived } = productSpec(slug);
  if (cover) {
    const image = await upload(
      ctx,
      services,
      'image',
      `${slug}.png`,
      samplePng(120, 90, [79, 70, 229]),
    );
    await setProductCover(ctx, services.events, id, image);
  }
  if (archived) await archiveProduct(ctx, id, now);
  return id;
}

async function products(ctx: TenantContext, services: CatalogServices, habits: string, now: Date) {
  const ebook = await fileProduct(ctx, services, 'ebook-nawyki', now);
  await fileProduct(ctx, services, 'checklista-poranna', now);
  await fileProduct(ctx, services, 'kalendarz-2026', now);
  await fileProduct(ctx, services, 'warsztat-promocja', now);
  await fileProduct(ctx, services, 'poradnik-archiwum', now);
  await newProduct(ctx, services.usage, 'audiobook-szkic', now);
  const bundle = await newProduct(ctx, services.usage, 'pakiet-nawyki', now);
  await setBundleItems(ctx, bundle, [
    { kind: 'course', refId: habits },
    { kind: 'product', refId: ebook },
  ]);
  await setProductStatus(ctx, bundle, 'active');
  return { ebook };
}

function coupons(habits: string, now: Date): (NewCouponInput & { end?: true })[] {
  return [
    {
      code: 'JESIEN20',
      kind: 'percent',
      value: 20,
      appliesTo: 'items',
      items: [{ kind: 'course', refId: habits }],
      startsAt: now,
      usesMax: 10,
      perPerson: 1,
    },
    {
      code: 'KWOTA50',
      kind: 'amount',
      value: 5_000,
      currency: 'PLN',
      appliesTo: 'courses',
      startsAt: now,
      minimumAmount: 20_000,
    },
    {
      code: 'VIP100',
      kind: 'percent',
      value: 100,
      appliesTo: 'all',
      emails: ['ewa@example.com'],
      startsAt: now,
      usesMax: 5,
    },
    {
      code: 'EBOOK10',
      kind: 'amount',
      value: 1_000,
      currency: 'PLN',
      appliesTo: 'products',
      startsAt: now,
    },
    { code: 'ZIMA15', kind: 'percent', value: 15, appliesTo: 'all', startsAt: daysFrom(now, 30) },
    {
      code: 'STARY10',
      kind: 'percent',
      value: 10,
      appliesTo: 'all',
      startsAt: daysFrom(now, -30),
      end: true,
    },
  ];
}

/** Creates Akademia Anny's QA catalog; the caller checks first that it is not there yet. */
export async function seedAkademiaCatalog(
  ctx: TenantContext,
  services: CatalogServices,
  people: CatalogPeople,
  now: Date,
): Promise<void> {
  const { habits, morning, group } = await courses(ctx, services, now);
  const { ebook } = await products(ctx, services, habits.id, now);
  await saveOffers(ctx, { kind: 'course', id: habits.id }, [
    { kind: 'product', id: ebook, amount: 2_900, description: 'E-book do kursu, taniej o 20 zł' },
    { kind: 'course', id: morning, amount: 5_900 },
  ]);
  for (const { end, ...coupon } of coupons(habits.id, now)) {
    const created = await createCouponForPlatform(ctx, coupon, now);
    if (end) await endCoupon(ctx, created.id, now);
  }

  const enrol = (courseId: string, userId: string, accessUntil: Date | null = null) =>
    enrolStudent(ctx, services.events, { courseId, userId, accessUntil, welcome: false, now });
  await enrol(habits.id, people.tomasz);
  await enrol(group, people.tomasz, daysFrom(now, 30));
  await enrol(morning, people.ewa);
  for (const lessonId of [habits.welcome, habits.materials]) {
    await completeLesson(ctx, services.events, {
      userId: people.tomasz,
      courseId: habits.id,
      lessonId,
      timeZone: TIME_ZONE,
      now,
    });
  }
  await addComment(ctx, {
    courseId: habits.id,
    lessonId: habits.welcome,
    userId: people.tomasz,
    body: 'Super początek! Czy lekcje wideo mają napisy?',
    now,
  });
  await grantProductAccess(ctx, services.events, { productId: ebook, userId: people.ola }, now);

  const home = await createPage(ctx, services.usage, {
    name: 'Strona główna',
    path: '/',
    template: 'about',
    language: 'pl',
  });
  await publishPage(ctx, home);
  await createPage(ctx, services.usage, {
    name: 'Nawyki w 30 dni: oferta',
    path: '/nawyki',
    template: 'sales',
    language: 'pl',
  });
  await saveSeller(ctx, QA.seller);
}
