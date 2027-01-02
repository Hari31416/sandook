import {
  SdkError,
  type Ai,
  type FileInfo,
  type Json,
  type PutOptions,
  type Query,
  type Rec,
  type Records,
  type Sdk,
  type Write,
} from '@sandook/sdk';
import { clockTime, nextClock } from '../clock.js';
import type { AppInfo, Core, ShellHooks, StoredFile } from '../core.js';
import { watchFiles } from '../files/watch-files.js';
import { createNet } from '../net.js';
import { maxClock, type BothState, type Version } from '../merge/state.js';
import { liveVersions, type LiveVersion } from '../merge/view.js';
import { writeState } from '../merge/write.js';
import { makeBase, readBase } from '../records/base.js';
import type { SampleRecord } from './samples.js';

export interface FakeStore {
  records: SampleRecord[];
  /** `keep-both` records with no version left to show, so a later save lands beside the delete. */
  deleted: Map<string, BothState>;
  files: StoredFile[];
  content: Map<string, Blob>;
  changed(topic: 'records' | 'files'): void;
}

export function fileInfo({ apps: _apps, ...info }: StoredFile): FileInfo {
  return info;
}

/**
 * Enough of an `Sdk` to render an app. No schema check, sync or limits. `keep-both` records keep
 * versions as the real core does, with the same write step.
 */
