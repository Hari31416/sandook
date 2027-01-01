// The internal entry point for records. `createCore` and the other parts of core build on it.
import { SdkError, type Hit, type Records } from '@sandook/sdk';
import { applyStates, type ApplyOptions, type ApplyResult } from './apply/apply.js';
import { retryHeld } from './apply/retry.js';
import { Changes, type Change } from './changes.js';
import type { Context, Registration } from './context.js';
import { CORE_APP, coreRegistration, DEVICES, isCoreKey } from './core-data.js';
import type { Conflict, HeldRecord } from './core.js';
import { ensureDevice } from './device.js';
import { guard } from './errors.js';
import * as lists from './lists.js';
import * as maintenance from './maintenance.js';
import type { RecordState, State } from './merge/state.js';
import { flush, openDb, type CoreDb } from './records/db.js';
import { boundRecords } from './records/records.js';
import { register, settle } from './register.js';
import { createSyncStore, syncFilter, type SyncStore } from './sync/sync-store.js';

export type { ApplyResult } from './apply/apply.js';
export type { Change } from './changes.js';
export type { Migrator, Registration } from './context.js';
export type { RecordState } from './merge/state.js';
export type { RecordUsage } from './maintenance.js';

/** The longest delay a timer accepts. */
const MAX_DELAY = 2 ** 31 - 1;

export interface RecordStoreOptions {
  /** The database name. */
  name?: string;
  now?: () => number;
  newId?: () => string;
}

export interface RecordStore {
  /** For the files tables and backup, which share the database. */
  db: CoreDb;
  deviceId(): Promise<string>;
  /** Makes an app's records usable, migrating them first. Call again after an update. */
  register(app: string, registration: Registration): Promise<void>;
  /** The app's records stay, and are still merged and passed on. */
  unregister(app: string): void;
  records(app: string): Records;
  /** Core's own records, such as the file list. Never hand these to an app. */
  coreRecords: Records;
  /** The installed apps. */
  installed(): { app: string; name: string }[];
  /** Bytes of one app's stored states. */
  appBytes(app: string): Promise<number>;
  /** Asked before an app's data grows. Rejects to refuse. */
  setGrowthCheck(check: (app: string, bytes: number) => Promise<void>): void;
  checkGrowth(app: string, bytes: number): Promise<void>;
  /** Rewrites the stored states of one collection, including held ones, on this device only. */
  editStates(app: string, collection: string, edit: (state: State) => State): Promise<void>;
  apply(states: RecordState[], options?: ApplyOptions): Promise<ApplyResult>;
  retryHeld(): Promise<void>;
  exportStates(app?: string): Promise<RecordState[]>;
  /** On this device only. */
  clearApp(app: string): Promise<void>;
  /** On every device that syncs. */
  deleteApp(app: string): Promise<void>;
  /** What other devices get and send. */
  sync: SyncStore;
  /** Undefined for a device that never gave one. */
  deviceName(device: string): Promise<string | undefined>;
  setDeviceName(name: string): Promise<void>;
  moveApp(from: string, to: string): Promise<void>;
  wipe(): Promise<void>;
  /** Waits until everything committed so far would survive a power cut. */
  flush(): Promise<void>;
  usage(): Promise<maintenance.RecordUsage[]>;
  conflicts(): Promise<Conflict[]>;
  held(): Promise<HeldRecord[]>;
  search(text: string, options?: { app?: string; limit?: number }): Promise<Hit[]>;
  subscribe(fn: (change: Change) => void): () => void;
  close(): void;
}

