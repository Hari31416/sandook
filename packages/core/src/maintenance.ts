// Whole-app operations: clear, move, export, wipe and counts.
import { Changed } from './changes.js';
import { latestClock, nextClock } from './clock.js';
import { appHeld, appRows, rowKey, type Context } from './context.js';
import { readDevice, saveDevice } from './device.js';
import { byteLength, canonical } from './json.js';
import { joinStates, kindOf } from './merge/merge.js';
import { maxClock, type RecordState, type State } from './merge/state.js';
import { view } from './merge/view.js';
import { writeState } from './merge/write.js';
import { TOP, type Row } from './records/db.js';
import { makeRow, rowStates } from './records/rows.js';

const keyOf = (row: Parameters<typeof rowKey>[0]) => JSON.stringify(rowKey(row));

/** On this device only: no deletion markers, so a sync can bring the records back. */
export async function clearApp(context: Context, app: string): Promise<void> {
  const { db } = context;
  const changed = await db.transaction('rw', db.records, db.held, db.meta, async () => {
    const marks = new Changed();
    await appRows(context, app).each((row) => marks.add(app, row.collection, row.id));
    await appHeld(context, app).each((row) => marks.add(app, row.collection));
    await appRows(context, app).delete();
    await appHeld(context, app).delete();
    await db.meta.bulkDelete([`app:${app}`, `limit:${app}`]);
    return marks.list();
  });
  context.changes.emit(changed);
}

/**
 * Deletes an app's records on every device that syncs: each gets a deletion marker, in each schema
 * version stored. Collections that do not sync are only cleared.
 */
export async function deleteApp(
  context: Context,
  app: string,
  syncs: (app: string, collection: string) => boolean,
): Promise<void> {
  const { db } = context;
  const changed = await db.transaction('rw', db.records, db.held, db.meta, async () => {
    const marks = new Changed();
    const device = await readDevice(db);
    const held = await appHeld(context, app).toArray();
    const rows = new Map((await appRows(context, app).toArray()).map((row) => [keyOf(row), row]));

    // The device clock has not moved past changes that are held.
    for (const { state, reason } of held) {
      if (reason.kind !== 'clock-ahead') device.clock = latestClock(device.clock, maxClock(state));
    }

    /** One write, however many states the record has. */
    const marker = () => {
      device.clock = nextClock(device.clock, context.now(), device.device);
      const clock = device.clock;
      const n = ++device.seq;
      return (state: State): State => {
        const { merge, schema: version } = state;
        const write = { merge, version, schema: {}, clock, device: device.device, n };
        return writeState(state, { op: 'delete' }, { ...write, covers: undefined }) ?? state;
      };
    };
    const markers = new Map<string, (state: State) => State>();
    const markerOf = (key: string) => {
      const found = markers.get(key) ?? marker();
      markers.set(key, found);
      return found;
    };

    const puts: Row[] = [];
    const removed: Row[] = [];
    for (const [key, row] of rows) {
      marks.add(app, row.collection, row.id);
      if (!syncs(app, row.collection)) {
        removed.push(row);
        continue;
      }
      const remove = markerOf(key);
      puts.push(
        makeRow({
          app,
          collection: row.collection,
          id: row.id,
          state: remove(row.state),
          others: row.others?.map(remove),
          rev: context.newId(),
          checked: row.checked,
          unchecked: row.unchecked !== undefined,
        }),
      );
    }
    await db.records.bulkPut(puts);
    await db.records.bulkDelete(removed.map(rowKey));

    for (const row of held) {
      marks.add(app, row.collection, row.id);
      const seq = row.seq as number;
      // A marker cannot win over a clock that is ahead, so those go from this device only.
      if (row.reason.kind === 'clock-ahead' || !syncs(app, row.collection)) {
        await db.held.delete(seq);
      } else await db.held.update(seq, { state: markerOf(keyOf(row))(row.state) });
    }
    await db.meta.delete(`limit:${app}`);
    await saveDevice(db, device);
    return marks.list();
  });
  context.changes.emit(changed);
}

