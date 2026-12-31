// What an app sees of a state.
import { clockTime } from '../clock.js';
import type { JsonObject } from '../json.js';
import { maxClock, type FieldsState, type State, type Version } from './state.js';

export function fieldData(state: FieldsState): JsonObject {
  return Object.fromEntries(
    Object.entries(state.fields).flatMap(([name, field]) =>
      field.value === undefined ? [] : [[name, field.value]],
    ),
  );
}

export type LiveVersion = Version & { data: JsonObject };

/** Versions that are not deletions, newest first. */
export function liveVersions(versions: Version[]): LiveVersion[] {
  return versions
    .filter((version): version is LiveVersion => version.data !== null)
    .sort((a, b) => (a.clock < b.clock ? 1 : a.clock > b.clock ? -1 : 0));
}

export interface View {
  data: JsonObject;
  updatedAt: number;
  conflict: boolean;
}

/** Undefined when the record is deleted. */
export function view(state: State): View | undefined {
  if (state.merge === 'latest') {
    return state.data === null
      ? undefined
      : { data: state.data, updatedAt: clockTime(state.clock), conflict: false };
  }
  if (state.merge === 'latest-per-field') {
    return state.deleted
      ? undefined
      : { data: fieldData(state), updatedAt: clockTime(maxClock(state)), conflict: false };
  }
  const [newest] = liveVersions(state.versions);
  return (
    newest && {
      data: newest.data,
      updatedAt: clockTime(newest.clock),
      conflict: state.versions.length > 1,
    }
  );
}

/** Every piece of data the state holds, for validation. */
export function allData(state: State): JsonObject[] {
  if (state.merge === 'keep-both') {
    return state.versions.flatMap((version) => (version.data === null ? [] : [version.data]));
  }
  const shown = view(state);
  return shown ? [shown.data] : [];
}
