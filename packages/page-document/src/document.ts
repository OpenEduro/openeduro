import { z } from 'zod';
import {
  CONTAINER_TAGS,
  HEADING_LEVELS,
  LINK_RELS,
  MAX_DEFINITIONS,
  TABLE_LIMITS,
} from './content';
import { CLASS_ID, CLASS_LIMITS } from './styles/classes';
import { CUSTOM_CSS_LIMITS } from './styles/custom-css';
import { DEVICES, STATES } from './styles/devices';
import { BLOCK_ID, walkBlocks } from './walk';

/**
 * A page's document checked when it is saved (PLAN 4, ADR 0019 and 0027): known block types only (own properties of
 * the list, never `constructor`), slots that are lists, ids fit for a selector and used once, values of the right
 * kind, and limits on the page's size. The render checks every value again, so this keeps broken or crafted pages
 * from being stored; it does not decide what the page shows.
 *
 * Unknown props are dropped. Style values are kept as they are, known or not (ADR 0020): the stylesheet is compiled
 * from checked values only, whatever is stored.
 */

export const DOCUMENT_LIMITS = {
  /** The page as JSON in UTF-8, as it travels to the server and is stored. */
  bytes: 1_000_000,
  blocks: 2000,
  /** Blocks nested in blocks: a top-level block is at depth 1. */
  depth: 12,
  /** Other courses and products its offers show: every visit reads each of them (ADR 0043). */
  offers: 12,
  problems: 20,
} as const;

/** Text limits for storage; the render cuts shorter where it has its own limits. */
const SHORT_TEXT = 2000;
const RICH_TEXT = 100_000;
const HREF = 2048;
const ICON_NAME = 64;
const IMAGE_SIDE = 20_000;
const TITLE = 200;
const DESCRIPTION = 1000;

/** Style property names: letters and digits, so never `__proto__`. */
const STYLE_KEY = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnly = (value: unknown, keys: readonly string[], inner: (value: unknown) => boolean) =>
  isRecord(value) &&
  Object.entries(value).every(([key, item]) => keys.includes(key) && inner(item));

/** Devices of states of named values; the values themselves are kept unchecked. */
const isStylesShape = (value: unknown): boolean =>
  hasOnly(value, DEVICES, (states) =>
    hasOnly(
      states,
      STATES,
      (declarations) =>
        isRecord(declarations) && Object.keys(declarations).every((name) => STYLE_KEY.test(name)),
    ),
  );

const text = (max: number) => z.string().max(max);
const stylesSchema = z.unknown().refine(isStylesShape);

/** An image stored by the files module, with its size in pixels. */
const imageSchema = z.object({
  fileId: z.guid(),
  width: z.int().min(1).max(IMAGE_SIDE),
  height: z.int().min(1).max(IMAGE_SIDE),
});
export type ImageRef = z.infer<typeof imageSchema>;

const styled = {
  styles: stylesSchema.optional(),
  classes: z.array(z.string().regex(CLASS_ID)).max(CLASS_LIMITS.perBlock).optional(),
  // Twice the sanitizer's limits: a text past them is saved and reported under its field, never written.
  css: z.partialRecord(z.enum(DEVICES), text(CUSTOM_CSS_LIMITS.blockLength * 2)).optional(),
};

const block = (props: z.ZodRawShape, slots: readonly string[] = []) => ({
  schema: z.object({ ...styled, ...props }),
  slots,
});

