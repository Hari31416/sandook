// The SDK's `Files` and the shell's `Core['files']`.
//
// Two Web Locks order the work across tabs. `meta` is held for every change to file records, and
// from storing content until a record refers to it. `blobs` is shared by long readers and held
// alone to delete content.
import { SdkError, type FileInfo, type Files, type Records } from '@sandook/sdk';
import { CORE_APP, FILES } from '../core-data.js';
import type { Core, ShellHooks, StoredFile } from '../core.js';
import { guard } from '../errors.js';
import type { FieldsState, State } from '../merge/state.js';
import type { RecordStore } from '../store.js';
import { chunksOf, type ContentStore } from './content.js';
import { cleanMime, cleanName } from './names.js';
import type { PartialStore } from './partial.js';
import { ACCESS, allFiles, fileInfo, oneFile, stateRecord, type FileRecord } from './records.js';

const MAX_PLUGIN_FILE = 200 * 1024 * 1024;

type Fields = FieldsState['fields'];

/** A plugin is known by its manifest URL, and an internal ID cannot hold ":". */
export const isPlugin = (app: string): boolean => app.includes(':');

export interface FileLocks {
  meta<T>(run: () => Promise<T>): Promise<T>;
  /** Content cannot be deleted while this runs. */
  reading<T>(run: () => Promise<T>): Promise<T>;
  deleting<T>(run: () => Promise<T>): Promise<T>;
}

export function fileLocks(locks: LockManager, prefix: string): FileLocks {
  const request = <T>(name: string, mode: LockMode, run: () => Promise<T>) =>
    locks.request(`${prefix}:${name}`, { mode }, run) as Promise<T>;
  return {
    meta: (run) => request('meta', 'exclusive', run),
    reading: (run) => request('blobs', 'shared', run),
    deleting: (run) => request('blobs', 'exclusive', run),
  };
}

export interface FilesOptions {
  store: RecordStore;
  content: ContentStore;
  partial?: PartialStore;
  locks: FileLocks;
  shell: Pick<ShellHooks, 'pickFiles' | 'saveFile'>;
  now?: () => number;
}

export interface FilesModule {
  /** All but `watch`, which also needs the topics. */
  bound(app: string): Omit<Files, 'watch'>;
  core: Core['files'];
  /** For files an action delivers or returns. */
  grant(app: string, ids: string[]): Promise<void>;
  /** For "clear data" and for removing an app with its data. */
  clearApp(app: string): Promise<void>;
  /** Ends an app's access on every device that syncs. */
  removeApp(app: string): Promise<void>;
  /** For a plugin that moved to another URL. */
  moveApp(from: string, to: string): Promise<void>;
  /** Bytes of the files one app can reach, from the records alone. */
  appBytes(app: string): Promise<number>;
  /** Bytes here per app, and bytes that deleting every unused file would free. */
  usage(): Promise<{ apps: Map<string, number>; unused: number; content: number }>;
  /** Deletes content no record refers to, and leftovers of crashed tabs. */
  collectGarbage(): Promise<void>;
}

