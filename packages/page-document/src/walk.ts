/**
 * Walks the blocks of a stored page (PLAN 1.10, ADR 0020 and 0022): the page's content and every list inside a
 * block's props (slots), depth first, in page order. A stored page is untrusted, so the walk stops after 2000
 * blocks, 20,000 list items of any kind (table rows too) and 32 levels. A page past them is never saved (ADR 0019).
 */
export interface Block {
  type: string;
  props: Record<string, unknown>;
}

const MAX_BLOCKS = 2000;
const MAX_ITEMS = 20_000;
const MAX_DEPTH = 32;

/** Block ids go into a selector and a namespace, so only these characters are allowed. */
export const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A copy of the page with every block's props replaced by what `map` gives, nested blocks included; other lists in
 * props (table rows) stay as they are. What is past the limits is left out, and so are Puck's legacy zones: the
 * builder uses slots only. The page is never changed.
 */
export function mapBlocks(
  data: unknown,
  map: (block: Block) => Record<string, unknown>,
): Record<string, unknown> {
  let blocks = 0;
  let items = 0;
  const mapList = (list: readonly unknown[], depth: number): unknown[] => {
    const result: unknown[] = [];
    for (const item of list) {
      if (blocks >= MAX_BLOCKS || items >= MAX_ITEMS) break;
      items += 1;
      if (!isRecord(item) || typeof item.type !== 'string' || !isRecord(item.props)) {
        result.push(item);
        continue;
      }
      blocks += 1;
      const props = map({ type: item.type, props: item.props });
      result.push({ ...item, props: mapProps(props, depth) });
    }
    return result;
  };
  const mapProps = (props: Record<string, unknown>, depth: number) =>
    Object.fromEntries(
      Object.entries(props).map(([name, value]) => [
        name,
        Array.isArray(value) ? (depth < MAX_DEPTH ? mapList(value, depth + 1) : []) : value,
      ]),
    );
  if (!isRecord(data)) return { content: [] };
  const page = Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'zones'));
  return { ...page, content: Array.isArray(data.content) ? mapList(data.content, 0) : [] };
}

/** Visits every block of the page within the limits, in page order. */
export function walkBlocks(data: unknown, visit: (block: Block) => void): void {
  mapBlocks(data, (block) => {
    visit(block);
    return block.props;
  });
}
