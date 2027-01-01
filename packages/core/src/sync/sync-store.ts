// What sync reads and writes. Everything that must not leave this device, or not arrive, is
// filtered here, so no transport has to know about it.
import type { Collection } from '@sandook/sdk';
import type { Pair, SyncStore as LinkStore } from '@sandook/sync';
import { applyChecked, readState } from '../apply/apply.js';
import type { Context } from '../context.js';
import { coreRegistration, CORE_APP, isCoreKey } from '../core-data.js';
import { own } from '../json.js';
import { exportStates } from '../maintenance.js';
import { joinStates } from '../merge/merge.js';
import type { RecordState, State } from '../merge/state.js';
import { rowStates } from '../records/rows.js';
import { createDigests } from './digests.js';
import { followMoves, movedKeys } from './moved.js';

const PAUSED = 'paused:';
const PAIRS = 'pairs:';

const pairsKey = (...parts: [link: string, app: string, collection: string]) =>
  PAIRS + JSON.stringify(parts);

export interface SyncStore extends LinkStore {
  states(app: string, collection: string, ids: string[]): Promise<RecordState[]>;
  /** Everything that syncs. */
  all(): Promise<RecordState[]>;
  /** What to apply of states from a sync file. Pausing does not count here either. */
  incoming(states: RecordState[]): Promise<RecordState[]>;
  /** For a link that was removed. */
  forgetPairs(link: string): Promise<void>;
  paused(): Promise<string[]>;
  setPaused(app: string, paused: boolean): Promise<void>;
}

type Syncs = (app: string, collection: string) => boolean;

/** Which collections may cross. Asked once for each operation, as both lists can change. */
export async function syncFilter({ db, apps }: Context, ignorePaused = false): Promise<Syncs> {
  const paused = new Set(ignorePaused ? [] : await pausedApps({ db }));
  // An app that was removed still says which of its collections are local.
  const signatures = await db.meta.where('key').startsWith('app:').toArray();
  const stored = new Map(
    signatures.map(({ key, value }) => [
      key.slice('app:'.length),
      JSON.parse(value) as Record<string, Collection>,
    ]),
  );
  return (app, collection) => {
    if (isCoreKey(app)) {
      return app === CORE_APP && Object.hasOwn(coreRegistration.collections, collection);
    }
    if (paused.has(app)) return false;
    const collections = apps.get(app)?.collections ?? stored.get(app);
    return (collections && own(collections, collection))?.sync !== false;
  };
}

async function pausedApps({ db }: Pick<Context, 'db'>): Promise<string[]> {
  const rows = await db.local.where('key').startsWith(PAUSED).toArray();
  return rows.map(({ key }) => key.slice(PAUSED.length));
}

export function createSyncStore(context: Context, applied: () => Promise<void>): SyncStore {
  const { db } = context;
  const digests = createDigests(context);

  async function accept(states: RecordState[], ignorePaused = false): Promise<RecordState[]> {
    const syncs = await syncFilter(context, ignorePaused);
    const moved = await movedKeys(db.local);
    return states
      .map((state) => followMoves(state, moved))
      .filter(({ app, collection }) => syncs(app, collection));
  }

  async function forget(matches: (link: string, app: string) => boolean): Promise<void> {
    await db.local
      .where('key')
      .startsWith(PAIRS)
      .filter(({ key }) => {
        const [link, app] = JSON.parse(key.slice(PAIRS.length)) as [string, string];
        return matches(link, app);
      })
      .delete();
  }

  return {
    async collections() {
      const syncs = await syncFilter(context);
      const all = await digests.collections();
      return all.filter(({ app, collection }) => syncs(app, collection));
    },
    async buckets(app, collection) {
      if (!(await syncFilter(context))(app, collection)) return [];
      return digests.buckets(app, collection);
    },
    async records(app, collection, bucket) {
      if (!(await syncFilter(context))(app, collection)) return [];
      return digests.records(app, collection, bucket);
    },

    async states(app, collection, ids) {
      if (!(await syncFilter(context))(app, collection)) return [];
      const keys = ids.map((id): [string, string, string] => [app, collection, id]);
      return db.transaction('r', db.records, db.held, async () => {
        const rows = await db.records.bulkGet(keys);
        const held = await db.held.where('[app+collection+id]').anyOf(keys).toArray();
        const send = (id: string, state: State) => ({ app, collection, id, state });
        return [
          ...rows.flatMap((row) =>
            row ? joinStates(...rowStates(row)).map((state) => send(row.id, state)) : [],
          ),
          // Apart from the rest: merging a held state into another would hold that one too.
          ...held.map(({ id, state }) => send(id, state)),
        ];
      });
    },

    async all() {
      // The user asked for a file with everything, so pausing does not count.
      const syncs = await syncFilter(context, true);
      const states = await exportStates(context);
      return states.filter(({ app, collection }) => syncs(app, collection));
    },

    incoming: (states) => accept(states, true),

    async apply(inputs) {
      let skipped = 0;
      const states = inputs.flatMap((input): RecordState[] => {
        const state = readState(input);
        if (!state) {
          skipped++;
          return [];
        }
        return [state];
      });
      const accepted = await accept(states);
      const { touched, apps } = await applyChecked(context, accepted, { origin: 'sync' });
      await applied();
      const changes = apps
        .filter(({ app }) => !isCoreKey(app))
        .map(({ app, added, changed, removed }) => ({ app, added, changed, removed }))
        .filter(({ added, changed, removed }) => added + changed + removed > 0);
      return { touched, changes, skipped };
    },

    async pairs(link, app, collection) {
      const row = await db.local.get(pairsKey(link, app, collection));
      return new Map(row && (JSON.parse(row.value) as [number, Pair][]));
    },
    savePairs: (link, app, collection, pairs) =>
      db.transaction('rw', db.local, async () => {
        const key = pairsKey(link, app, collection);
        const row = await db.local.get(key);
        const all = new Map([
          ...(row ? (JSON.parse(row.value) as [number, Pair][]) : []),
          ...pairs,
        ]);
        await db.local.put({ key, value: JSON.stringify([...all]) });
      }),
    forgetPairs: (link) => forget((of) => of === link),
    subscribe: (fn) =>
      context.changes.subscribe((change, _remote, origin) => {
        if (origin !== 'sync') fn(change);
      }),

    paused: () => pausedApps(context),
    async setPaused(app, paused) {
      const key = PAUSED + app;
      if (paused) await db.local.put({ key, value: '' });
      else await db.local.delete(key);
      // What arrived around the change may have been dropped, so nothing counts as merged.
      await forget((_link, of) => of === app);
    },
  };
}
