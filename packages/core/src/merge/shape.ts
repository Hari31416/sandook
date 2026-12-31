// Checks that a state from outside (a backup, later another device) can be merged at all.
import { parseClock } from '../clock.js';
import { isJsonObject } from '../json.js';
import type { RecordState, State } from './state.js';

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 1;
const isClock = (value: unknown) => typeof value === 'string' && parseClock(value) !== undefined;
const isData = (value: unknown) => value === null || isJsonObject(value);

export function isRecordState(value: unknown): value is RecordState {
  if (!isJsonObject(value)) return false;
  const { app, collection, id, state } = value as Record<string, unknown>;
  return isText(app) && isText(collection) && isText(id) && isState(state);
}

function isState(value: unknown): value is State {
  if (!isJsonObject(value)) return false;
  const state = value as Record<string, unknown>;
  if (!isCount(state.schema)) return false;
  if (state.merge === 'latest') return isClock(state.clock) && isData(state.data);
  if (state.merge === 'latest-per-field') {
    const { life, deleted, fields } = state;
    if (!isClock(life) || typeof deleted !== 'boolean' || !isJsonObject(fields)) return false;
    const list = Object.values(fields as Record<string, unknown>);
    if (deleted) return list.length === 0;
    return list.every(
      (field) => isJsonObject(field) && isClock((field as Record<string, unknown>).clock),
    );
  }
  if (state.merge !== 'keep-both') return false;
  const { versions, seen } = state;
  if (!Array.isArray(versions) || versions.length === 0 || !isJsonObject(seen)) return false;
  const counts = seen as Record<string, unknown>;
  if (!Object.values(counts).every(isCount)) return false;
  return versions.every((version: unknown) => {
    if (!isJsonObject(version)) return false;
    const { device, n, clock, data } = version as Record<string, unknown>;
    return (
      isText(device) &&
      isCount(n) &&
      isClock(clock) &&
      isData(data) &&
      Object.hasOwn(counts, device) &&
      (counts[device] as number) >= (n as number)
    );
  });
}
