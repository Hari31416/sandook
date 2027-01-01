// Brings an app's stored records up to its installed version: migrates them, folds the states kept
// for other versions, checks what arrived while it was not installed, and rebuilds indexes.
import { SdkError } from '@sandook/sdk';
import { migrateStates, type Migrations } from './apply/migrate-state.js';
import { hold } from './apply/commit.js';
import { checkState, type HeldReason } from './apply/prepare.js';
import { retryHeld } from './apply/retry.js';
import { Changed } from './changes.js';
import { appRows, rowKey, type Context, type Registration } from './context.js';
import { canonical, own } from './json.js';
import { mergeStates } from './merge/merge.js';
import { sameState } from './merge/migrate.js';
import type { State } from './merge/state.js';
import type { Row } from './records/db.js';
import { makeRow, rowStates } from './records/rows.js';

const ATTEMPTS = 5;

/** Rejects, leaving every record as it was, if a migration fails. */
export async function register(
  context: Context,
  app: string,
  registration: Registration,
): Promise<void> {
  const signature = canonical(registration.collections);
  const stored = await context.db.meta.get(`app:${app}`);
  context.apps.delete(app);
  await fold(context, app, registration, stored?.value !== signature);
  context.apps.set(app, registration);
  await retryHeld(context, app);
}

/** For records another tab added without knowing the app. */
export async function settle(context: Context, app: string): Promise<void> {
  const registration = context.apps.get(app);
  if (registration) await fold(context, app, registration, false);
}

/** All or nothing. `everything` is needed when the manifest changed. */
async function fold(
  context: Context,
  app: string,
  registration: Registration,
  everything: boolean,
): Promise<void> {
  const { db } = context;
  const query = () =>
    everything ? appRows(context, app) : db.records.where('unchecked').equals(app);
  const snapshot = (row: Row) => canonical([rowKey(row), row.rev, rowStates(row)]);

  // Migrations run outside the transaction, so check that nothing moved and retry if it did.
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const rows = await query().toArray();
    const migrations = await migrateStates(
      registration,
      rows.flatMap((row) => rowStates(row).map((state) => ({ ...row, state }))),
    );
    const plan = rows.map((row) => planRow(registration, row, migrations));
    const read = new Set(rows.map(snapshot));

    const changed = await db.transaction('rw', db.records, db.held, db.meta, async () => {
      const current = await query().toArray();
      const moved =
        current.length !== rows.length || current.some((row) => !read.has(snapshot(row)));
      if (moved) return undefined;

      const marks = new Changed();
      for (const { row, state, others, held, indexes, checked, unchecked } of plan) {
        const { collection, id } = row;
        for (const each of held) await hold(db, { app, collection, id, ...each });
        if (held.length) marks.add(app, collection);
        if (!state) {
          await db.records.delete(rowKey(row));
          marks.add(app, collection, id);
          continue;
        }
        const same = sameState(row.state, state);
        const rev = same ? row.rev : context.newId();
        await db.records.put(
          makeRow({ app, collection, id, state, others, rev, indexes, checked, unchecked }),
        );
        const before = canonical(rowStates(row));
        // Folding the states of other versions changes the digest, if not what the app reads.
        if (before !== canonical([state, ...(others ?? [])])) marks.add(app, collection, id);
      }
      await db.meta.put({ key: `app:${app}`, value: canonical(registration.collections) });
      return marks.list();
    });

    if (changed) return context.changes.emit(changed);
  }
  throw new SdkError('internal', 'records kept changing during the update');
}

interface Plan {
  row: Row;
  /** Undefined when every state of the record is held. */
  state: State | undefined;
  others: State[] | undefined;
  held: { state: State; reason: HeldReason }[];
  indexes: string[] | undefined;
  checked: boolean;
  unchecked: boolean;
}

function planRow(registration: Registration, row: Row, migrations: Migrations): Plan {
  const spec = own(registration.collections, row.collection);
  const keep = {
    row,
    state: row.state,
    others: row.others,
    held: [],
    indexes: spec?.indexes,
    checked: row.checked === true,
    unchecked: row.unchecked !== undefined,
  };
  // A later version of the app may declare this collection, and must fold it then.
  if (!spec) return keep;

  let folded: State | undefined;
  const held: Plan['held'] = [];
  for (const state of rowStates(row)) {
    const trusted = state === row.state && row.checked === true;
    // A state checked earlier is only checked again if it has to be migrated.
    const result = checkState(spec, state, migrations, !trusted);
    if (!('held' in result)) folded = mergeStates(folded, result.state);
    else if (!trusted || result.held.kind === 'newer-version') {
      held.push({ state, reason: result.held });
    } else {
      const problems = result.held.kind === 'invalid' ? result.held.problems.join('; ') : '';
      throw new SdkError('invalid', `updating ${row.collection} failed: ${problems}`);
    }
  }
  return { ...keep, state: folded, others: undefined, held, checked: true, unchecked: false };
}