/** For a plugin that moved to another URL. The records are checked again under the new key. */
export async function moveApp(context: Context, from: string, to: string): Promise<void> {
  if (from === to) return;
  const { db } = context;
  const changed = await db.transaction('rw', db.records, db.held, db.meta, async () => {
    const marks = new Changed();
    const rows = await appRows(context, from).toArray();
    for (const row of rows) {
      const { collection, id } = row;
      const existing = await db.records.get([to, collection, id]);
      const states = joinStates(...(existing ? rowStates(existing) : []), ...rowStates(row));
      const front = states.find((each) => kindOf(each) === kindOf(row.state)) ?? row.state;
      const indexes = row.keys.map((key) => key[2]).filter((field) => field !== '');
      const rev = context.newId();
      const others = states.filter((each) => each !== front);
      await db.records.put(
        makeRow({ app: to, collection, id, state: front, others, rev, indexes, unchecked: true }),
      );
      await db.records.delete(rowKey(row));
      marks.add(from, collection, id);
      marks.add(to, collection, id);
    }
    await appHeld(context, from).each(({ collection, id }) => {
      marks.add(from, collection, id);
      marks.add(to, collection, id);
    });
    await appHeld(context, from).modify({ app: to });
    await db.meta.bulkDelete([`app:${from}`, `app:${to}`]);
    return marks.list();
  });
  context.changes.emit(changed);
}

/** Every stored state, including held ones and records of apps that are not installed. */
export async function exportStates(context: Context, app?: string): Promise<RecordState[]> {
  const { db } = context;
  return db.transaction('r', db.records, db.held, async () => {
    const rows = app === undefined ? db.records.toCollection() : appRows(context, app);
    const held = app === undefined ? db.held.toCollection() : appHeld(context, app);
    const all = [...(await rows.toArray()), ...(await held.toArray())];
    // One entry per state: each schema version of a record, and each held change.
    return all.flatMap((row) => {
      const { app, collection, id } = row;
      return joinStates(...rowStates(row)).map((state) => ({ app, collection, id, state }));
    });
  });
}

/** Storage starts over, so it gets a new device ID. */
export async function wipe(context: Context): Promise<void> {
  const { db } = context;
  const tables = [db.records, db.held, db.meta, db.plugins, db.pluginFiles, db.local];
  const changed = await db.transaction('rw', tables, async () => {
    const marks = new Changed();
    await db.records.each((row) => marks.add(row.app, row.collection, row.id));
    await db.held.each((row) => marks.add(row.app, row.collection));
    await Promise.all(tables.map((table) => table.clear()));
    await db.meta.add({ key: 'device', value: context.newId() });
    return marks.list();
  });
  context.changes.emit(changed);
}

export interface RecordUsage {
  app: string;
  /** Records the app can see. */
  records: number;
  /** Includes deletion markers, old versions and held changes. */
  bytes: number;
}

export async function usage(context: Context): Promise<RecordUsage[]> {
  const { db } = context;
  const apps = new Map<string, RecordUsage>();
  const count = (app: string) => {
    const found = apps.get(app) ?? { app, records: 0, bytes: 0 };
    apps.set(app, found);
    return found;
  };
  await db.transaction('r', db.records, db.held, async () => {
    await db.records.each((row) => {
      const total = count(row.app);
      total.bytes += row.bytes;
      if (view(row.state)) total.records++;
    });
    await db.held.each((row) => {
      count(row.app).bytes += byteLength(JSON.stringify(row.state));
    });
  });
  return [...apps.values()];
}

export async function appBytes(context: Context, app: string): Promise<number> {
  const { db } = context;
  // Read from the index alone, so no record is loaded.
  const keys = await db.records.where('[app+bytes]').between([app], [app, TOP]).keys();
  let bytes = keys.reduce((sum: number, key) => sum + Number((key as unknown[])[1]), 0);
  await appHeld(context, app).each((row) => {
    bytes += byteLength(JSON.stringify(row.state));
  });
  return bytes;
}

export async function editStates(
  context: Context,
  app: string,
  collection: string,
  edit: (state: State) => State,
): Promise<void> {
  const { db } = context;
  const changed = await db.transaction('rw', db.records, db.held, async () => {
    const marks = new Changed();
    await appRows(context, app).modify((row, ref) => {
      if (row.collection !== collection) return;
      const state = edit(row.state);
      const others = row.others?.map(edit);
      if (canonical([state, others]) === canonical([row.state, row.others])) return;
      const indexes = row.keys.map((key) => key[2]).filter((field) => field !== '');
      ref.value = makeRow({
        ...row,
        state,
        others,
        indexes,
        rev: context.newId(),
        checked: row.checked,
        unchecked: row.unchecked !== undefined,
      });
      marks.add(app, collection, row.id);
    });
    await appHeld(context, app).modify((row) => {
      if (row.collection !== collection) return;
      row.state = edit(row.state);
      marks.add(app, collection, row.id);
    });
    return marks.list();
  });
  context.changes.emit(changed);
}
