// The files of models, apart from the files of apps. They are never in a backup or a sync.
//
// `local` holds one row per model. A download first writes down which files it will fetch, so that
// cleaning up, in this tab or another, leaves them alone.
import type { ModelFile, ModelSpec, ModelTask } from '@sandook/ai/models';
import { SdkError } from '@sandook/sdk';
import type { Core, CoreTopic, ModelState } from '../core.js';
import { guard } from '../errors.js';
import type { ContentStore } from '../files/content.js';
import type { Fetch } from '../plugins/download.js';
import type { CoreDb } from '../records/db.js';
import { fetchModelFile } from './fetch-model-file.js';

interface Kept {
  /** The hashes of each part that was downloaded, as they were pinned then. */
  parts: Record<string, string[]>;
  /** The hashes of a download that has not finished. */
  claimed: string[];
  /** The licence text the user agreed to. */
  accepted?: string;
}

/** A model that can run. */
export interface ReadyModel {
  id: string;
  name: string;
  /** Changes with its files. */
  key: string;
  files(): Promise<Map<string, Blob>>;
}

export interface ModelStoreOptions {
  specs: readonly ModelSpec[];
  db: CoreDb;
  content: ContentStore;
  locks: LockManager;
  /** Names the locks. */
  name: string;
  fetch?: Fetch | undefined;
  /** Something changed that other tabs show too. */
  changed(...topics: CoreTopic[]): void;
  /** What is in memory in this tab. */
  loaded(): string | undefined;
  /** Fetches the code that runs models, so that it is here when the network is not. */
  prepare(): Promise<unknown>;
  /** Its files are about to go. */
  unload(model: string): void;
}

export interface ModelStore {
  core: Core['models'];
  /** The model for a task, if one can run. */
  chosen(task: ModelTask): Promise<ReadyModel | undefined>;
  bytes(): Promise<number>;
  /** Deletes files that no model needs, and leftovers of closed tabs. */
  collectGarbage(): Promise<void>;
}

