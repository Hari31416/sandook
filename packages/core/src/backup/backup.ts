// `Core['backup']`, and the sync file, which has the same format.
//
// Restore is built so that stopping it at any point, even by closing the tab, loses nothing:
// 1. The whole file is read and authenticated, and file content goes into the content store. That
//    store is content-addressed, so this only adds. Nothing refers to the new content yet.
// 2. One database transaction applies every record state. "Replace" empties the database inside
//    the same transaction, so the old data stays until the new data is complete.
// 3. Plugins are saved, and for "replace" others are removed. Stopping here leaves records whose
//    plugin is missing, which are kept like any app that is not installed. Restoring again
//    finishes the job.
// 4. Content that nothing refers to is deleted. A restore that stopped early is cleaned up by the
//    same step when the app next starts.
import { SdkError } from '@sandook/sdk';
import { CORE_APP, isCoreKey } from '../core-data.js';
import type { Core, RestoreMode, RestorePreview } from '../core.js';
import { guard } from '../errors.js';
import {
  chunksOf,
  hashOf,
  type ContentStore,
  type Staged,
  type TempFile,
} from '../files/content.js';
import type { FileLocks, FilesModule } from '../files/files.js';
import { stateRecord, type FileRecord } from '../files/records.js';
import { kindOf, mergeStates } from '../merge/merge.js';
import type { RecordState } from '../merge/state.js';
import type { RecordStore } from '../store.js';
import { entryWriter, readEntries, type Contents, type Names } from './entries.js';
import { damaged, encrypter, KDF, newKeys, openKeys, type Kdf, type Keys } from './format.js';
import { installs, type PluginBackup } from './plugins.js';

const PREVIEW_MS = 30 * 60_000;
const MAX_PREVIEWS = 4;

export interface BackupOptions {
  store: RecordStore;
  content: ContentStore;
  locks: FileLocks;
  files: Pick<FilesModule, 'collectGarbage'>;
  plugins: PluginBackup;
  now?: () => number;
  /** For tests only. */
  kdf?: Kdf;
}

interface Session {
  file: Blob;
  keys: Keys;
  mode: RestoreMode;
  expires: number;
}

