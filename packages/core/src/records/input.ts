// Arguments from apps are untrusted. They are checked and copied before anything reads them.
import { SdkError } from '@sandook/sdk';
import { MAX_BATCH, MAX_RECORD_BYTES } from '../limits.js';
import { isJsonObject, own, toJson, type JsonObject } from '../json.js';
import type { Change } from '../merge/write.js';
import type { Registration } from '../context.js';

export function collectionSpec(registration: Registration, collection: unknown) {
  const spec =
    typeof collection === 'string' ? own(registration.collections, collection) : undefined;
  if (!spec) throw new SdkError('invalid', 'unknown collection');
  return spec;
}

export function recordId(id: unknown): string {
  if (typeof id !== 'string' || id === '') {
    throw new SdkError('invalid', 'a record ID must be a non-empty string');
  }
  return id;
}

export function recordData(data: unknown): JsonObject {
  const copy = toJson(data, MAX_RECORD_BYTES);
  if (!isJsonObject(copy)) throw new SdkError('invalid', 'a record must be an object');
  return copy;
}

export interface CheckedWrite {
  collection: string;
  id: string;
  change: Change;
  base: string | undefined;
}

export function checkWrites(registration: Registration, writes: unknown): CheckedWrite[] {
  if (!Array.isArray(writes)) throw new SdkError('invalid', 'writes must be a list');
  if (writes.length > MAX_BATCH) {
    throw new SdkError('invalid', `a batch holds at most ${MAX_BATCH} writes`);
  }
  return writes.map((write: unknown): CheckedWrite => {
    const { op, collection, id, data, fields, base } = (write ?? {}) as Record<string, unknown>;
    collectionSpec(registration, collection);
    if (base !== undefined && typeof base !== 'string') {
      throw new SdkError('invalid', 'base must be the text a read returned');
    }
    let change: Change;
    if (op === 'put') change = { op, data: recordData(data) };
    else if (op === 'update') change = { op, fields: recordData(fields) };
    else if (op === 'delete') change = { op };
    else throw new SdkError('invalid', 'unknown write');
    return { collection: collection as string, id: recordId(id), change, base };
  });
}
