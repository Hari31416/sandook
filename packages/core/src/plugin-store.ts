// Installed plugins, in the same database as the records.
import { guard } from './errors.js';
import type { InstalledPlugin, PluginStore } from './plugins/store.js';
import type { CoreDb } from './records/db.js';
import { forgetMove, rememberMove } from './sync/moved.js';

const ALLOWED = 'installAllowed';
const MOVE = 'move:';

export interface Move {
  from: string;
  to: string;
}

export interface DurablePluginStore extends PluginStore {
  /** Noted before a move touches data, so an interrupted one can be finished. */
  beginMove(move: Move): Promise<void>;
  endMove(from: string): Promise<void>;
  moves(): Promise<Move[]>;
  /** So records that other devices still send under the old key are filed under the new one. */
  rememberMove(move: Move): Promise<void>;
}

export function durablePluginStore(db: CoreDb): DurablePluginStore {
  const write = <T>(run: () => PromiseLike<T>) =>
    guard(async () => await db.transaction('rw', db.plugins, db.pluginFiles, db.local, run));

  return {
    installAllowed: () => guard(async () => (await db.local.get(ALLOWED))?.value === 'true'),
    setInstallAllowed: (allowed) =>
      guard(async () => void (await db.local.put({ key: ALLOWED, value: String(allowed) }))),
    list: () => guard(async () => await db.plugins.toArray()),
    get: (key) => guard(async () => await db.plugins.get(key)),
    files: (key) => guard(async () => (await db.pluginFiles.get(key))?.files),
    save: (plugin: InstalledPlugin, files, movedFrom) =>
      write(async () => {
        await db.plugins.put(plugin);
        await db.pluginFiles.put({ key: plugin.key, files });
        await forgetMove(db.local, plugin.key);
        if (movedFrom !== undefined) {
          await db.local.put({ key: MOVE + movedFrom, value: plugin.key });
        }
      }),
    delete: (key) =>
      write(async () => {
        await db.plugins.delete(key);
        await db.pluginFiles.delete(key);
        // Deleting the old plugin is the last step of a move.
        await db.local.delete(MOVE + key);
      }),

    beginMove: ({ from, to }) =>
      guard(async () => void (await db.local.put({ key: MOVE + from, value: to }))),
    endMove: (from) => guard(async () => await db.local.delete(MOVE + from)),
    rememberMove: ({ from, to }) => write(() => rememberMove(db.local, from, to)),
    moves: () =>
      guard(async () => {
        const rows = await db.local.where('key').startsWith(MOVE).toArray();
        return rows.map(({ key, value }) => ({ from: key.slice(MOVE.length), to: value }));
      }),
  };
}
