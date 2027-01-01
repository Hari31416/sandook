// Plugins that moved to another URL on this device. Other devices may still send the old key.
import type { Table } from 'dexie';
import type { MetaRow } from '../records/db.js';
import { FILES, CORE_APP } from '../core-data.js';
import { ACCESS } from '../files/records.js';
import type { FieldState, RecordState } from '../merge/state.js';

const MOVED = 'moved:';
type Local = Table<MetaRow, string>;

/** Old key to new key. Every entry points at where the data is now. */
export async function movedKeys(local: Local): Promise<Map<string, string>> {
  const rows = await local.where('key').startsWith(MOVED).toArray();
  return new Map(rows.map(({ key, value }) => [key.slice(MOVED.length), value]));
}

/** Call inside a transaction on `local`. */
export async function rememberMove(local: Local, from: string, to: string): Promise<void> {
  for (const [old, now] of await movedKeys(local)) {
    if (now === from) await local.put({ key: MOVED + old, value: to });
  }
  await local.put({ key: MOVED + from, value: to });
  // Moving back: this key is where the data lives again.
  await forgetMove(local, to);
}

/** A plugin installed at this URL owns the key again. */
export const forgetMove = (local: Local, key: string) => local.delete(MOVED + key);

/** Files an incoming state under the key its app has here. */
export function followMoves(input: RecordState, moved: ReadonlyMap<string, string>): RecordState {
  if (moved.size === 0) return input;
  const to = moved.get(input.app);
  if (to !== undefined) return { ...input, app: to };
  const { app, collection, state } = input;
  if (app !== CORE_APP || collection !== FILES || state.merge !== 'latest-per-field') return input;

  const fields = new Map<string, FieldState>();
  for (const [name, field] of Object.entries(state.fields)) {
    const next = name.startsWith(ACCESS) ? moved.get(name.slice(ACCESS.length)) : undefined;
    const key = next === undefined ? name : ACCESS + next;
    const other = fields.get(key);
    if (!other || field.clock > other.clock) fields.set(key, field);
  }
  return { ...input, state: { ...state, fields: Object.fromEntries(fields) } };
}