export function createBackup({
  store,
  content,
  locks,
  files,
  plugins,
  now = Date.now,
  kdf = KDF,
}: BackupOptions): Core['backup'] & Pick<Core['sync'], 'exportFile'> {
  const previews = new Map<string, Session>();
  /** The file behind the last backup returned. It goes when the next one is ready. */
  let lastExport: TempFile | undefined;

  const purge = () => {
    for (const [id, session] of previews) if (session.expires <= now()) previews.delete(id);
  };

  /** `sync` writes only what other devices get. */
  async function write(passphrase: string, sync?: { content: boolean }): Promise<Blob> {
    const keys = await newKeys(passphrase, kdf);
    const temp = await content.temp();
    try {
      // Holding this keeps every file the states refer to from being deleted meanwhile.
      await locks.reading(async () => {
        const states = await (sync ? store.sync.all() : store.exportStates());
        const names: Names = Object.fromEntries(
          store.installed().map(({ app, name }) => [app, name]),
        );
        const writer = entryWriter(encrypter(keys, (bytes) => temp.write(bytes)));
        await writer.meta({ createdAt: now(), names, ...(sync && { kind: 'sync' }) });
        for (const state of states) await writer.state(state);
        const records = states
          .filter(({ app }) => app === CORE_APP)
          .map(stateRecord)
          .filter((record) => record !== undefined);
        // A file waiting to be deleted is not worth carrying.
        const wanted = sync
          ? records.filter(({ apps }) => sync.content && apps.length > 0)
          : records;
        const hashes = new Set(wanted.map(({ hash }) => hash));
        for (const hash of hashes) {
          const file = await content.get(hash);
          if (file) await writer.content(hash, file.size, chunksOf(file));
        }
        if (!sync) for (const install of await installs(plugins)) await writer.plugin(install);
        await writer.end();
      });
      const file = await temp.finish();
      await lastExport?.discard();
      lastExport = temp;
      return file.slice(0, file.size, 'application/octet-stream');
    } catch (error) {
      await temp.discard();
      throw error;
    }
  }

  /** Verifies everything and writes nothing. */
  async function verify(file: Blob, keys: Keys): Promise<Contents> {
    const found = await readEntries(file, keys, async (hash, bytes) => {
      if ((await hashOf(bytes)) !== hash) throw damaged();
    });
    return check(found);
  }

  /** What a sync file brings is filed and filtered like what a linked device sends. */
  async function check(found: Contents): Promise<Contents> {
    if (found.states.some(({ app }) => isCoreKey(app) && app !== CORE_APP)) throw damaged();
    if (found.kind !== 'sync') return found;
    if (found.plugins.length > 0) throw damaged();
    return { ...found, states: await store.sync.incoming(found.states) };
  }

  /** Files that are live only after the restore, and the bytes of content not yet here. */
  async function fileCounts(found: Contents, mode: RestoreMode) {
    const local = await store.exportStates(CORE_APP);
    const key = ({ id, state }: RecordState) => `${kindOf(state)} ${id}`;
    const here = new Map(local.map((state) => [key(state), state]));
    const liveNow = new Set(local.flatMap((state) => stateRecord(state)?.id ?? []));
    const added = new Map<string, FileRecord>();
    for (const incoming of found.states) {
      if (incoming.app !== CORE_APP) continue;
      const mine = mode === 'merge' ? here.get(key(incoming)) : undefined;
      const state = mine ? mergeStates(mine.state, incoming.state) : incoming.state;
      const record = stateRecord({ ...incoming, state });
      if (record && !liveNow.has(record.id)) added.set(record.id, record);
    }
    const stored = new Set((await content.list()).map(({ hash }) => hash));
    let bytes = 0;
    for (const [hash, size] of found.contents) if (!stored.has(hash)) bytes += size;
    return { added: added.size, bytes };
  }

  async function preview(file: Blob, passphrase: string, mode: RestoreMode) {
    purge();
    if (mode !== 'merge' && mode !== 'replace') throw new SdkError('invalid', 'unknown mode');
    const keys = await openKeys(file, passphrase, kdf);
    const found = await verify(file, keys);
    if (found.kind === 'sync' && mode === 'replace') {
      throw new SdkError('unsupported', 'a sync file can only be merged');
    }
    const { apps } = await store.apply(found.states, { dryRun: true, replace: mode === 'replace' });

    const installed = new Map(store.installed().map(({ app, name }) => [app, name]));
    const listed = new Map(apps.map((outcome) => [outcome.app, outcome]));
    for (const { plugin } of found.plugins) {
      if (!listed.has(plugin.key)) {
        const none = { added: 0, changed: 0, removed: 0, conflicts: 0, held: 0 };
        listed.set(plugin.key, { app: plugin.key, ...none });
      }
    }
    const pluginNames = new Map(
      found.plugins.map(({ plugin }) => [plugin.key, plugin.manifest.name]),
    );
    const id = crypto.randomUUID();
    const result: RestorePreview = {
      id,
      kind: found.kind ?? 'backup',
      mode,
      createdAt: found.createdAt,
      apps: [...listed.values()]
        .filter(({ app }) => !isCoreKey(app))
        .map((outcome) => ({
          ...outcome,
          name:
            installed.get(outcome.app) ??
            pluginNames.get(outcome.app) ??
            (Object.hasOwn(found.names, outcome.app) ? found.names[outcome.app] : undefined) ??
            outcome.app,
          installed: installed.has(outcome.app),
        })),
      files: await fileCounts(found, mode),
    };
    previews.set(id, { file, keys, mode, expires: now() + PREVIEW_MS });
    for (const old of [...previews.keys()].slice(0, -MAX_PREVIEWS)) previews.delete(old);
    return result;
  }

  async function restore(id: string): Promise<void> {
    purge();
    const session = previews.get(id);
    if (!session) throw new SdkError('not-found', 'open the backup again');
    const { file, keys, mode } = session;
    const replace = mode === 'replace';
    try {
      // Held throughout, so no tab deletes the new content before records refer to it.
      await locks.meta(async () => {
        const read = await readEntries(file, keys, async (hash, bytes) => {
          let staged: Staged | undefined;
          try {
            staged = await content.stage(bytes);
            if (staged.hash !== hash) throw damaged();
            await staged.commit();
          } finally {
            await staged?.discard();
          }
        });
        const found = await check(read);
        await store.apply(found.states, { replace });
        await restorePlugins(found, replace);
      });
      previews.delete(id);
    } finally {
      await files.collectGarbage();
    }
  }

  /** Merging adds the plugins that are missing and leaves installed ones as they are. */
  async function restorePlugins(found: Contents, replace: boolean): Promise<void> {
    const installed = new Set((await plugins.list()).map(({ key }) => key));
    for (const { plugin, files: code } of found.plugins) {
      if (replace || !installed.has(plugin.key)) await plugins.save(plugin, code);
      installed.delete(plugin.key);
    }
    if (replace) for (const key of installed) await plugins.delete(key);
  }

  return {
    export: (passphrase) => guard(() => write(passphrase)),
    exportFile: (passphrase, { content: withContent }) =>
      guard(() => write(passphrase, { content: withContent })),
    preview: (file, passphrase, mode) => guard(() => preview(file, passphrase, mode)),
    restore: (id) => guard(() => restore(id)),
    discard: async (id) => void previews.delete(id),
  };
}
