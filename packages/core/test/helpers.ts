import 'fake-indexeddb/auto';
import type { Collection, Json, MergeStrategy } from '@sandook/sdk';
import { afterEach } from 'vitest';
import { createRecordStore, type RecordStore, type Registration } from '../src/store.js';

export const APP = 'sample';
export const NOW = Date.UTC(2026, 11, 31);

export function collection(merge: MergeStrategy, extra: Partial<Collection> = {}): Collection {
  return {
    version: 1,
    merge,
    indexes: ['rank'],
    schema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', maxLength: 100 },
        body: { type: 'string' },
        rank: { type: ['integer', 'string', 'boolean', 'null'] },
      },
    },
    ...extra,
  };
}

export const registration = (collections = defaults()): Registration => ({
  name: 'Sample',
  collections,
});

export const defaults = (): Record<string, Collection> => ({
  plain: collection('latest'),
  fields: collection('latest-per-field'),
  both: collection('keep-both'),
});

const open: RecordStore[] = [];
afterEach(() => open.splice(0).forEach((store) => store.close()));

export interface Time {
  now: number;
}

export async function openStore(
  options: { name?: string; time?: Time; register?: boolean } = {},
): Promise<RecordStore> {
  const { name = crypto.randomUUID(), time = { now: NOW }, register = true } = options;
  const store = await createRecordStore({ name, now: () => time.now });
  open.push(store);
  if (register) await store.register(APP, registration());
  return store;
}

/** Sends everything `from` has to `to`, as a sync would. */
export async function send(from: RecordStore, to: RecordStore) {
  return to.apply(await from.exportStates());
}

export const data = (title: string, extra: Record<string, Json> = {}) => ({ title, ...extra });

/** A small seeded generator (mulberry32), so a failing run can be repeated. */
export function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(next() * n);
  return { next, below, pick: <T>(list: readonly T[]) => list[below(list.length)] as T };
}
