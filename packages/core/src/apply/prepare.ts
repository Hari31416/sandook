// Decides what can happen to one incoming state: merge it, or hold it and why. It reads no
// database, so it runs before the transaction (a migration may be async).
import type { Collection } from '@sandook/sdk';
import { clockTime, MAX_AHEAD_MS, parseClock } from '../clock.js';
import type { Context } from '../context.js';
import type { HeldRecord } from '../core.js';
import { byteLength, own } from '../json.js';
import { MAX_RECORD_BYTES } from '../limits.js';
import { maxClock, type RecordState, type State } from '../merge/state.js';
import { allData } from '../merge/view.js';
import { checkSchema } from '../schema-check.js';
import { migrateStates, type Migrations } from './migrate-state.js';

export type HeldReason = HeldRecord['reason'];

export type Prepared = RecordState &
  ({ held: HeldReason } | { held?: undefined; checked: boolean });

/** Migrations run first and together, one list per app and collection. */
export async function prepareAll(context: Context, inputs: RecordState[]): Promise<Prepared[]> {
  const apps = new Map<string, RecordState[]>();
  for (const input of inputs) {
    const list = apps.get(input.app) ?? [];
    apps.set(input.app, list);
    list.push(input);
  }
  const migrations: Migrations = new Map();
  for (const [app, list] of apps) {
    const registration = context.apps.get(app);
    if (!registration) continue;
    for (const [from, to] of await migrateStates(registration, list)) migrations.set(from, to);
  }
  return inputs.map((input) => prepare(context, input, migrations));
}

function prepare(context: Context, input: RecordState, migrations: Migrations): Prepared {
  const { app, collection, state } = input;
  const hold = (held: HeldReason): Prepared => ({ ...input, held });

  const latest = maxClock(state);
  if (clockTime(latest) > context.now() + MAX_AHEAD_MS) {
    return hold({
      kind: 'clock-ahead',
      deviceId: parseClock(latest)?.device ?? '',
      appliesAt: clockTime(latest) - MAX_AHEAD_MS,
    });
  }
  if (allData(state).some((data) => byteLength(JSON.stringify(data)) > MAX_RECORD_BYTES)) {
    return hold({ kind: 'invalid', problems: [`record: larger than ${MAX_RECORD_BYTES} bytes`] });
  }

  const registration = context.apps.get(app);
  const spec = registration && own(registration.collections, collection);
  if (!spec) return { ...input, checked: false };
  const checked = checkState(spec, state, migrations);
  return 'held' in checked ? hold(checked.held) : { ...input, ...checked, checked: true };
}

/** Takes the state's migration to the installed version, and validates the result. */
export function checkState(
  spec: Collection,
  state: State,
  migrations: Migrations,
  validate = true,
): { state: State } | { held: HeldReason } {
  if (state.schema > spec.version) {
    return { held: { kind: 'newer-version', version: state.schema } };
  }
  const invalid = (problems: string[]) => ({ held: { kind: 'invalid' as const, problems } });
  let next = state;
  if (state.schema < spec.version) {
    const migrated = migrations.get(state);
    if (!migrated || migrated instanceof Error) {
      return invalid([`migration failed: ${migrated?.message ?? 'error'}`]);
    }
    next = migrated;
  } else if (state.merge !== spec.merge) {
    return invalid(['record: stored with another merge strategy']);
  }
  if (!validate && next === state) return { state };
  const problems = allData(next).flatMap((data) => checkSchema(spec.schema, data));
  return problems.length ? invalid(problems.slice(0, 10)) : { state: next };
}
