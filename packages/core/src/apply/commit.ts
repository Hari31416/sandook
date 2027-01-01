// Merges prepared states into the database.
import { Changed } from '../changes.js';
import { latestClock } from '../clock.js';
import { rowKey, type Context } from '../context.js';
import { canonical, own } from '../json.js';
import { joinStates, kindOf, mergeStates } from '../merge/merge.js';
import { sameState } from '../merge/migrate.js';
import { maxClock, type State } from '../merge/state.js';
import { view } from '../merge/view.js';
import type { CoreDb, HeldRow, Row } from '../records/db.js';
import { makeRow, rowStates } from '../records/rows.js';
import type { Prepared } from './prepare.js';

export interface AppOutcome {
  app: string;
  added: number;
  changed: number;
  removed: number;
  conflicts: number;
  held: number;
}

/** One record. */
export interface Touched {
  app: string;
  collection: string;
  id: string;
}

export interface Outcome {
  apps: AppOutcome[];
  changed: Changed;
  touched: Touched[];
  /** Each record merged into, before and after. */
  rows: { before: Row | undefined; after: Row | undefined }[];
  /** The highest clock merged, for the device clock to move past. */
  clock: string | undefined;
}

const keyOf = (item: { app: string; collection: string; id: string }) =>
  JSON.stringify(rowKey(item));

/**
 * Call inside a transaction on `records` and `held`. With `dryRun`, nothing is written, and
 * `fromEmpty` then merges as if nothing were stored.
 */
export async function commit(
  context: Context,
  prepared: Prepared[],
  dryRun: boolean,
  fromEmpty = false,
): Promise<Outcome> {
  const { db } = context;
  const merging = prepared.filter((item) => !item.held);
  const stored = fromEmpty ? [] : await db.records.bulkGet(merging.map(rowKey));
  const rows = new Map<string, { before: Row | undefined; after: Row | undefined }>();
  merging.forEach((item, index) => {
    rows.set(keyOf(item), { before: stored[index], after: stored[index] });
  });

  let clock: string | undefined;
  for (const item of merging) {
    if (item.held) continue;
    const slot = rows.get(keyOf(item));
    if (!slot) continue;
    clock = latestClock(clock, maxClock(item.state));
    const { app, collection, id } = item;
    const before = slot.after;
    const states = joinStates(...(before ? rowStates(before) : []), item.state);
    // An installed app's state becomes what it reads. Otherwise what was there stays in front.
    const front = item.checked ? item.state : (before?.state ?? item.state);
    const state = states.find((each) => kindOf(each) === kindOf(front)) as State;
    const others = states.filter((each) => each !== state);
    const sameFront = before !== undefined && sameState(before.state, state);
    if (sameFront && canonical(rowStates(before)) === canonical([state, ...others])) continue;
    const registration = context.apps.get(app);
    slot.after = makeRow({
      app,
      collection,
      id,
      state,
      others,
      checked: item.checked || (sameFront && before.checked),
      rev: sameFront ? before.rev : context.newId(),
      indexes: registration && own(registration.collections, collection)?.indexes,
      unchecked: !item.checked || before?.unchecked !== undefined || others.length > 0,
    });
  }

  const apps = new Map<string, AppOutcome>();
  const outcome = (app: string) => {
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

  const changed = new Changed();
  const puts: Row[] = [];
  const touched = new Map<string, Touched>();
  const touch = ({ app, collection, id }: Touched) =>
    touched.set(keyOf({ app, collection, id }), { app, collection, id });
  for (const { before, after } of rows.values()) {
    if (!after || after === before) continue;
    puts.push(after);
    touch(after);
    changed.add(after.app, after.collection, after.id);
    const count = outcome(after.app);
    const was = before && view(before.state);
    const now = view(after.state);
    if (!was && now) count.added++;
    else if (was && !now) count.removed++;
    else if (was && now) count.changed++;
    if (after.conflict && !before?.conflict) count.conflicts++;
  }
  if (!dryRun) await db.records.bulkPut(puts);

  for (const item of prepared) {
    if (!item.held) continue;
    outcome(item.app).held++;
    changed.add(item.app, item.collection);
    if (dryRun) continue;
    const { app, collection, id, state, held: reason } = item;
    if (await hold(db, { app, collection, id, state, reason })) touch(item);
  }

  return {
    apps: [...apps.values()],
    changed,
    touched: [...touched.values()],
    rows: [...rows.values()],
    clock,
  };
}

/**
 * Keeps a change that cannot be applied yet, and says whether that changed the stored states. Two
 * held for the same reason become one, or every edit made on a newer device would add another. Not
 * so for a clock that is ahead: the earlier one would have to wait for the later.
 */
export async function hold(db: CoreDb, row: Omit<HeldRow, 'seq'>): Promise<boolean> {
  const existing = await db.held.where('[app+collection+id]').equals(rowKey(row)).toArray();
  const twin = existing.find(
    ({ state, reason }) =>
      canonical(state) === canonical(row.state) ||
      (reason.kind !== 'clock-ahead' &&
        reason.kind === row.reason.kind &&
        kindOf(state) === kindOf(row.state)),
  );
  if (!twin) {
    await db.held.add(row);
    return true;
  }
  const state = mergeStates(twin.state, row.state);
  await db.held.put({ ...twin, state, reason: row.reason });
  return canonical(state) !== canonical(twin.state);
}
