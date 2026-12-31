// One database for all apps: the app key is part of every key, so an app's data can be counted,
// cleared, exported and moved with a key range.
import { Dexie, type Table } from 'dexie';
import type { State } from '../merge/state.js';
import type { HeldRecord } from '../core.js';
import type { InstalledPlugin, PluginFiles } from '../plugins/store.js';

/** `[rank, value]`, so that null, booleans, numbers and strings can all be index keys. */
export type IndexValue = [number, number | string];

/** `[app, collection, field, rank, value, id]`. Field "" lists every live record by ID. */
export type IndexKey = [string, string, string, number, number | string, string];

export interface Row {
  app: string;
  collection: string;
  id: string;
  /** What the app reads. */
  state: State;
  /**
   * States of other schema versions, which only an installed app can fold into `state`. See
   * "Only states of the same schema version merge" in docs/contracts.md.
   */
  others?: State[];
  /** `state` passed an installed app's schema, so a failing migration of it stops the update. */
  checked?: true;
  /** Changes whenever `state` does. Behind `Rec.base`. */
  rev: string;
  /**
   * One multiEntry index serves every collection's declared indexes, so installing an app needs no
   * database version change. Deleted records have no keys, so queries never read them.
   */
  keys: IndexKey[];
  bytes: number;
  /** Present on records in conflict. */
  conflict?: 1;
  /** The app key, present until an installed app has checked and folded the record. */
  unchecked?: string;
}

export interface HeldRow {
  seq?: number;
  app: string;
  collection: string;
  id: string;
  state: State;
  reason: HeldRecord['reason'];
}

export interface MetaRow {
  key: string;
  value: string;
}

export type CoreDb = Dexie & {
  records: Table<Row, [string, string, string]>;
  held: Table<HeldRow, number>;
  meta: Table<MetaRow, string>;
  plugins: Table<InstalledPlugin, string>;
  pluginFiles: Table<{ key: string; files: PluginFiles }, string>;
  /** Settings and notes of this device. A restore that replaces the data leaves them alone. */
  local: Table<MetaRow, string>;
};

export function openDb(name: string): CoreDb {
  const db = new Dexie(name) as CoreDb;
  db.version(1).stores({
    records: '[app+collection+id], *keys, unchecked, conflict, [app+bytes]',
    held: '++seq, [app+collection+id]',
    meta: 'key',
    plugins: 'key',
    pluginFiles: 'key',
    local: 'key',
  });
  return db;
}

/**
 * Resolves once every earlier commit is on disk. Chrome by default commits to the system's cache,
 * which a power cut can lose, and a strict transaction flushes the whole log.
 */
export function flush(db: CoreDb): Promise<void> {
  return new Promise((resolve, reject) => {
    const options = { durability: 'strict' } as const;
    const transaction = db.backendDB().transaction('meta', 'readwrite', options);
    transaction.objectStore('meta').put({ key: 'flushed', value: '' } satisfies MetaRow);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

/** Above any string or number in an IndexedDB key, so `[...prefix, TOP]` ends a key range. */
export const TOP: never[] = [];
