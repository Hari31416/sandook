// The internal entry point for records. `createCore` and the other parts of core build on it.
import type { Hit, Records } from '@sandook/sdk';
import { applyStates, type ApplyOptions, type ApplyResult } from './apply/apply.js';
import { retryHeld } from './apply/retry.js';
import { Changes, type Change } from './changes.js';
import type { Context, Registration } from './context.js';
import type { Conflict, HeldRecord } from './core.js';
import { ensureDevice } from './device.js';
import { guard } from './errors.js';
import * as lists from './lists.js';
import * as maintenance from './maintenance.js';
import type { RecordState } from './merge/state.js';
import { openDb, type CoreDb } from './records/db.js';
import { boundRecords } from './records/records.js';
import { register, settle } from './register.js';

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
  apply(states: RecordState[], options?: ApplyOptions): Promise<ApplyResult>;
  retryHeld(): Promise<void>;
  exportStates(app?: string): Promise<RecordState[]>;
  clearApp(app: string): Promise<void>;
  moveApp(from: string, to: string): Promise<void>;
  wipe(): Promise<void>;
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
        await register(context, app, registration);
        await schedule();
      }),
    unregister: (app) => void context.apps.delete(app),
    records: (app) => boundRecords(context, app),
    apply: (states, options) =>
      guard(async () => {
        const result = await applyStates(context, states, options);
        await schedule();
        return result;
      }),
    retryHeld: retry,
    exportStates: (app) => guard(() => maintenance.exportStates(context, app)),
    clearApp: (app) => guard(() => maintenance.clearApp(context, app)),
    moveApp: (from, to) => guard(() => maintenance.moveApp(context, from, to)),
    wipe: () => guard(() => maintenance.wipe(context)),
    usage: () => guard(() => maintenance.usage(context)),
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
