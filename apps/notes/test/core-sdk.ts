import { createFakeCore, fakeShellHooks, type FakeCore } from '@sandook/core/testing';
import type { FileInfo, Hit, Query, Sdk, Write } from '@sandook/sdk';
import { NOTES_COLLECTION, VIEW_COLLECTION } from '../src/types';

export type PickedFile = { kind: 'upload'; file: File } | { kind: 'stored'; fileId: string };

export interface NotesTestEnv {
  core: FakeCore;
  sdk: Sdk;
  /** Opens a second SDK view over the same fake core (simulates another tab). */
  secondTabSdk: () => Promise<Sdk>;
  exportedFiles: { name: string; data: Blob }[];
  setPickedFiles: (files: PickedFile[]) => void;
  getCurrentRoute: () => string;
}

const mapCollection = (collection: string): string => {
  if (collection === NOTES_COLLECTION) return 'drafts';
  if (collection === VIEW_COLLECTION) return 'counters';
  return collection;
};

function wrapSdk(raw: Sdk): Sdk {
  return {
    records: {
      get: (collection, id) => raw.records.get(mapCollection(collection), id),
      list: (collection, query?: Query) => raw.records.list(mapCollection(collection), query),
      put: (collection, id, data, options) =>
        raw.records.put(mapCollection(collection), id, data, options),
      update: (collection, id, fields) => raw.records.update(mapCollection(collection), id, fields),
      delete: (collection, id, options) =>
        raw.records.delete(mapCollection(collection), id, options),
      batch: (writes: Write[]) =>
        raw.records.batch(
          writes.map((w) => ({ ...w, collection: mapCollection(w.collection) }) as Write),
        ),
      versions: (collection, id) => raw.records.versions(mapCollection(collection), id),
      watch: (collection, fn) => raw.records.watch(mapCollection(collection), fn),
    },
    files: raw.files,
    actions: raw.actions,
    search: {
      query: async (text, options): Promise<Hit[]> => {
        const hits = await raw.search.query(text, options);
        return hits
          .filter((hit) => hit.route.startsWith('/draft/'))
          .map((hit) => ({
            ...hit,
            app: 'notes',
            route: hit.route.replace(/^\/draft\//, '/note/'),
          }));
      },
    },
    route: raw.route,
    theme: raw.theme,
    net: raw.net,
    ai: raw.ai,
  };
}

/**
 * Wraps the in-memory core from `@sandook/core/testing` so Notes tests exercise the real
 * `keep-both` merge/base/version/stale engine and file access tracking without duplicating it.
 */
export async function createNotesTestEnv(options?: {
  initialRoute?: string;
  initialFiles?: FileInfo[];
}): Promise<NotesTestEnv> {
  const exportedFiles: { name: string; data: Blob }[] = [];
  let pickedFiles: PickedFile[] = [];
  let route = options?.initialRoute ?? '/';
  const routeWatchers = new Set<(path: string) => void>();

  const shell = fakeShellHooks();
  shell.pickFiles = async () => pickedFiles;
  shell.saveFile = async (file) => {
    exportedFiles.push(file);
  };
  shell.route = {
    current: () => route,
    go: (_app, path) => {
      route = path;
      routeWatchers.forEach((fn) => fn(path));
    },
    watch: (_app, fn) => {
      routeWatchers.add(fn);
      return () => void routeWatchers.delete(fn);
    },
  };

  const core = createFakeCore({}, shell);
  // Seed the sample store cleanly with zero initial notes by removing journal's seeded entries.
  const raw = await core.apps.sdk('journal');
  const sdk = wrapSdk(raw);

  // Use a separate second tab route watcher over the same core.
  const secondTabSdk = async () => wrapSdk(await core.apps.sdk('journal'));

  return {
    core,
    sdk,
    secondTabSdk,
    exportedFiles,
    setPickedFiles: (files) => {
      pickedFiles = files;
    },
    getCurrentRoute: () => route,
  };
}