export function createFiles({
  store,
  content,
  partial,
  locks,
  shell,
  now = Date.now,
}: FilesOptions): FilesModule {
  const records: Records = store.coreRecords;

  const info = async (file: FileRecord) => fileInfo(file, await content.get(file.hash));
  const stored = async (file: FileRecord): Promise<StoredFile> => ({
    ...(await info(file)),
    apps: file.apps,
  });
  const list = async () => Promise.all((await allFiles(records)).map(stored));

  async function live(id: string): Promise<FileRecord> {
    const found = await oneFile(records, id);
    if (!found) throw new SdkError('not-found');
    return found;
  }
  async function reach(app: string, id: string): Promise<FileRecord> {
    const found = await live(id);
    if (!found.apps.includes(app)) throw new SdkError('not-found');
    return found;
  }
  async function blob(file: FileRecord): Promise<Blob> {
    const found = await content.get(file.hash);
    if (!found) throw new SdkError('not-here', 'this file is not on this device yet');
    // A slice drops the name of the stored file, which is the hash.
    return found.slice(0, found.size, file.mime);
  }

  async function add(data: Blob, name: unknown, apps: string[]): Promise<FileInfo> {
    if (!(data instanceof Blob)) throw new SdkError('invalid', 'a file must be a Blob');
    const staged = await content.stage(chunksOf(data));
    try {
      const id = crypto.randomUUID();
      const record = {
        name: cleanName(name),
        mime: cleanMime(data.type),
        size: staged.size,
        hash: staged.hash,
        createdAt: now(),
        ...Object.fromEntries(apps.map((app) => [ACCESS + app, true])),
      };
      await locks.meta(async () => {
        await staged.commit();
        await records.put(FILES, id, record);
      });
      const { mime, size, createdAt } = record;
      return { id, name: record.name, mime, size, createdAt, here: true };
    } finally {
      await staged.discard();
    }
  }

  const setAccess = (id: string, app: string, allowed: boolean) =>
    records.update(FILES, id, { [ACCESS + app]: allowed });

  async function updateAll(ids: string[], fields: Record<string, boolean>): Promise<void> {
    for (let at = 0; at < ids.length; at += 1000) {
      await records.batch(
        ids.slice(at, at + 1000).map((id) => ({ op: 'update', collection: FILES, id, fields })),
      );
    }
  }

  async function grant(app: string, ids: string[]): Promise<void> {
    await locks.meta(async () => {
      for (const id of ids) await live(id);
      for (const id of ids) await setAccess(id, app, true);
    });
  }

  /** Rewrites access fields in place, keeping clocks: this is local, like clearing records. */
  async function editAccess(edit: (fields: Fields) => Fields): Promise<void> {
    await locks.meta(() =>
      store.editStates(CORE_APP, FILES, (state: State) => {
        if (state.merge !== 'latest-per-field') return state;
        return { ...state, fields: edit(state.fields) };
      }),
    );
  }

  async function collectGarbage(): Promise<void> {
    await content.cleanUp();
    await locks.deleting(() =>
      locks.meta(async () => {
        // Held states and other versions refer to content too.
        const states = await store.exportStates(CORE_APP);
        const used = new Set(states.map((state) => stateRecord(state)?.hash));
        for (const hash of (await partial?.list()) ?? []) {
          if (!used.has(hash)) await partial?.discard(hash);
        }
        const garbage = (await content.list()).filter(({ hash }) => !used.has(hash));
        if (garbage.length === 0) return;
        // Or a power cut could bring back records whose content is gone.
        await store.flush();
        for (const { hash } of garbage) await content.delete(hash);
      }),
    );
  }

  return {
    grant: (app, ids) => guard(() => grant(app, ids)),
    collectGarbage: () => guard(collectGarbage),

    bound: (app) => ({
      create: (data, options) =>
        guard(async () => {
          if (isPlugin(app) && data instanceof Blob && data.size > MAX_PLUGIN_FILE) {
            throw new SdkError('quota', 'a file is at most 200 MB');
          }
          if (data instanceof Blob) await store.checkGrowth(app, data.size);
          return add(data, options?.name, [app]);
        }),
      info: (id) =>
        guard(async () => {
          const found = await oneFile(records, id);
          return found?.apps.includes(app) ? info(found) : undefined;
        }),
      read: (id) => guard(async () => blob(await reach(app, id))),
      list: () =>
        guard(async () => {
          const mine = (await allFiles(records)).filter((file) => file.apps.includes(app));
          return Promise.all(mine.map(info));
        }),
      remove: (id) =>
        guard(() =>
          locks.meta(async () => {
            await reach(app, id);
            await setAccess(id, app, false);
          }),
        ),
      pick: (options) =>
        guard(async () => {
          const multiple = options?.multiple === true;
          const accept = options?.accept;
          const picked = await shell.pickFiles({ app, multiple, ...(accept && { accept }) });
          const infos: FileInfo[] = [];
          for (const choice of multiple ? picked : picked.slice(0, 1)) {
            if (choice.kind === 'upload') {
              infos.push(await add(choice.file, choice.file.name, [app]));
            } else {
              await grant(app, [choice.fileId]);
              infos.push(await info(await live(choice.fileId)));
            }
          }
          return infos;
        }),
      export: (id) =>
        guard(async () => {
          const file = await reach(app, id);
          await shell.saveFile({ name: file.name, data: await blob(file) });
        }),
    }),

    core: {
      list: () => guard(list),
      unused: () => guard(async () => (await list()).filter((file) => file.apps.length === 0)),
      add: (file) => guard(() => add(file, file.name, [])),
      read: (id) => guard(async () => blob(await live(id))),
      deleteUnused: (ids) =>
        guard(async () => {
          await locks.meta(async () => {
            for (const id of ids) {
              if ((await live(id)).apps.length > 0) {
                throw new SdkError('denied', 'an app is still using one of these files');
              }
            }
            await updateAll([...new Set(ids)], { erased: true });
          });
          await collectGarbage();
        }),
    },

    clearApp: (app) =>
      guard(() =>
        // Explicit removals stay. Grants are forgotten, as the app's records are.
        editAccess((fields) =>
          Object.fromEntries(
            Object.entries(fields).filter(
              ([name, field]) => name !== ACCESS + app || field.value !== true,
            ),
          ),
        ),
      ),
    removeApp: (app) =>
      guard(() =>
        locks.meta(async () => {
          const mine = (await allFiles(records)).filter((file) => file.apps.includes(app));
          await updateAll(
            mine.map(({ id }) => id),
            { [ACCESS + app]: false },
          );
        }),
      ),
    moveApp: (from, to) =>
      guard(() =>
        editAccess((fields) =>
          Object.fromEntries(
            Object.entries(fields).map(([name, field]) => [
              name === ACCESS + from ? ACCESS + to : name,
              field,
            ]),
          ),
        ),
      ),

    appBytes: (app) =>
      guard(async () => {
        const mine = (await allFiles(records)).filter((file) => file.apps.includes(app));
        return mine.reduce((sum, file) => sum + file.size, 0);
      }),

    usage: () =>
      guard(async () => {
        const sizes = new Map((await content.list()).map(({ hash, size }) => [hash, size]));
        const apps = new Map<string, number>();
        const used = new Set<string>();
        const unused = new Set<string>();
        for (const file of await allFiles(records)) {
          const size = sizes.get(file.hash) ?? 0;
          for (const app of file.apps) apps.set(app, (apps.get(app) ?? 0) + size);
          (file.apps.length ? used : unused).add(file.hash);
        }
        const total = (hashes: Iterable<string>) =>
          [...hashes].reduce((sum, hash) => sum + (sizes.get(hash) ?? 0), 0);
        return {
          apps,
          unused: total([...unused].filter((hash) => !used.has(hash))),
          content: total(sizes.keys()),
        };
      }),
  };
}
