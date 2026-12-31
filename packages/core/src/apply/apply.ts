// Record states from outside: a restore now, sync later.
import { SdkError } from '@sandook/sdk';
import { Changed } from '../changes.js';
import { latestClock } from '../clock.js';
import type { Context } from '../context.js';
import { readDevice, saveDevice } from '../device.js';
import { canonical, toJson } from '../json.js';
import { isRecordState } from '../merge/shape.js';
import type { RecordState } from '../merge/state.js';
import { view } from '../merge/view.js';
import { commit, type AppOutcome, type Outcome } from './commit.js';
import { prepare, type Prepared } from './prepare.js';

/** Far above a real state, which holds a few records' worth of data at most. */
const MAX_STATE_BYTES = 64 * 1024 * 1024;

export interface ApplyResult {
  apps: AppOutcome[];
}

export interface ApplyOptions {
  /** Report what would happen and change nothing. */
  dryRun?: boolean;
  /**
   * Remove everything stored first and take a new device ID, in the same transaction as the merge:
   * it all happens or none of it does.
   */
  replace?: boolean;
}

/** Rejects with `invalid`, changing nothing, if any input is not a record state. */
export async function applyStates(
  context: Context,
  inputs: unknown[],
  { dryRun = false, replace = false }: ApplyOptions = {},
): Promise<ApplyResult> {
  const states = inputs.map((input): RecordState => {
    const copy = toJson(input, MAX_STATE_BYTES);
    if (!isRecordState(copy)) throw new SdkError('invalid', 'this is not a record state');
    return copy;
  });
  const prepared: Prepared[] = [];
  for (const state of states) prepared.push(await prepare(context, state));

  const { db } = context;
  const mode = dryRun ? 'r' : 'rw';
  const { apps, changed } = await db.transaction(mode, db.records, db.held, db.meta, async () => {
    if (dryRun) {
      const outcome = await commit(context, prepared, true, replace);
      return replace ? { ...outcome, apps: await compare(context, outcome, prepared) } : outcome;
    }
    const removed = new Changed();
    if (replace) {
      await db.records.each((row) => removed.add(row.app, row.collection, row.id));
      await db.held.each((row) => removed.add(row.app, row.collection));
      await Promise.all([db.records.clear(), db.held.clear(), db.meta.clear()]);
      await db.meta.add({ key: 'device', value: context.newId() });
    }
    const outcome = await commit(context, prepared, false);
    for (const { app, collection, ids } of outcome.changed.list()) {
      removed.add(app, collection);
      for (const id of ids) removed.add(app, collection, id);
    }
    const device = await readDevice(db);
    device.clock = latestClock(device.clock, outcome.clock);
    await saveDevice(db, device);
    return { ...outcome, changed: removed };
  });
  if (!dryRun) context.changes.emit(changed.list());
  return { apps };
}

/** What replacing everything stored with these states would do to each app. */
async function compare(
  context: Context,
  { rows }: Outcome,
  prepared: Prepared[],
): Promise<AppOutcome[]> {
  const apps = new Map<string, AppOutcome>();
  const count = (app: string) => {
    const found = apps.get(app) ?? {
      app,
      added: 0,
      changed: 0,
      removed: 0,
      conflicts: 0,
      held: 0,
    };
    apps.set(app, found);
    return found;
  };
  const key = (row: { app: string; collection: string; id: string }) =>
    canonical([row.app, row.collection, row.id]);

  const now = new Map<string, { app: string; data: string }>();
  await context.db.records.each((row) => {
    const shown = view(row.state);
    count(row.app);
    if (shown) now.set(key(row), { app: row.app, data: canonical(shown.data) });
  });
  for (const { after } of rows) {
    if (!after) continue;
    const total = count(after.app);
    const shown = view(after.state);
    if (after.conflict) total.conflicts++;
    if (!shown) continue;
    const was = now.get(key(after));
    if (!was) total.added++;
    else if (was.data !== canonical(shown.data)) total.changed++;
    now.delete(key(after));
  }
  for (const { app } of now.values()) count(app).removed++;
  for (const item of prepared) if (item.held) count(item.app).held++;
  return [...apps.values()];
}
