// Held records are tried again when their time passes or their app is updated.
import { Changed } from '../changes.js';
import { latestClock } from '../clock.js';
import { appHeld, type Context } from '../context.js';
import { readDevice, saveDevice } from '../device.js';
import { canonical } from '../json.js';
import { commit } from './commit.js';
import { prepare, type Prepared } from './prepare.js';

export async function retryHeld(context: Context, app?: string): Promise<void> {
  const { db } = context;
  const rows = await (app === undefined ? db.held.toCollection() : appHeld(context, app)).toArray();
  if (rows.length === 0) return;
  const prepared: Prepared[] = [];
  for (const { app, collection, id, state } of rows) {
    prepared.push(await prepare(context, { app, collection, id, state }));
  }

  const changed = await db.transaction('rw', db.records, db.held, db.meta, async () => {
    // Another tab may have handled some of these meanwhile.
    const present = await db.held.bulkGet(rows.map((row) => row.seq as number));
    const ready: Prepared[] = [];
    const done: number[] = [];
    const marks = new Changed();
    for (const [index, item] of prepared.entries()) {
      const row = present[index];
      if (!row) continue;
      if (!item.held) {
        ready.push(item);
        done.push(row.seq as number);
      } else if (canonical(item.held) !== canonical(row.reason)) {
        await db.held.put({ ...row, reason: item.held });
        marks.add(row.app, row.collection);
      }
    }
    const outcome = await commit(context, ready, false);
    await db.held.bulkDelete(done);
    const device = await readDevice(db);
    device.clock = latestClock(device.clock, outcome.clock);
    await saveDevice(db, device);
    for (const { app, collection } of ready) marks.add(app, collection);
    return [...marks.list(), ...outcome.changed.list()];
  });
  context.changes.emit(changed);
}
