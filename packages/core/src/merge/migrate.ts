// Rewrites a state for a new schema version. The migration functions themselves may be async
// (a plugin runs them in a worker), so the caller runs them between these two pure steps.
import type { MergeStrategy } from '@sandook/sdk';
import { canonical, own, type JsonObject } from '../json.js';
import { sortVersions } from './merge.js';
import { maxClock, type FieldState, type State } from './state.js';
import { allData, fieldData, liveVersions } from './view.js';

/**
 * `migrated` holds the migrated form of each item of `allData(state)`, in order. Clocks do not
 * change. A field that is new, such as after a rename, takes the record's highest clock.
 */
export function withMigratedData(state: State, migrated: JsonObject[], schema: number): State {
  if (state.merge === 'latest') {
    return { ...state, schema, data: state.data === null ? null : (migrated[0] ?? {}) };
  }
  if (state.merge === 'keep-both') {
    let next = 0;
    const versions = state.versions.map((version) => ({
      ...version,
      data: version.data === null ? null : (migrated[next++] ?? {}),
    }));
    return { ...state, schema, versions };
  }
  if (state.deleted) return { ...state, schema };

  const data = migrated[0] ?? {};
  const before = fieldData(state);
  const highest = maxClock(state);
  const fields = new Map<string, FieldState>();
  // A field the migration drops, or one removed earlier, keeps a removal marker.
  for (const [name, field] of Object.entries(state.fields)) {
    fields.set(name, { clock: field.clock });
  }
  for (const [name, value] of Object.entries(data)) {
    const clock = own(before, name) === undefined ? highest : (fields.get(name)?.clock ?? highest);
    fields.set(name, { clock, value });
  }
  return { ...state, schema, fields: Object.fromEntries(fields) };
}

/** Changes the merge strategy. Every device gets the same result for the same writes. */
export function convertState(state: State, merge: MergeStrategy): State {
  if (state.merge === merge) return state;
  const { schema } = state;
  const newest =
    state.merge === 'keep-both'
      ? (liveVersions(state.versions)[0]?.clock ?? maxClock(state))
      : maxClock(state);
  const data =
    state.merge === 'keep-both'
      ? (liveVersions(state.versions)[0]?.data ?? null)
      : (allData(state)[0] ?? null);

  if (merge === 'latest') return { merge, schema, clock: newest, data };
  if (merge === 'keep-both') {
    // Named after the write, so converting the same write twice gives one version.
    const device = `m:${newest}`;
    const versions = sortVersions([{ device, n: 1, clock: newest, data }]);
    return { merge, schema, versions, seen: { [device]: 1 } };
  }
  const fields = Object.fromEntries(
    Object.entries(data ?? {}).map(([name, value]) => [name, { clock: newest, value }]),
  );
  return { merge, schema, life: newest, deleted: data === null, fields };
}

export function sameState(a: State, b: State): boolean {
  return canonical(a) === canonical(b);
}
