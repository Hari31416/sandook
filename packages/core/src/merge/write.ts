// A local write, as a pure step from one state to the next.
import { SdkError, type Json, type JsonSchema, type MergeStrategy } from '@sandook/sdk';
import { canonical, isJsonObject, own, type JsonObject } from '../json.js';
import { sortVersions } from './merge.js';
import type { FieldsState, FieldState, State, Version } from './state.js';
import { fieldData, liveVersions, view } from './view.js';

export type Change =
  { op: 'put'; data: JsonObject } | { op: 'update'; fields: JsonObject } | { op: 'delete' };

export interface WriteContext {
  merge: MergeStrategy;
  version: number;
  schema: JsonSchema;
  clock: string;
  device: string;
  /** keep-both: the number for the new version, higher than any this device has used. */
  n: number;
  /** keep-both: the writer saw every version, not only the one `get` returns. */
  sawAll: boolean;
}

/** The new state, or undefined when the write changes nothing. */
export function writeState(
  current: State | undefined,
  change: Change,
  context: WriteContext,
): State | undefined {
  const shown = current && view(current);
  if (change.op === 'delete' && !shown) return undefined;
  if (change.op === 'update') {
    if (context.merge === 'keep-both') {
      throw new SdkError('invalid', 'update is not allowed on a keep-both collection');
    }
    if (!shown) throw new SdkError('not-found');
  }

  let data: JsonObject | null = null;
  if (change.op === 'put') {
    data = shown ? keepUnknown(context.schema, shown.data, change.data) : change.data;
  } else if (change.op === 'update' && shown) {
    data = { ...shown.data, ...change.fields };
  }

  const { merge, version: schema, clock } = context;
  if (merge === 'latest') return { merge, schema, clock, data };
  if (merge === 'keep-both') return writeBoth(current, data, context);

  const live = current?.merge === 'latest-per-field' && !current.deleted ? current : undefined;
  if (data === null) {
    return live && { merge, schema, life: live.life, deleted: true, fields: {} };
  }
  const touched = change.op === 'update' ? Object.keys(change.fields) : undefined;
  return writeFields(live, data, touched, context);
}

/** Only fields that change take the new clock, so writes to other fields survive a merge. */
function writeFields(
  live: FieldsState | undefined,
  data: JsonObject,
  touched: string[] | undefined,
  { merge, version: schema, clock }: WriteContext,
): FieldsState | undefined {
  const before = live ? fieldData(live) : {};
  const changed =
    touched ??
    [...new Set([...Object.keys(before), ...Object.keys(data)])].filter(
      (name) => canonical(own(before, name)) !== canonical(own(data, name)),
    );
  if (live && changed.length === 0) return undefined;

  const fields = new Map<string, FieldState>(Object.entries(live?.fields ?? {}));
  for (const name of changed) {
    const value = own(data, name);
    fields.set(name, { clock, ...(value !== undefined && { value }) });
  }
  return {
    merge: merge as FieldsState['merge'],
    schema,
    life: live?.life ?? clock,
    deleted: false,
    fields: Object.fromEntries(fields),
  };
}

function writeBoth(
  current: State | undefined,
  data: JsonObject | null,
  { version: schema, clock, device, n, sawAll }: WriteContext,
): State {
  const state = current?.merge === 'keep-both' ? current : undefined;
  const versions = state?.versions ?? [];
  const [shown] = liveVersions(versions);
  // A writer who saw one version replaces only that one. Deleting everything seen settles it.
  const kept: Version[] = shown && !sawAll ? versions.filter((version) => version !== shown) : [];
  return {
    merge: 'keep-both',
    schema,
    versions: sortVersions([...kept, { device, n, clock, data }]),
    seen: { ...state?.seen, [device]: n },
  };
}

/**
 * An app must not erase fields it does not know: a newer version of it may have written them.
 * A schema that describes extra keys, or declares no fields, has no unknown ones.
 */
export function keepUnknown(schema: unknown, before: JsonObject, after: JsonObject): JsonObject {
  if (!isJsonObject(schema)) return after;
  const rules = schema as Record<string, unknown>;
  const declared = own(rules, 'properties');
  if (!isJsonObject(declared) || isJsonObject(own(rules, 'additionalProperties'))) return after;
  const properties = declared as Record<string, unknown>;

  const result = new Map<string, Json>(Object.entries(after));
  for (const [name, old] of Object.entries(before)) {
    const next = own(after, name);
    if (!Object.hasOwn(properties, name)) {
      if (next === undefined) result.set(name, old);
    } else if (isJsonObject(old) && isJsonObject(next)) {
      result.set(name, keepUnknown(properties[name], old, next));
    }
  }
  return Object.fromEntries(result);
}
