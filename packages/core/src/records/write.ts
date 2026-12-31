// Every local write goes through `runWrites`: one transaction, so a batch is all or nothing.
import { SdkError, type Collection, type Rec } from '@sandook/sdk';
import { Changed } from '../changes.js';
import { nextClock } from '../clock.js';
import { rowKey, type Context, type Registration } from '../context.js';
import { readDevice, saveDevice } from '../device.js';
import { byteLength, own } from '../json.js';
import { MAX_RECORD_BYTES } from '../limits.js';
import type { State } from '../merge/state.js';
import { view } from '../merge/view.js';
import { writeState } from '../merge/write.js';
import { checkSchema } from '../schema-check.js';
import type { Row } from './db.js';
import { collectionSpec, type CheckedWrite } from './input.js';
import { makeRow } from './rows.js';

/** `base` is the row's revision, plus "*" from `versions()`, which shows every version. */
export const ALL_VERSIONS = '*';

/** A state of another version or strategy waits for registration to fold it. */
export const readable = (state: State, spec: Collection): boolean =>
  state.schema === spec.version && state.merge === spec.merge;

export function toRec<T>(id: string, state: State, base: string): Rec<T> | undefined {
  const shown = view(state);
  return (
    shown && {
      id,
      data: shown.data as T,
      updatedAt: shown.updatedAt,
      base,
      conflict: shown.conflict,
    }
  );
}

interface Slot {
  app: string;
  collection: string;
  id: string;
  row: Row | undefined;
  state: State | undefined;
  rev: string;
  changed: boolean;
}

/** Returns what each written record looks like afterwards, undefined if deleted. */
export async function runWrites(
  context: Context,
  app: string,
  registration: Registration,
  writes: CheckedWrite[],
): Promise<(Rec<unknown> | undefined)[]> {
  const { db } = context;
  const changed = new Changed();

  const results = await db.transaction('rw', db.records, db.meta, async () => {
    const device = await readDevice(db);
    const slots = new Map<string, Slot>();
    const slotKeys = writes.map((write) => JSON.stringify([write.collection, write.id]));
    const rows = await db.records.bulkGet(writes.map((w) => rowKey({ app, ...w })));
    writes.forEach(({ collection, id }, index) => {
      const row = rows[index];
      const rev = row?.rev ?? '';
      slots.set(slotKeys[index] as string, {
        app,
        collection,
        id,
        row,
        state: row?.state,
        rev,
        changed: false,
      });
    });

    const records = writes.map((write, index) => {
      const slot = slots.get(slotKeys[index] as string) as Slot;
      const spec = collectionSpec(registration, write.collection);
      if (slot.state && !readable(slot.state, spec)) {
        throw new SdkError('unsupported', 'this record is waiting for an app update');
      }
      const current = slot.state;
      const exists = current !== undefined && view(current) !== undefined;

      const { base, change } = write;
      if (base !== undefined) {
        const rev = base.endsWith(ALL_VERSIONS) ? base.slice(0, -1) : base;
        if (!exists || rev !== slot.rev) throw new SdkError('stale', 'the record has changed');
      } else if (spec.merge === 'keep-both' && exists && change.op !== 'update') {
        throw new SdkError('stale', 'this record needs the "base" from reading it');
      }

      device.clock = nextClock(device.clock, context.now(), device.device);
      const seen =
        current?.merge === 'keep-both' ? (own(current.seen, device.device) ?? 0) : undefined;
      const n = Math.max(device.seq, seen ?? 0) + 1;
      const next = writeState(current, change, {
        merge: spec.merge,
        version: spec.version,
        schema: spec.schema,
        clock: device.clock,
        device: device.device,
        n,
        sawAll: base === undefined || base.endsWith(ALL_VERSIONS),
      });

      if (next) {
        if (next.merge === 'keep-both') device.seq = n;
        const data = change.op === 'delete' ? undefined : view(next)?.data;
        if (data) {
          const problems = checkSchema(spec.schema, data);
          if (problems.length) throw new SdkError('invalid', problems.join('; '));
          if (byteLength(JSON.stringify(data)) > MAX_RECORD_BYTES) {
            throw new SdkError('invalid', `a record is at most ${MAX_RECORD_BYTES} bytes`);
          }
        }
        slot.state = next;
        slot.rev = context.newId();
        slot.changed = true;
      }
      return slot.state && toRec(slot.id, slot.state, slot.rev);
    });

    const puts: Row[] = [];
    for (const slot of slots.values()) {
      if (!slot.changed || !slot.state) continue;
      puts.push(
        makeRow({
          app,
          collection: slot.collection,
          id: slot.id,
          state: slot.state,
          rev: slot.rev,
          others: slot.row?.others,
          checked: true,
          indexes: collectionSpec(registration, slot.collection).indexes,
          unchecked: slot.row?.unchecked !== undefined,
        }),
      );
      changed.add(app, slot.collection, slot.id);
    }
    await db.records.bulkPut(puts);
    await saveDevice(db, device);
    return records;
  });

  context.changes.emit(changed.list());
  return results;
}