/** Another course or product an offer shows, as `course:<id>` or `product:<id>`; empty for the page's own (ADR 0043). */
const OFFERED_ITEM =
  /^(?:course|product):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const BLOCKS = {
  Container: block({ tag: z.enum(CONTAINER_TAGS).optional(), label: text(SHORT_TEXT).optional() }, [
    'items',
  ]),
  Heading: block({ text: text(SHORT_TEXT).optional(), level: z.enum(HEADING_LEVELS).optional() }),
  Text: block({ text: text(RICH_TEXT).optional() }),
  Quote: block({ quote: text(RICH_TEXT).optional(), source: text(SHORT_TEXT).optional() }),
  DefinitionList: block({
    items: z
      .array(z.object({ term: text(SHORT_TEXT), description: text(SHORT_TEXT) }))
      .max(MAX_DEFINITIONS)
      .optional(),
  }),
  Divider: block({}),
  Table: block({
    caption: text(SHORT_TEXT).optional(),
    headerRow: z.boolean().optional(),
    headerColumn: z.boolean().optional(),
    rows: z
      .array(
        z.object({
          cells: z.array(z.object({ text: text(SHORT_TEXT) })).max(TABLE_LIMITS.columns),
        }),
      )
      .max(TABLE_LIMITS.rows)
      .optional(),
  }),
  Details: block({ summary: text(SHORT_TEXT).optional(), open: z.boolean().optional() }, ['items']),
  Icon: block({ icon: text(ICON_NAME).optional(), label: text(SHORT_TEXT).optional() }),
  Button: block({
    label: text(SHORT_TEXT).optional(),
    href: text(HREF).optional(),
    newTab: z.boolean().optional(),
    rel: z.array(z.enum(LINK_RELS)).max(LINK_RELS.length).optional(),
  }),
  Image: block({
    image: imageSchema.nullable().optional(),
    alt: text(SHORT_TEXT).optional(),
    decorative: z.boolean().optional(),
  }),
  // The price and purchase, and the program, of what the page sells: read when the page is shown (ADR 0043).
  Offer: block({
    item: z.union([z.literal(''), z.string().regex(OFFERED_ITEM)]).optional(),
    label: text(SHORT_TEXT).optional(),
  }),
  Program: block({}),
  // The form that gives the page's free product (ADR 0044).
  SignUp: block({ label: text(SHORT_TEXT).optional() }),
} as const;

export type BlockType = keyof typeof BLOCKS;
export const BLOCK_TYPES = Object.keys(BLOCKS) as BlockType[];

const rootSchema = z.object({
  title: text(TITLE).optional(),
  description: text(DESCRIPTION).optional(),
  classes: z
    .array(
      z.object({
        id: z.string().regex(CLASS_ID),
        name: text(CLASS_LIMITS.name),
        styles: stylesSchema.optional(),
      }),
    )
    .max(CLASS_LIMITS.classes)
    .optional(),
  css: text(CUSTOM_CSS_LIMITS.pageLength * 2).optional(),
  /** The image shown when the page is shared (Open Graph). */
  ogImage: imageSchema.nullable().optional(),
  /** Keeps the page out of search engines. */
  noindex: z.boolean().optional(),
});
export type RootSettings = z.infer<typeof rootSchema>;

/** A block a theme brings (ADR 0040): its props' schema; it holds no blocks and no images. */
export type ExtraBlocks = Readonly<Record<`${string}_${string}`, z.ZodRawShape>>;

export interface DocumentBlock {
  type: BlockType | keyof ExtraBlocks;
  props: { id: string } & Record<string, unknown>;
}

/** A checked page: what the pages module stores and publishes. */
export interface PageDocument {
  root: { props: RootSettings };
  content: DocumentBlock[];
}

export type DocumentProblemReason =
  | 'not-a-page'
  | 'too-large'
  | 'too-many-blocks'
  | 'too-deep'
  | 'unknown-block'
  | 'invalid-props'
  | 'invalid-id'
  | 'repeated-id';

export interface DocumentProblem {
  /** Where in the page, as dotted keys (`content.0.props.items.1`); empty for the whole page. */
  path: string;
  reason: DocumentProblemReason;
}

export type DocumentCheck =
  { ok: true; document: PageDocument } | { ok: false; problems: DocumentProblem[] };

