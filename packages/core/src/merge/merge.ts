// The "Merge" section of docs/contracts.md. Every function here is commutative, associative and
// idempotent. Only states of one schema version and strategy ever merge: a device that cannot
// migrate keeps them apart.
import { canonical, own } from '../json.js';
import type { BothState, FieldsState, FieldState, LatestState, State, Version } from './state.js';

export function mergeStates(a: State | undefined, b: State): State {
  if (!a) return b;
  if (a.schema === b.schema) {
    if (a.merge === 'latest' && b.merge === 'latest') return higherWrite(a, b);
    if (a.merge === 'latest-per-field' && b.merge === 'latest-per-field') return mergeFields(a, b);
    if (a.merge === 'keep-both' && b.merge === 'keep-both') return mergeBoth(a, b);
  }
  throw new Error('only states of one schema version and strategy merge');
}

/** Two states merge when this is equal. */
export const kindOf = (state: State): string => `${state.schema} ${state.merge}`;

/**
 * One state per schema version, in version order. A version with two strategies can only come from
 * bad input, and gets one state for each.
 */
export function joinStates(...states: State[]): State[] {
  const kinds = new Map<string, State>();
  for (const state of states) {
    kinds.set(kindOf(state), mergeStates(kinds.get(kindOf(state)), state));
  }
  return [...kinds.values()].sort(
    (a, b) => a.schema - b.schema || (a.merge < b.merge ? -1 : a.merge > b.merge ? 1 : 0),
  );
}

/**
 * Higher clock wins. Two migrations of different copies can give one write different content, so
 * a last comparison of the content keeps the result independent of order.
 */
function higherWrite<T extends LatestState | FieldState | Version>(a: T, b: T): T {
  if (a.clock !== b.clock) return a.clock > b.clock ? a : b;
  return canonical(a) >= canonical(b) ? a : b;
}

function mergeFields(a: FieldsState, b: FieldsState): FieldsState {
  if (a.life !== b.life) return a.life > b.life ? a : b;
  const { merge, schema, life } = a;
  if (a.deleted || b.deleted) return { merge, schema, life, deleted: true, fields: {} };
  const fields = new Map(Object.entries(a.fields));
  for (const [name, field] of Object.entries(b.fields)) {
    const mine = fields.get(name);
    fields.set(name, mine ? higherWrite(mine, field) : field);
  }
  return { merge, schema, life, deleted: false, fields: Object.fromEntries(fields) };
}

/** What names a version. */
export const dot = (version: Version) => `${version.n} ${version.device}`;

/** Keep a version if both sides have it, or if the other side has not seen it. */
function mergeBoth(a: BothState, b: BothState): BothState {
  const inA = new Map(a.versions.map((version) => [dot(version), version]));
  const inB = new Map(b.versions.map((version) => [dot(version), version]));
  const unseen = (version: Version, other: BothState) =>
    version.n > (own(other.seen, version.device) ?? 0);

  const kept: Version[] = [];
  for (const [key, version] of inA) {
    const twin = inB.get(key);
    if (twin) kept.push(higherWrite(version, twin));
    else if (unseen(version, b)) kept.push(version);
  }
  for (const [key, version] of inB) {
    if (!inA.has(key) && unseen(version, a)) kept.push(version);
  }

  const seen = new Map(Object.entries(a.seen));
  for (const [device, n] of Object.entries(b.seen)) {
    seen.set(device, Math.max(seen.get(device) ?? 0, n));
  }
  return {
    merge: a.merge,
    schema: a.schema,
    versions: sortVersions(kept),
    seen: Object.fromEntries(seen),
  };
}

/** Oldest first. */
export function sortVersions(versions: Version[]): Version[] {
  const order = (v: Version) => `${v.clock} ${v.n} ${v.device}`;
  return [...versions].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
}
