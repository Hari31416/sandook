import { SdkError, type Collection, type Json } from '@sandook/sdk';
import type { Registration } from '../context.js';
import { isJsonObject, own, toJson, type JsonObject } from '../json.js';
import { MAX_RECORD_BYTES } from '../limits.js';
import { convertState, withMigratedData } from '../merge/migrate.js';
import type { RecordState, State } from '../merge/state.js';
import { allData } from '../merge/view.js';

/** A step runs once per list, because a plugin's costs a new worker. */
const STEP_SIZE = 500;

/** Bad records singled out per collection. Past this the code is broken, not the records. */
const MAX_SINGLED_OUT = 50;

/** What migration made of each state that needed it: the new state, or why it failed. */
export type Migrations = Map<State, State | Error>;

/**
 * Migrates one app's states to its installed versions, one version at a time and as many records
 * per call as possible. Failures are reported per state.
 */
export async function migrateStates(
  registration: Registration,
  items: Pick<RecordState, 'collection' | 'state'>[],
): Promise<Migrations> {
  const groups = new Map<string, State[]>();
  for (const { collection, state } of items) {
    const spec = own(registration.collections, collection);
    if (!spec || state.schema >= spec.version) continue;
    const group = groups.get(collection) ?? [];
    groups.set(collection, group);
    group.push(state);
  }
  const results: Migrations = new Map();
  for (const [collection, states] of groups) {
    const spec = own(registration.collections, collection) as Collection;
    await migrateCollection(registration, collection, spec, states, results);
  }
  return results;
}

async function migrateCollection(
  registration: Registration,
  collection: string,
  spec: Collection,
  states: State[],
  results: Migrations,
): Promise<void> {
  const jobs = states.map((state) => ({
    state,
    data: allData(state),
    error: undefined as unknown,
  }));
  const singledOut = { count: 0 };
  const oldest = Math.min(...states.map((state) => state.schema));
  for (let version = oldest + 1; version <= spec.version; version++) {
    const slots = jobs.flatMap((job) =>
      job.error === undefined && job.state.schema < version
        ? job.data.map((_, index) => ({ job, index }))
        : [],
    );
    for (let at = 0; at < slots.length; at += STEP_SIZE) {
      const chunk = slots.slice(at, at + STEP_SIZE);
      const input = chunk.map(({ job, index }) => job.data[index] as JsonObject);
      const output = await step(registration, collection, version, input, singledOut);
      chunk.forEach(({ job, index }, i) => {
        const result = output[i];
        if (result instanceof Error) job.error = result;
        else job.data[index] = result as JsonObject;
      });
    }
  }
  for (const { state, data, error } of jobs) {
    try {
      if (error !== undefined) throw error;
      const migrated = withMigratedData(state, data, spec.version);
      results.set(state, convertState(migrated, spec.merge));
    } catch (failure) {
      results.set(state, failure instanceof Error ? failure : new Error('error'));
    }
  }
}

/** One step for a list. A failing list is halved until the records that fail are alone, or too many. */
async function step(
  registration: Registration,
  collection: string,
  version: number,
  data: Json[],
  singledOut: { count: number },
): Promise<(JsonObject | Error)[]> {
  const { migrate } = registration;
  try {
    if (!migrate) throw new Error(`no migration to version ${version}`);
    const output = await migrate(collection, version, structuredClone(data));
    if (output.length !== data.length) throw new Error('a migration lost records');
    return output.map((each) => {
      try {
        const json = toJson(each, MAX_RECORD_BYTES);
        if (!isJsonObject(json)) throw new Error('a migration must return an object');
        return json as JsonObject;
      } catch (error) {
        return error as Error;
      }
    });
  } catch (error) {
    const failure = error instanceof Error ? error : new Error('error');
    // Halving cannot help when the code did not run, or ran out of time.
    const hopeless =
      !migrate || (error instanceof SdkError && ['cancelled', 'unsupported'].includes(error.code));
    if (data.length === 1) singledOut.count++;
    if (hopeless || data.length === 1 || singledOut.count >= MAX_SINGLED_OUT) {
      return data.map(() => failure);
    }
    const half = Math.ceil(data.length / 2);
    return [
      ...(await step(registration, collection, version, data.slice(0, half), singledOut)),
      ...(await step(registration, collection, version, data.slice(half), singledOut)),
    ];
  }
}