export function fakeSdk(
  { key: app, manifest }: Pick<AppInfo, 'key' | 'manifest'>,
  store: FakeStore,
  core: Core,
  shell: ShellHooks,
  ai: (app: string) => Ai,
): Sdk {
  const watchers = new Set<{ collection: string; fn: (ids: string[]) => void }>();
  const find = (collection: string, id: string) =>
    store.records.find((r) => r.app === app && r.collection === collection && r.id === id);
  const keepsBoth = (collection: string) =>
    manifest.collections?.[collection]?.merge === 'keep-both';
  const revision = (r: SampleRecord) => String(r.updatedAt);

  /** A record's versions. One from the sample data or written without them gets one version. */
  const state = (r: SampleRecord): BothState => {
    if (r.both) return r.both;
    const clock = nextClock(undefined, r.updatedAt, 'sample');
    const version = { device: 'sample', n: 1, clock, data: r.data };
    return { merge: 'keep-both', schema: 1, versions: [version], seen: { sample: 1 } };
  };
  const show = <T>(
    r: SampleRecord,
    version: { data: unknown; updatedAt: number },
    covered: Version[] | undefined,
  ): Rec<T> => ({
    id: r.id,
    data: structuredClone(version.data) as T,
    updatedAt: version.updatedAt,
    base: makeBase(revision(r), covered),
    conflict: r.both !== undefined && r.both.versions.length > 1,
  });
  const toRec = <T>(r: SampleRecord): Rec<T> => {
    const covered = keepsBoth(r.collection)
      ? liveVersions(state(r).versions).slice(0, 1)
      : undefined;
    return show<T>(r, r, covered);
  };
  const versionRec = <T>(r: SampleRecord, version: LiveVersion, covered: Version[]) =>
    show<T>(r, { data: version.data, updatedAt: clockTime(version.clock) }, covered);
  const notify = (collection: string, ids: string[]) => {
    watchers.forEach((w) => w.collection === collection && w.fn(ids));
    store.changed('records');
  };

  /** Returns the record written, for a put. */
  function apply(write: Write): Rec<unknown> | undefined {
    const { collection, id } = write;
    const stale = write.op === 'put' ? write.stale : undefined;
    if (stale === 'keep-both' && !keepsBoth(collection)) {
      throw new SdkError('invalid', 'only a keep-both collection can keep a stale put');
    }
    if (keepsBoth(collection)) return applyBoth(write);
    const current = find(collection, id);
    if ('base' in write && write.base && write.base !== (current && revision(current))) {
      throw new SdkError('stale');
    }
    if (write.op === 'delete') {
      if (current) store.records.splice(store.records.indexOf(current), 1);
      return undefined;
    }
    if (write.op === 'update' && !current) throw new SdkError('not-found');
    const data =
      write.op === 'update'
        ? { ...current?.data, ...write.fields }
        : (structuredClone(write.data) as Record<string, Json>);
    const next = current ?? { app, collection, id, data, updatedAt: 0 };
    Object.assign(next, { data, updatedAt: Math.max(Date.now(), next.updatedAt + 1) });
    if (!current) store.records.push(next);
    return toRec(next);
  }

  function applyBoth(write: Write): Rec<unknown> | undefined {
    const { collection, id } = write;
    const current = find(collection, id);
    if (write.op === 'update') {
      throw new SdkError('invalid', 'update is refused on keep-both');
    }
    const read = write.base === undefined ? undefined : readBase(write.base, 'keep-both');
    const stale = read ? !current || read.rev !== revision(current) : current !== undefined;
    if (stale && !(write.op === 'put' && write.stale === 'keep-both')) throw new SdkError('stale');
    if (write.op === 'delete' && !current) return undefined;

    const key = JSON.stringify([app, collection, id]);
    const before = current ? state(current) : store.deleted.get(key);
    const updatedAt = Math.max(Date.now(), (current?.updatedAt ?? 0) + 1);
    const n = (before?.seen.fake ?? 0) + 1;
    const next = writeState(
      before,
      write.op === 'delete'
        ? { op: 'delete' }
        : { op: 'put', data: structuredClone(write.data) as Record<string, Json> },
      {
        merge: 'keep-both',
        version: 1,
        schema: {},
        clock: nextClock(before && maxClock(before), updatedAt, 'fake'),
        device: 'fake',
        n,
        covers: read?.covers ?? (stale ? new Set() : undefined),
      },
    ) as BothState;

    const [newest] = liveVersions(next.versions);
    const record = current ?? { app, collection, id, data: {}, updatedAt: 0 };
    if (!newest) {
      store.records.splice(store.records.indexOf(record), 1);
      store.deleted.set(key, next);
      return undefined;
    }
    Object.assign(record, { data: newest.data, updatedAt, both: next });
    if (!current) store.records.push(record);
    store.deleted.delete(key);
    const added = liveVersions(next.versions).find((v) => v.device === 'fake' && v.n === n);
    return added && versionRec(record, added, [added]);
  }

  function write(one: Write) {
    const result = apply(one);
    notify(one.collection, [one.id]);
    return result;
  }

  const records: Records = {
    get: async <T>(collection: string, id: string) => {
      const found = find(collection, id);
      return found && toRec<T>(found);
    },
    // Only `equals`, and in no set order.
    list: async <T>(collection: string, { index, equals }: Query = {}) => ({
      items: store.records
        .filter((r) => r.app === app && r.collection === collection)
        .filter((r) => !index || equals === undefined || r.data[index] === equals)
        .map((r) => toRec<T>(r)),
    }),
    put: async <T>(collection: string, id: string, data: T, options?: PutOptions) =>
      write({ op: 'put', collection, id, data: data as Json, ...options }) as Rec<T>,
    update: async <T>(collection: string, id: string, fields: Partial<T>) => {
      write({ op: 'update', collection, id, fields: fields as Record<string, Json> });
      return toRec<T>(find(collection, id) as SampleRecord);
    },
    delete: async (collection, id, options) => {
      write({ op: 'delete', collection, id, ...options });
    },
    batch: async (writes) => {
      const before = structuredClone(store.records);
      const deleted = new Map(store.deleted);
      try {
        writes.forEach(apply);
      } catch (error) {
        store.records.splice(0, Infinity, ...before);
        store.deleted = deleted;
        throw error;
      }
      writes.forEach((w) => notify(w.collection, [w.id]));
    },
    versions: async <T>(collection: string, id: string) => {
      const found = find(collection, id);
      if (!found) throw new SdkError('not-found');
      if (!keepsBoth(collection)) return { base: revision(found), items: [toRec<T>(found)] };
      const { versions } = state(found);
      const items = liveVersions(versions).map((v) => versionRec<T>(found, v, versions));
      return { base: makeBase(revision(found), versions), items };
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

  const list = async () => mine().map(fileInfo);

  return {
    records,
    files: {
      create: async (data, { name }) => {
        const info = await core.files.add(new File([data], name, { type: data.type }));
        store.files.find((f) => f.id === info.id)?.apps.push(app);
        store.changed('files');
        return info;
      },
      info: async (id) => {
        const found = mine().find((f) => f.id === id);
        return found && fileInfo(found);
      },
      read: async (id) => core.files.read(reach(id).id),
      list,
      watch: (fn) =>
        watchFiles(list, (changed) => core.watch((topic) => topic === 'files' && changed()), fn),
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
        store.changed('files');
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
    net: createNet({ allowed: () => manifest.network }),
    ai: ai(app),
  };
}
