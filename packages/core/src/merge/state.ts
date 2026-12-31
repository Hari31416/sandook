// What is stored and exchanged for one record. `schema` is the collection version of all its data.
import type { Json } from '@sandook/sdk';
import { latestClock } from '../clock.js';
import type { JsonObject } from '../json.js';

export interface LatestState {
  merge: 'latest';
  schema: number;
  clock: string;
  /** null: deleted. */
  data: JsonObject | null;
}

/** A field with no `value` was removed by the write its clock names. */
export interface FieldState {
  clock: string;
  value?: Json;
}

export interface FieldsState {
  merge: 'latest-per-field';
  schema: number;
  /** The clock of the write that created the record. */
  life: string;
  deleted: boolean;
  fields: Record<string, FieldState>;
}

export interface Version {
  /** `device` and `n` name the version. */
  device: string;
  n: number;
  clock: string;
  data: JsonObject | null;
}

export interface BothState {
  merge: 'keep-both';
  schema: number;
  versions: Version[];
  /** The highest version number seen from each device. */
  seen: Record<string, number>;
}

export type State = LatestState | FieldsState | BothState;

export interface RecordState {
  app: string;
  collection: string;
  id: string;
  state: State;
}

/** The highest clock anywhere in the state. */
export function maxClock(state: State): string {
  if (state.merge === 'latest') return state.clock;
  if (state.merge === 'keep-both') {
    return latestClock(...state.versions.map((version) => version.clock)) ?? '';
  }
  let clock = state.life;
  for (const field of Object.values(state.fields)) if (field.clock > clock) clock = field.clock;
  return clock;
}
