import {
  SdkError,
  type FileInfo,
  type Json,
  type Rec,
  type Records,
  type Sdk,
  type Write,
} from '@sandook/sdk';
import type { AppInfo, Core, ShellHooks, StoredFile } from '../core.js';
import type { SampleRecord } from './samples.js';

export interface FakeStore {
  records: SampleRecord[];
  files: StoredFile[];
  content: Map<string, Blob>;
  changed(topic: 'records' | 'files'): void;
}

export function fileInfo({ apps: _apps, ...info }: StoredFile): FileInfo {
  return info;
}

/** Enough of an `Sdk` to render an app. No schema check, merge or limits. */
export function fakeSdk(
  { key: app, manifest }: Pick<AppInfo, 'key' | 'manifest'>,
  store: FakeStore,
  core: Core,
  shell: ShellHooks,
): Sdk {
  const watchers = new Set<{ collection: string; fn: (ids: string[]) => void }>();
  const find = (collection: string, id: string) =>
    store.records.find((r) => r.app === app && r.collection === collection && r.id === id);
  const toRec = <T>(r: SampleRecord): Rec<T> => ({
    id: r.id,
    data: structuredClone(r.data) as T,
    updatedAt: r.updatedAt,
    base: String(r.updatedAt),
    conflict: false,
  });
  const notify = (collection: string, ids: string[]) => {
    watchers.forEach((w) => w.collection === collection && w.fn(ids));
    store.changed('records');
  };

  function apply(write: Write) {
    const { collection, id } = write;
    const current = find(collection, id);
    if (manifest.collections?.[collection]?.merge === 'keep-both' && current) {
      if (write.op === 'update') throw new SdkError('invalid', 'update is refused on keep-both');
      if (!write.base) throw new SdkError('stale');
    }
    if ('base' in write && write.base && write.base !== String(current?.updatedAt)) {
      throw new SdkError('stale');
    }
    if (write.op === 'delete') {
      if (current) store.records.splice(store.records.indexOf(current), 1);
      return;
    }
    if (write.op === 'update' && !current) throw new SdkError('not-found');
    const data =
      write.op === 'update'
        ? { ...current?.data, ...write.fields }
        : (structuredClone(write.data) as Record<string, Json>);
    const updatedAt = Math.max(Date.now(), (current?.updatedAt ?? 0) + 1);
    if (current) Object.assign(current, { data, updatedAt });
    else store.records.push({ app, collection, id, data, updatedAt });
  }

  function write(one: Write) {
    apply(one);
    notify(one.collection, [one.id]);
  }

  const records: Records = {
    get: async <T>(collection: string, id: string) => {
      const found = find(collection, id);
      return found && toRec<T>(found);
    },
    list: async <T>(collection: string) => ({
      items: store.records
        .filter((r) => r.app === app && r.collection === collection)
        .map((r) => toRec<T>(r)),
    }),
    put: async <T>(collection: string, id: string, data: T, options?: { base?: string }) => {
      write({ op: 'put', collection, id, data: data as Json, ...options });
      return toRec<T>(find(collection, id) as SampleRecord);
    },
    update: async <T>(collection: string, id: string, fields: Partial<T>) => {
      write({ op: 'update', collection, id, fields: fields as Record<string, Json> });
      return toRec<T>(find(collection, id) as SampleRecord);
    },
    delete: async (collection, id, options) => write({ op: 'delete', collection, id, ...options }),
    batch: async (writes) => {
      const before = structuredClone(store.records);
      try {
        writes.forEach(apply);
      } catch (error) {
        store.records.splice(0, Infinity, ...before);
        throw error;
      }
      writes.forEach((w) => notify(w.collection, [w.id]));
    },
    versions: async <T>(collection: string, id: string) => {
      const found = find(collection, id);
      if (!found) throw new SdkError('not-found');
      return { base: String(found.updatedAt), items: [toRec<T>(found)] };
    },
    watch: (collection, fn) => {
      const watcher = { collection, fn };
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
  };

  const mine = () => store.files.filter((f) => f.apps.includes(app));
  const reach = (id: string) => {
    const found = mine().find((f) => f.id === id);
    if (!found) throw new SdkError('not-found');
    return found;
  };

  return {
    records,
    files: {
      create: async (data, { name }) => {
        const info = await core.files.add(new File([data], name, { type: data.type }));
        store.files.find((f) => f.id === info.id)?.apps.push(app);
        return info;
      },
      info: async (id) => {
        const found = mine().find((f) => f.id === id);
        return found && fileInfo(found);
      },
      read: async (id) => core.files.read(reach(id).id),
      list: async () => mine().map(fileInfo),
      remove: async (id) => {
        const found = reach(id);
        found.apps.splice(found.apps.indexOf(app), 1);
        store.changed('files');
      },
      pick: async ({ accept, multiple = false } = {}) => {
        const picked = await shell.pickFiles({ app, multiple, ...(accept && { accept }) });
        const infos: FileInfo[] = [];
        for (const choice of picked) {
          const id =
            choice.kind === 'stored' ? choice.fileId : (await core.files.add(choice.file)).id;
          const found = store.files.find((f) => f.id === id);
          if (!found) throw new SdkError('not-found');
          if (!found.apps.includes(app)) found.apps.push(app);
          infos.push(fileInfo(found));
        }
        return infos;
      },
      export: async (id) => {
        const { name } = reach(id);
        await shell.saveFile({ name, data: await core.files.read(id) });
      },
    },
    actions: {
      send: async (items) => {
        for (const item of items) if (item.kind === 'file') reach(item.fileId);
        const choices = await core.actions.matching(items.map((item) => item.mime));
        const chosen = await shell.chooseAction({ from: app, items, choices });
        return chosen && core.actions.run(chosen.choice, items, chosen);
      },
    },
    search: {
      query: async (text, options) => {
        if (options?.all && !manifest.permissions?.includes('search.all')) {
          throw new SdkError('denied');
        }
        const hits = await core.search(text);
        return hits.filter((hit) => options?.all || hit.app === app).slice(0, options?.limit);
      },
    },
    route: {
      current: async () => shell.route.current(app),
      go: async (path) => shell.route.go(app, path),
      watch: (fn) => shell.route.watch(app, fn),
    },
    theme: shell.theme,
  };
}
