// The device ID and the clock state. Both live in the database, so all tabs share them, and writes
// inside one transaction cannot take the same clock.
import type { CoreDb } from './records/db.js';

export interface DeviceState {
  device: string;
  /** The highest clock seen. */
  clock: string | undefined;
  /** The highest keep-both version number used. */
  seq: number;
}

/** A new ID is made whenever storage is new. */
export async function ensureDevice(db: CoreDb, newId: () => string): Promise<string> {
  return db.transaction('rw', db.meta, async () => {
    const found = await db.meta.get('device');
    if (found) return found.value;
    const value = newId();
    await db.meta.add({ key: 'device', value });
    return value;
  });
}

/** Call inside a transaction that includes `meta`. */
export async function readDevice(db: CoreDb): Promise<DeviceState> {
  const [device, clock, seq] = await db.meta.bulkGet(['device', 'clock', 'seq']);
  if (!device) throw new Error('the device ID is missing');
  return { device: device.value, clock: clock?.value, seq: Number(seq?.value ?? 0) };
}

export async function saveDevice(db: CoreDb, { clock, seq }: DeviceState): Promise<void> {
  if (clock !== undefined) await db.meta.put({ key: 'clock', value: clock });
  await db.meta.put({ key: 'seq', value: String(seq) });
}