const rowKey = (id: string) => `model:${id}`;
const taskKey = (task: ModelTask) => `task:${task}`;
const hashes = (files: ModelFile[]) => files.map(({ sha256 }) => sha256);
const keptHashes = ({ parts, claimed }: Kept) => [...Object.values(parts).flat(), ...claimed];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function createModelStore(options: ModelStoreOptions): ModelStore {
  const { specs, db, content, locks, name, changed } = options;
  const fetcher: Fetch = options.fetch ?? ((url, init) => fetch(url, init));
  const lockName = (id: string) => `${name}:model:${id}`;
  /** Held to claim files and to delete those nobody claims. */
  const filesLock = <T>(run: () => Promise<T>) =>
    locks.request(`${name}:model-files`, run) as Promise<T>;

  function specOf(id: string): ModelSpec {
    const spec = specs.find((each) => each.id === id);
    if (!spec) throw new SdkError('not-found', 'There is no such model.');
    return spec;
  }

  async function read(id: string): Promise<Kept> {
    const row = await db.local.get(rowKey(id));
    return row ? (JSON.parse(row.value) as Kept) : { parts: {}, claimed: [] };
  }

  async function edit(id: string, change: (kept: Kept) => Kept): Promise<void> {
    await db.transaction('rw', db.local, async () => {
      const value = JSON.stringify(change(await read(id)));
      await db.local.put({ key: rowKey(id), value });
    });
  }

  async function sizes(): Promise<Map<string, number>> {
    return new Map((await content.list()).map(({ hash, size }) => [hash, size]));
  }

  /** A part whose files the browser lost does not count. */
  function partsHere({ parts }: Kept, here: Map<string, number>): string[] {
    return Object.keys(parts).filter((part) => parts[part]?.every((hash) => here.has(hash)));
  }

  function statusOf(spec: ModelSpec, kept: Kept, here: Map<string, number>) {
    const downloaded = partsHere(kept, here);
    const agreed = spec.licence.accept === undefined || spec.licence.accept === kept.accepted;
    const current = spec.parts.every(
      ({ id, files }) =>
        !downloaded.includes(id) || same(kept.parts[id] as string[], hashes(files)),
    );
    const complete = spec.parts.every(({ id, required }) => !required || downloaded.includes(id));
    const status =
      downloaded.length === 0
        ? ('none' as const)
        : agreed && complete && current
          ? ('ready' as const)
          : ('outdated' as const);
    return { downloaded, status };
  }

  /** The user's choice, or another that is ready. */
  async function chosenSpec(task: ModelTask, here: Map<string, number>) {
    const wanted = (await db.local.get(taskKey(task)))?.value;
    const ready: ModelSpec[] = [];
    for (const spec of specs) {
      if (spec.task !== task) continue;
      if (statusOf(spec, await read(spec.id), here).status === 'ready') ready.push(spec);
    }
    return ready.find(({ id }) => id === wanted) ?? ready[0];
  }

  async function collectGarbage(): Promise<void> {
    await content.cleanUp();
    await filesLock(async () => {
      const used = new Set<string>();
      for (const { id } of specs) keptHashes(await read(id)).forEach((hash) => used.add(hash));
      for (const { hash } of await content.list()) if (!used.has(hash)) await content.delete(hash);
    });
  }

  async function list(): Promise<ModelState[]> {
    const [here, { held = [] }] = await Promise.all([sizes(), locks.query()]);
    const busy = new Set(held.map((lock) => lock.name));
    const chosen = new Map<ModelTask, string | undefined>();
    for (const { task } of specs) chosen.set(task, (await chosenSpec(task, here))?.id);
    return Promise.all(
      specs.map(async (spec): Promise<ModelState> => {
        const kept = await read(spec.id);
        const { downloaded, status } = statusOf(spec, kept, here);
        const own = new Set(keptHashes(kept));
        return {
          ...spec,
          parts: spec.parts.map(({ files, ...part }) => ({
            ...part,
            bytes: files.reduce((sum, { bytes }) => sum + bytes, 0),
          })),
          status: busy.has(lockName(spec.id)) ? 'downloading' : status,
          downloaded,
          bytes: [...own].reduce((sum, hash) => sum + (here.get(hash) ?? 0), 0),
          chosen: chosen.get(spec.task) === spec.id,
          loaded: options.loaded() === spec.id,
        };
      }),
    );
  }

  async function fetchAll(
    files: ModelFile[],
    signal: AbortSignal,
    onProgress: (done: number, total: number) => void,
  ) {
    const total = files.reduce((sum, { bytes }) => sum + bytes, 0);
    let done = 0;
    onProgress(0, total);
    for (const file of files) {
      if (!(await content.get(file.sha256))) {
        const staged = await fetchModelFile(file, {
          fetch: fetcher,
          stage: content.stage,
          signal,
          onProgress: (bytes) => onProgress(done + bytes, total),
        });
        try {
          signal.throwIfAborted();
          await staged.commit();
        } finally {
          await staged.discard();
        }
      }
      done += file.bytes;
      onProgress(done, total);
    }
  }

  /** Runs while this tab holds the model's lock. */
  async function perform(
    spec: ModelSpec,
    wanted: string[],
    accepted: string | undefined,
    signal: AbortSignal,
    onProgress: (done: number, total: number) => void,
  ) {
    const before = await read(spec.id);
    // What is out of date comes along, or the model would stay that way.
    const ids = new Set([...wanted, ...Object.keys(before.parts)]);
    const parts = spec.parts.filter(({ id, required }) => required || ids.has(id));
    const files = [
      ...new Map(parts.flatMap((part) => part.files).map((file) => [file.sha256, file])).values(),
    ];
    await filesLock(() =>
      edit(spec.id, (kept) => ({
        ...kept,
        claimed: hashes(files),
        ...(accepted !== undefined && { accepted }),
      })),
    );
    // A failure shows up when the model is used, which tries again.
    const code = options.prepare().catch((error: unknown) => console.error(error));
    await fetchAll(files, signal, onProgress);
    await code;
    signal.throwIfAborted();
    await edit(spec.id, (kept) => ({
      ...kept,
      claimed: [],
      parts: Object.fromEntries(parts.map((part) => [part.id, hashes(part.files)])),
    }));
    const chosen = await chosenSpec(spec.task, await sizes());
    if (chosen) await db.local.put({ key: taskKey(spec.task), value: chosen.id });
  }

  const download: Core['models']['download'] = async (id, given) => {
    const spec = specOf(id);
    for (const part of given.parts) {
      if (!spec.parts.some((known) => known.id === part)) {
        throw new SdkError('invalid', 'This model has no such part.');
      }
    }
    const { accept } = spec.licence;
    if (accept !== undefined && !given.acceptLicence && (await read(id)).accepted !== accept) {
      throw new SdkError('denied', 'The licence has to be accepted first.');
    }
    const stop = new AbortController();
    const onAbort = () => stop.abort();
    if (given.signal?.aborted) onAbort();
    given.signal?.addEventListener('abort', onAbort);
    try {
      await locks.request(lockName(id), { signal: stop.signal }, async () => {
        changed('models');
        await perform(spec, given.parts, accept, stop.signal, (done, total) =>
          given.onProgress?.(done, total),
        );
      });
      await collectGarbage();
    } catch (error) {
      // `remove` takes the lock away, which ends the request but not the download.
      const taken = (error as { name?: string }).name === 'AbortError';
      stop.abort();
      if (given.signal?.aborted) {
        await edit(id, (kept) => ({ ...kept, claimed: [] }));
        await collectGarbage();
      }
      throw taken || given.signal?.aborted ? new SdkError('cancelled') : error;
    } finally {
      given.signal?.removeEventListener('abort', onAbort);
      changed('models', 'storage');
    }
  };

  const remove: Core['models']['remove'] = async (id, parts) => {
    const spec = specOf(id);
    const all = !parts || spec.parts.some((part) => part.required && parts.includes(part.id));
    options.unload(id);
    await locks.request(lockName(id), { steal: true }, () =>
      edit(id, (kept) => ({
        ...kept,
        claimed: [],
        parts: all
          ? {}
          : Object.fromEntries(
              Object.entries(kept.parts).filter(([part]) => !parts.includes(part)),
            ),
      })),
    );
    await collectGarbage();
    changed('models', 'storage');
  };

  async function choose(task: ModelTask, id: string) {
    const spec = specOf(id);
    const { status } = statusOf(spec, await read(id), await sizes());
    if (spec.task !== task || status !== 'ready') {
      throw new SdkError('invalid', 'This model is not ready.');
    }
    await db.local.put({ key: taskKey(task), value: id });
    changed('models');
  }

  return {
    core: {
      list: () => guard(list),
      download: (id, given) => guard(() => download(id, given)),
      remove: (id, parts) => guard(() => remove(id, parts)),
      choose: (task, id) => guard(() => choose(task, id)),
    },
    collectGarbage: () => guard(collectGarbage),
    bytes: () =>
      guard(async () => [...(await sizes()).values()].reduce((sum, size) => sum + size, 0)),
    chosen: (task) =>
      guard(async () => {
        const here = await sizes();
        const spec = await chosenSpec(task, here);
        if (!spec) return undefined;
        const downloaded = partsHere(await read(spec.id), here);
        const files = spec.parts
          .filter((part) => downloaded.includes(part.id))
          .flatMap((part) => part.files);
        return {
          id: spec.id,
          name: spec.name,
          key: [spec.id, ...hashes(files)].join(),
          files: async () =>
            new Map(
              await Promise.all(
                files.map(async (file) => {
                  const blob = await content.get(file.sha256);
                  if (!blob) throw new SdkError('cancelled', 'The model was deleted.');
                  return [file.name, blob] as const;
                }),
              ),
            ),
        };
      }),
  };
}
