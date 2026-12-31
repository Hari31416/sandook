import type { Collection } from '@sandook/sdk';
import type { Registration } from '../context.js';
import { isJsonObject, toJson, type JsonObject } from '../json.js';
import { MAX_RECORD_BYTES } from '../limits.js';
import { convertState, withMigratedData } from '../merge/migrate.js';
import type { State } from '../merge/state.js';
import { allData } from '../merge/view.js';

/** Runs the app's migration functions one version at a time. Throws if any step fails. */
export async function migrateState(
  { migrate }: Registration,
  collection: string,
  spec: Collection,
  state: State,
): Promise<State> {
  const results: JsonObject[] = [];
  for (let data of allData(state)) {
    for (let version = state.schema + 1; version <= spec.version; version++) {
      if (!migrate) throw new Error(`no migration to version ${version}`);
      const output = toJson(
        await migrate(collection, version, structuredClone(data)),
        MAX_RECORD_BYTES,
      );
      if (!isJsonObject(output)) throw new Error('a migration must return an object');
      data = output as JsonObject;
    }
    results.push(data);
  }
  return convertState(withMigratedData(state, results, spec.version), spec.merge);
}
