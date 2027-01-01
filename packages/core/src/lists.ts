// The lists behind Core.conflicts(), Core.held() and Core.search().
import type { Collection, Hit } from '@sandook/sdk';
import type { Context } from './context.js';
import { CORE_APP, DEVICES } from './core-data.js';
import type { Conflict, HeldRecord, RecordRef } from './core.js';
import { own, type JsonObject } from './json.js';
import { view } from './merge/view.js';
import { TOP } from './records/db.js';
import { readable } from './records/write.js';

const SNIPPET = 120;

function ref(context: Context, { app, collection, id }: Omit<RecordRef, 'appName'>): RecordRef {
  return { app, appName: context.apps.get(app)?.name ?? app, collection, id };
}

function collectionOf(context: Context, app: string, collection: string): Collection | undefined {
  const registration = context.apps.get(app);
  return registration && own(registration.collections, collection);
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return Array.isArray(value) ? value.map(textOf).join(' ') : '';
}

const routeTo = (route: string, id: string) => route.replace('{id}', () => encodeURIComponent(id));

export async function conflicts(context: Context): Promise<Conflict[]> {
  const rows = await context.db.records.where('conflict').equals(1).toArray();
  return rows.flatMap((row): Conflict[] => {
    const shown = view(row.state);
    if (!shown || row.state.merge !== 'keep-both') return [];
    const search = collectionOf(context, row.app, row.collection)?.search;
    const title = search ? textOf(own(shown.data, search.title)) : '';
    return [
      {
        ...ref(context, row),
        title: title || row.id,
        ...(search && { route: routeTo(search.route, row.id) }),
        versions: row.state.versions.length,
      },
    ];
  });
}

export async function held(context: Context): Promise<HeldRecord[]> {
  const rows = await context.db.held.toArray();
  const names = new Map<string, string>();
  await context.db.records
    .where('[app+collection+id]')
    .between([CORE_APP, DEVICES], [CORE_APP, DEVICES, TOP])
    .each(({ id, state }) => {
      const name = view(state)?.data.name;
      if (typeof name === 'string') names.set(id, name);
    });
  return rows.map(({ reason, ...row }) => {
    const deviceName = reason.kind === 'clock-ahead' ? names.get(reason.deviceId) : undefined;
    return { ...ref(context, row), reason: { ...reason, ...(deviceName && { deviceName }) } };
  });
}

/** Plain, case-insensitive text matching over the fields a manifest declares. */
export async function search(
  context: Context,
  text: string,
  options: { app?: string; limit?: number } = {},
): Promise<Hit[]> {
  const wanted = String(text).trim().toLowerCase();
  if (!wanted) return [];
  const hits: (Hit & { updatedAt: number })[] = [];

  for (const [app, registration] of context.apps) {
    if (options.app !== undefined && app !== options.app) continue;
    for (const [collection, spec] of Object.entries(registration.collections)) {
      const declared = spec.search;
      if (!declared) continue;
      await context.db.records
        .where('keys')
        .between([app, collection, ''], [app, collection, '', TOP])
        .each((row) => {
          const shown = readable(row.state, spec) ? view(row.state) : undefined;
          if (!shown) return;
          const hit = match(shown.data, declared, wanted);
          if (!hit) return;
          const route = routeTo(declared.route, row.id);
          hits.push({ ...hit, app, route, updatedAt: shown.updatedAt });
        });
    }
  }
  return hits
    .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
    .slice(0, options.limit)
    .map(({ title, snippet, app, route, score }) => ({ title, snippet, app, route, score }));
}

function match(data: JsonObject, declared: NonNullable<Collection['search']>, wanted: string) {
  const title = textOf(own(data, declared.title));
  const body = (declared.text ?? []).map((field) => textOf(own(data, field))).join(' ');
  const inTitle = title.toLowerCase().includes(wanted);
  const at = body.toLowerCase().indexOf(wanted);
  if (!inTitle && at < 0) return undefined;
  const start = Math.max(0, at - SNIPPET / 4);
  return { title, snippet: body.slice(start, start + SNIPPET), score: inTitle ? 2 : 1 };
}
