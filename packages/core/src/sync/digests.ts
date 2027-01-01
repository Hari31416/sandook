// What this device has, as digests another device can compare. See "The exchange" in
// docs/contracts.md. Derived from the stored states, kept in memory, and brought up to date when
// asked.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { Context } from '../context.js';
import { canonical } from '../json.js';
import type { State } from '../merge/state.js';
import { TOP, type HeldRow, type Row } from '../records/db.js';
import { rowStates } from '../records/rows.js';

export const BUCKETS = 256;

export interface CollectionDigest {
  app: string;
  collection: string;
  digest: string;
}

export interface Digests {
  collections(): Promise<CollectionDigest[]>;
  /** One per bucket, "" for an empty one. */
  buckets(app: string, collection: string): Promise<string[]>;
  /** Sorted by ID. */
  records(app: string, collection: string, bucket: number): Promise<[id: string, digest: string][]>;
}

interface Entry {
  bucket: number;
  digest: string;
}

const digestOf = (value: unknown) =>
  bytesToHex(sha256(utf8ToBytes(canonical(value))).subarray(0, 16));

export const bucketOf = (id: string): number => sha256(utf8ToBytes(id))[0] as number;

/** The order states are stored in, and whether they are held, makes no difference. */
export function recordDigest(id: string, states: State[]): string {
  return digestOf([id, [...new Set(states.map(canonical))].sort()]);
}

const groupKey = (app: string, collection: string) => JSON.stringify([app, collection]);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function createDigests({ db, changes }: Context): Digests {
  const groups = new Map<string, Map<string, Entry>>();
  /** IDs to read again, or "all" when a change did not say which. */
  const dirty = new Map<string, Set<string> | 'all'>();
  let loaded = false;
  let queue: Promise<unknown> = Promise.resolve();

  changes.subscribe(({ app, collection, ids }) => {
    const key = groupKey(app, collection);
    const known = dirty.get(key);
    if (known === 'all') return;
    if (ids.length === 0) return void dirty.set(key, 'all');
    const set = known ?? new Set();
    for (const id of ids) set.add(id);
    dirty.set(key, set);
  });

  function add(app: string, collection: string, states: Map<string, State[]>) {
    const key = groupKey(app, collection);
    const group = groups.get(key) ?? new Map<string, Entry>();
    for (const [id, list] of states) {
      if (list.length === 0) group.delete(id);
      else {
        const bucket = group.get(id)?.bucket ?? bucketOf(id);
        group.set(id, { bucket, digest: recordDigest(id, list) });
      }
    }
    if (group.size > 0) groups.set(key, group);
    else groups.delete(key);
  }

  /** Reads a range of records, the whole table without one. */
  async function scan(range?: [app: string, collection: string]): Promise<void> {
    const found = new Map<string, Map<string, State[]>>();
    const collect = (row: Pick<Row | HeldRow, 'app' | 'collection' | 'id'>, states: State[]) => {
      const key = groupKey(row.app, row.collection);
      const group = found.get(key) ?? new Map<string, State[]>();
      found.set(key, group);
      group.set(row.id, [...(group.get(row.id) ?? []), ...states]);
    };
    const index = '[app+collection+id]';
    const rows = range
      ? db.records.where(index).between(range, [...range, TOP])
      : db.records.toCollection();
    const held = range
      ? db.held.where(index).between(range, [...range, TOP])
      : db.held.toCollection();
    await rows.each((row) => collect(row, rowStates(row)));
    await held.each((row) => collect(row, [row.state]));
    for (const [key, states] of found) {
      const [app, collection] = JSON.parse(key) as [string, string];
      add(app, collection, states);
    }
  }

  async function reread(app: string, collection: string, ids: string[]): Promise<void> {
    const keys = ids.map((id): [string, string, string] => [app, collection, id]);
    const states = new Map<string, State[]>(ids.map((id) => [id, []]));
    for (const row of await db.records.bulkGet(keys)) {
      if (row) states.get(row.id)?.push(...rowStates(row));
    }
    await db.held
      .where('[app+collection+id]')
      .anyOf(keys)
      .each((row) => void states.get(row.id)?.push(row.state));
    add(app, collection, states);
  }

  /** One at a time, so a slow read cannot overwrite a newer one. */
  function refresh(): Promise<void> {
    const run = queue.then(async () => {
      const work = [...dirty];
      dirty.clear();
      try {
        await db.transaction('r', db.records, db.held, async () => {
          if (!loaded) {
            groups.clear();
            return scan();
          }
          for (const [key, ids] of work) {
            const [app, collection] = JSON.parse(key) as [string, string];
            if (ids === 'all') {
              groups.delete(key);
              await scan([app, collection]);
            } else await reread(app, collection, [...ids]);
          }
        });
        loaded = true;
      } catch (error) {
        loaded = false;
        throw error;
      }
    });
    queue = run.catch(() => undefined);
    return run;
  }

  function split(group: Map<string, Entry> | undefined) {
    const buckets = Array.from({ length: BUCKETS }, (): [string, string][] => []);
    for (const [id, { bucket, digest }] of group ?? []) buckets[bucket]?.push([id, digest]);
    for (const bucket of buckets) bucket.sort(([a], [b]) => byText(a, b));
    return buckets;
  }
  const bucketDigests = (group: Map<string, Entry> | undefined) =>
    split(group).map((bucket) => (bucket.length ? digestOf(bucket) : ''));

  return {
    async collections() {
      await refresh();
      return [...groups]
        .sort(([a], [b]) => byText(a, b))
        .map(([key, group]) => {
          const [app, collection] = JSON.parse(key) as [string, string];
          return { app, collection, digest: digestOf(bucketDigests(group)) };
        });
    },
    async buckets(app, collection) {
      await refresh();
      return bucketDigests(groups.get(groupKey(app, collection)));
    },
    async records(app, collection, bucket) {
      await refresh();
      return split(groups.get(groupKey(app, collection)))[bucket] ?? [];
    },
  };
}
