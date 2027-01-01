// What this device has, as digests another device can compare. See "The exchange" in
// docs/contracts.md. Derived from the stored states, kept in memory, and brought up to date when
// asked.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { BUCKETS, type SyncStore } from '@sandook/sync';
import type { Context } from '../context.js';
import { canonical } from '../json.js';
import type { State } from '../merge/state.js';
import { TOP, type HeldRow, type Row } from '../records/db.js';
import { rowStates } from '../records/rows.js';

/** Rows read and hashed in one go. The page can respond in between. */
const PAGE = 1000;

export type Digests = Pick<SyncStore, 'collections' | 'buckets' | 'records'>;

const INDEX = '[app+collection+id]';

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

  function set(group: Map<string, Entry>, id: string, states: State[]) {
    if (states.length === 0) return void group.delete(id);
    const bucket = group.get(id)?.bucket ?? bucketOf(id);
    group.set(id, { bucket, digest: recordDigest(id, states) });
  }
  const store = (key: string, group: Map<string, Entry>) =>
    group.size > 0 ? groups.set(key, group) : groups.delete(key);

  /**
   * Reads a range of records, the whole table without one, a page at a time. A change made
   * meanwhile is in `dirty`, so the next refresh corrects what this read too early.
   */
  async function scan(range?: [app: string, collection: string]): Promise<void> {
    const found = new Map<string, Map<string, Entry>>();
    const groupOf = (row: Pick<Row, 'app' | 'collection'>) => {
      const key = groupKey(row.app, row.collection);
      const group = found.get(key) ?? new Map<string, Entry>();
      found.set(key, group);
      return group;
    };
    const keyOf = ({ app, collection, id }: Pick<Row, 'app' | 'collection' | 'id'>) =>
      JSON.stringify([app, collection, id]);

    const held = new Map<string, HeldRow[]>();
    const heldRows = range
      ? db.held.where(INDEX).between(range, [...range, TOP])
      : db.held.toCollection();
    await heldRows.each((row) => {
      held.set(keyOf(row), [...(held.get(keyOf(row)) ?? []), row]);
    });

    let after: unknown[] = range ?? [];
    for (;;) {
      const index = db.records.where(INDEX);
      const rows = await (range ? index.between(after, [...range, TOP], false) : index.above(after))
        .limit(PAGE)
        .toArray();
      for (const row of rows) {
        const more = held.get(keyOf(row)) ?? [];
        held.delete(keyOf(row));
        set(groupOf(row), row.id, [...rowStates(row), ...more.map(({ state }) => state)]);
      }
      const last = rows.at(-1);
      if (!last || rows.length < PAGE) break;
      after = [last.app, last.collection, last.id];
    }
    for (const [first, ...rest] of held.values()) {
      if (first)
        set(
          groupOf(first),
          first.id,
          [first, ...rest].map(({ state }) => state),
        );
    }

    // At once, as a caller may be reading the groups between two pages.
    if (range) groups.delete(groupKey(...range));
    else groups.clear();
    for (const [key, group] of found) store(key, group);
  }

  async function reread(app: string, collection: string, ids: string[]): Promise<void> {
    const states = new Map<string, State[]>(ids.map((id) => [id, []]));
    const keys = ids.map((id): [string, string, string] => [app, collection, id]);
    await db.transaction('r', db.records, db.held, async () => {
      for (const row of await db.records.bulkGet(keys)) {
        if (row) states.get(row.id)?.push(...rowStates(row));
      }
      await db.held
        .where(INDEX)
        .anyOf(keys)
        .each((row) => void states.get(row.id)?.push(row.state));
    });
    const key = groupKey(app, collection);
    const group = groups.get(key) ?? new Map<string, Entry>();
    for (const [id, list] of states) set(group, id, list);
    store(key, group);
  }

  /** One at a time, so a slow read cannot overwrite a newer one. */
  function refresh(): Promise<void> {
    const run = queue.then(async () => {
      try {
        if (!loaded) {
          dirty.clear();
          await scan();
          loaded = true;
        }
        const work = [...dirty];
        dirty.clear();
        for (const [key, ids] of work) {
          const [app, collection] = JSON.parse(key) as [string, string];
          if (ids === 'all') await scan([app, collection]);
          else await reread(app, collection, [...ids]);
        }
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
