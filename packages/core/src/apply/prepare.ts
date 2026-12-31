// Decides what can happen to one incoming state: merge it, or hold it and why. It reads no
// database, so it runs before the transaction (a migration may be async).
import type { Collection } from '@sandook/sdk';
import { clockTime, MAX_AHEAD_MS, parseClock } from '../clock.js';
import type { Context, Registration } from '../context.js';
import type { HeldRecord } from '../core.js';
import { byteLength, own } from '../json.js';
import { MAX_RECORD_BYTES } from '../limits.js';
import { maxClock, type RecordState, type State } from '../merge/state.js';
import { allData } from '../merge/view.js';
import { checkSchema } from '../schema-check.js';
import { migrateState } from './migrate-state.js';

export type HeldReason = HeldRecord['reason'];

export type Prepared = RecordState &
  ({ held: HeldReason } | { held?: undefined; checked: boolean });

export async function prepare(context: Context, input: RecordState): Promise<Prepared> {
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
  if (!registration || !spec) return { ...input, checked: false };
  const checked = await checkState(registration, collection, spec, state);
  return 'held' in checked ? hold(checked.held) : { ...input, ...checked, checked: true };
}

/** Migrates a state to the installed version and validates it. */
export async function checkState(
  registration: Registration,
  collection: string,
  spec: Collection,
  state: State,
  validate = true,
): Promise<{ state: State } | { held: HeldReason }> {
  if (state.schema > spec.version) {
    return { held: { kind: 'newer-version', version: state.schema } };
  }
  const invalid = (problems: string[]) => ({ held: { kind: 'invalid' as const, problems } });
  let next = state;
  if (state.schema < spec.version) {
    try {
      next = await migrateState(registration, collection, spec, state);
    } catch (error) {
      return invalid([`migration failed: ${error instanceof Error ? error.message : 'error'}`]);
    }
  } else if (state.merge !== spec.merge) {
    return invalid(['record: stored with another merge strategy']);
  }
  if (!validate && next === state) return { state };
  const problems = allData(next).flatMap((data) => checkSchema(spec.schema, data));
  return problems.length ? invalid(problems.slice(0, 10)) : { state: next };
}