const refuse = (reason: DocumentProblemReason, path = ''): DocumentCheck => ({
  ok: false,
  problems: [{ path, reason }],
});

const blockOf = (type: string, extra: ExtraBlocks = {}) => {
  if (Object.hasOwn(BLOCKS, type)) return BLOCKS[type as BlockType];
  const shape = Object.hasOwn(extra, type) ? extra[type as keyof ExtraBlocks] : undefined;
  return shape ? block(shape) : undefined;
};

/** The props of a checked block that hold blocks. */
const slotsOf = (type: string): readonly string[] => blockOf(type)?.slots ?? [];

/** The page's size in blocks and depth, read before anything else; stops at the first limit passed. */
function measure(content: readonly unknown[]): 'too-many-blocks' | 'too-deep' | undefined {
  let blocks = 0;
  const visit = (
    list: readonly unknown[],
    depth: number,
  ): 'too-many-blocks' | 'too-deep' | undefined => {
    for (const item of list) {
      blocks += 1;
      if (blocks > DOCUMENT_LIMITS.blocks) return 'too-many-blocks';
      if (depth > DOCUMENT_LIMITS.depth) return 'too-deep';
      if (!isRecord(item) || typeof item.type !== 'string' || !isRecord(item.props)) continue;
      for (const slot of blockOf(item.type)?.slots ?? []) {
        const nested = item.props[slot];
        const found = Array.isArray(nested) ? visit(nested, depth + 1) : undefined;
        if (found) return found;
      }
    }
    return undefined;
  };
  return visit(content, 1);
}

const encoder = new TextEncoder();

/** The page's size as JSON in UTF-8 bytes; undefined for a value JSON cannot hold (a cycle, a BigInt). */
const sizeOf = (raw: unknown): number | undefined => {
  try {
    return encoder.encode(JSON.stringify(raw)).length;
  } catch {
    return undefined;
  }
};

/** Checks a page from the editor or the database; never changes it. `extra` adds the themes' blocks (pages only). */
export function validateDocument(raw: unknown, extra: ExtraBlocks = {}): DocumentCheck {
  if (!isRecord(raw) || !Array.isArray(raw.content)) return refuse('not-a-page');
  if (raw.root !== undefined && !isRecord(raw.root)) return refuse('not-a-page');
  if (raw.zones !== undefined && !(isRecord(raw.zones) && Object.keys(raw.zones).length === 0)) {
    return refuse('not-a-page', 'zones');
  }
  const size = sizeOf(raw);
  if (size === undefined) return refuse('not-a-page');
  if (size > DOCUMENT_LIMITS.bytes) return refuse('too-large');
  const measured = measure(raw.content);
  if (measured) return refuse(measured);

  const problems: DocumentProblem[] = [];
  const report = (path: string, reason: DocumentProblemReason) => {
    if (problems.length < DOCUMENT_LIMITS.problems) problems.push({ path, reason });
  };
  const ids = new Set<string>();

  const checkList = (list: readonly unknown[], path: string): DocumentBlock[] =>
    list.flatMap((item, index) => {
      const checked = checkBlock(item, `${path}.${index}`);
      return checked ? [checked] : [];
    });

  const checkBlock = (item: unknown, path: string): DocumentBlock | undefined => {
    const definition =
      isRecord(item) && typeof item.type === 'string' ? blockOf(item.type, extra) : undefined;
    if (!isRecord(item) || !definition) {
      report(path, 'unknown-block');
      return undefined;
    }
    const { props } = item;
    if (!isRecord(props)) {
      report(path, 'invalid-props');
      return undefined;
    }
    const { id } = props;
    if (typeof id !== 'string' || !BLOCK_ID.test(id)) report(`${path}.props.id`, 'invalid-id');
    else if (ids.has(id)) report(`${path}.props.id`, 'repeated-id');
    else ids.add(id);
    const parsed = definition.schema.safeParse(props);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        report([`${path}.props`, ...issue.path.map(String)].join('.'), 'invalid-props');
      }
    }
    const slots = Object.fromEntries(
      definition.slots.map((slot) => {
        const nested = props[slot] ?? [];
        if (Array.isArray(nested)) return [slot, checkList(nested, `${path}.props.${slot}`)];
        report(`${path}.props.${slot}`, 'invalid-props');
        return [slot, []];
      }),
    );
    return {
      type: item.type as DocumentBlock['type'],
      props: { ...(parsed.data ?? {}), ...slots, id: typeof id === 'string' ? id : '' },
    };
  };

  const rootProps = isRecord(raw.root) ? (raw.root.props ?? {}) : {};
  const root = rootSchema.safeParse(rootProps);
  if (!root.success) {
    for (const issue of root.error.issues) {
      report(['root.props', ...issue.path.map(String)].join('.'), 'invalid-props');
    }
  }
  const content = checkList(raw.content, 'content');
  if (problems.length > 0 || !root.success) return { ok: false, problems };
  const document = { root: { props: root.data }, content };
  if (offeredItems(document).length > DOCUMENT_LIMITS.offers) {
    return refuse('invalid-props', 'content');
  }
  return { ok: true, document };
}

