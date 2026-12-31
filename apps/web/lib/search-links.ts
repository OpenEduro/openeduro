// Where a hit of the panel search leads (ADR 0023): modules return `{ moduleId, kind, id }` and the web app owns
// the routes. A hit without a screen yet gets no link and is left out of the results.

type HitLink = (id: string) => string;

const LINKS = new Map<string, ReadonlyMap<string, HitLink>>([
  ['courses', new Map([['course', (id: string) => `/admin/courses/${encodeURIComponent(id)}`]])],
  [
    'funnels',
    new Map([['funnel', (id: string) => `/admin/funnels/${encodeURIComponent(id)}/edit`]]),
  ],
  ['pages', new Map([['page', (id: string) => `/admin/pages/${encodeURIComponent(id)}/edit`]])],
]);

export function searchHitHref(moduleId: string, hit: { kind: string; id: string }): string | null {
  return LINKS.get(moduleId)?.get(hit.kind)?.(hit.id) ?? null;
}