export async function createRecordStore({
  name = 'sandook',
  now = Date.now,
  newId = () => crypto.randomUUID(),
}: RecordStoreOptions = {}): Promise<RecordStore> {
  const db = openDb(name);
  const context: Context = { db, now, newId, apps: new Map(), changes: new Changes(name) };
  await guard(() => ensureDevice(db, newId));
  await guard(() => register(context, CORE_APP, coreRegistration));
  const appKey = (app: string) => {
    if (isCoreKey(app)) throw new SdkError('invalid', 'this key is reserved');
    return app;
  };

  const coreRecords = boundRecords(context, CORE_APP);
  const sync = createSyncStore(context, () => schedule());

  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  /** Wakes up when the next change held for a wrong clock is due. */
  async function schedule(): Promise<void> {
    let next = Infinity;
    await db.held.each(({ reason }) => {
      if (reason.kind === 'clock-ahead') next = Math.min(next, reason.appliesAt);
    });
    clearTimeout(timer);
    if (closed || next === Infinity) return;
    const delay = Math.min(Math.max(next - now(), 1000), MAX_DELAY);
    timer = setTimeout(() => void retry().catch(() => undefined), delay);
    (timer as { unref?(): void }).unref?.();
  }
  const retry = () =>
    guard(async () => {
      await retryHeld(context);
      await schedule();
    });
  await retry();

  // Another tab may not know an app that is installed here, and leave states to fold.
  let settling = Promise.resolve();
  context.changes.subscribe(({ app }, remote) => {
    if (!remote) return;
    settling = settling.then(async () => {
      if (!closed) await guard(() => settle(context, app)).catch(() => undefined);
    });
  });

  return {
    db,
    deviceId: () => guard(() => ensureDevice(db, newId)),
    register: (app, registration) =>
      guard(async () => {
        await register(context, appKey(app), registration);
        await schedule();
      }),
    unregister: (app) => void context.apps.delete(appKey(app)),
    records: (app) => boundRecords(context, appKey(app)),
    coreRecords,
    installed: () =>
      [...context.apps]
        .filter(([app]) => !isCoreKey(app))
        .map(([app, { name }]) => ({ app, name })),
    appBytes: (app) => guard(() => maintenance.appBytes(context, app)),
    setGrowthCheck: (check) => void (context.beforeGrow = check),
    checkGrowth: async (app, bytes) => context.beforeGrow?.(app, bytes),
    editStates: (app, collection, edit) =>
      guard(() => maintenance.editStates(context, app, collection, edit)),
    apply: (states, options) =>
      guard(async () => {
        const result = await applyStates(context, states, options);
        await schedule();
        return result;
      }),
    retryHeld: retry,
    exportStates: (app) => guard(() => maintenance.exportStates(context, app)),
    deleteApp: (app) =>
      guard(async () =>
        maintenance.deleteApp(context, appKey(app), await syncFilter(context, true)),
      ),
    sync: {
      collections: () => guard(sync.collections),
      buckets: (app, collection) => guard(() => sync.buckets(app, collection)),
      records: (app, collection, bucket) => guard(() => sync.records(app, collection, bucket)),
      states: (app, collection, ids) => guard(() => sync.states(app, collection, ids)),
      all: () => guard(sync.all),
      incoming: (states) => guard(() => sync.incoming(states)),
      apply: (inputs) => guard(() => sync.apply(inputs)),
      pairs: (...of) => guard(() => sync.pairs(...of)),
      savePairs: (...of) => guard(() => sync.savePairs(...of)),
      forgetPairs: (link) => guard(() => sync.forgetPairs(link)),
      subscribe: sync.subscribe,
      paused: () => guard(sync.paused),
      setPaused: (app, paused) => guard(() => sync.setPaused(appKey(app), paused)),
    },
    deviceName: async (device) =>
      (await coreRecords.get<{ name: string }>(DEVICES, device))?.data.name,
    setDeviceName: async (name) => {
      const device = await guard(() => ensureDevice(db, newId));
      await coreRecords.put(DEVICES, device, { name });
    },
    clearApp: (app) => guard(() => maintenance.clearApp(context, appKey(app))),
    moveApp: (from, to) => guard(() => maintenance.moveApp(context, appKey(from), appKey(to))),
    wipe: () => guard(() => maintenance.wipe(context)),
    flush: () => guard(() => flush(db)),
    usage: () =>
      guard(async () => (await maintenance.usage(context)).filter(({ app }) => !isCoreKey(app))),
    conflicts: () => guard(() => lists.conflicts(context)),
    held: () => guard(() => lists.held(context)),
    search: (text, options) => guard(() => lists.search(context, text, options)),
    subscribe: (fn) => context.changes.subscribe(fn),
    close: () => {
      closed = true;
      clearTimeout(timer);
      context.changes.close();
      db.close();
    },
  };
}