/** The files a page shows: its images and its sharing image, each once, in page order. */
export function documentImages(document: PageDocument): string[] {
  const found = new Set<string>();
  const visit = (list: readonly DocumentBlock[]) => {
    for (const { type, props } of list) {
      const image = type === 'Image' ? imageSchema.safeParse(props.image) : undefined;
      if (image?.success) found.add(image.data.fileId);
      for (const slot of slotsOf(type)) {
        const nested = props[slot];
        if (Array.isArray(nested)) visit(nested as DocumentBlock[]);
      }
    }
  };
  visit(document.content);
  if (document.root.props.ogImage) found.add(document.root.props.ogImage.fileId);
  return [...found];
}

/** The other courses and products the page's offers show (`course:<id>`), each once, in page order (ADR 0043). */
export function offeredItems(document: PageDocument): string[] {
  const found = new Set<string>();
  walkBlocks(document, ({ type, props }) => {
    if (type === 'Offer' && typeof props.item === 'string' && OFFERED_ITEM.test(props.item)) {
      found.add(props.item);
    }
  });
  return [...found];
}

/** Whether the page has the form of a free product (ADR 0044). */
export function hasSignUp(document: PageDocument): boolean {
  let found = false;
  walkBlocks(document, ({ type }) => {
    found ||= type === 'SignUp';
  });
  return found;
}

type Sizes = ReadonlyMap<string, { width: number; height: number }>;

const sized = (image: ImageRef, sizes: Sizes): ImageRef => {
  const size = sizes.get(image.fileId);
  return size ? { fileId: image.fileId, width: size.width, height: size.height } : image;
};

/**
 * A copy of the page whose images and sharing image take their files' sizes, as the files module measured them: the
 * size the editor sent is only what it showed. The page is never changed.
 */
export function withImageSizes(document: PageDocument, sizes: Sizes): PageDocument {
  const mapList = (list: readonly DocumentBlock[]): DocumentBlock[] =>
    list.map(({ type, props }) => {
      const image = type === 'Image' ? imageSchema.safeParse(props.image) : undefined;
      const slots = slotsOf(type).flatMap((slot) => {
        const nested = props[slot];
        return Array.isArray(nested) ? [[slot, mapList(nested as DocumentBlock[])]] : [];
      });
      return {
        type,
        props: {
          ...props,
          ...(image?.success ? { image: sized(image.data, sizes) } : {}),
          ...Object.fromEntries(slots),
        },
      };
    });
  const { ogImage } = document.root.props;
  return {
    root: {
      props: { ...document.root.props, ...(ogImage ? { ogImage: sized(ogImage, sizes) } : {}) },
    },
    content: mapList(document.content),
  };
}
