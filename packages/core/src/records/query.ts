import { SdkError, type Collection, type Query, type Rec } from '@sandook/sdk';
import type { Context } from '../context.js';
import { MAX_PAGE } from '../limits.js';
import { TOP, type IndexKey, type IndexValue, type Row } from './db.js';
import { indexValue } from './rows.js';
import { readable, toRec } from './write.js';

interface Range {
  field: string;
  lower: unknown[];
  upper: unknown[];
  lowerOpen: boolean;
  upperOpen: boolean;
  desc: boolean;
  limit: number;
}

export async function listRecords<T>(
  context: Context,
  app: string,
  collection: string,
  spec: Collection,
  query: Query,
): Promise<{ items: Rec<T>[]; next?: string }> {
  const range = toRange(app, collection, spec, query);
  const { lower, upper, lowerOpen, upperOpen, desc, limit, field } = range;
  if (indexedDB.cmp(lower, upper) >= 0) return { items: [] };

  let matches = context.db.records
    .where('keys')
    .between(lower, upper, !lowerOpen, !upperOpen)
    .limit(limit + 1);
  if (desc) matches = matches.reverse();
  const rows = await matches.toArray();

  const page = rows.slice(0, limit);
  const items = page.flatMap((row) =>
    readable(row.state, spec) ? (toRec<T>(row.id, row.state, row.rev) ?? []) : [],
  );
  const last = page.at(-1);
  if (rows.length <= limit || !last) return { items };
  return { items, next: cursorFor(last, field) };
}

function cursorFor(row: Row, field: string): string {
  const key = row.keys.find((candidate) => candidate[2] === field) as IndexKey;
  return JSON.stringify(key.slice(2));
}

function toRange(app: string, collection: string, spec: Collection, query: unknown): Range {
  const invalid = (message: string) => new SdkError('invalid', message);
  const { index, equals, from, to, order, limit, cursor } = (query ?? {}) as Record<
    keyof Query,
    unknown
  >;
  if (index !== undefined && !(spec.indexes ?? []).includes(index as string)) {
    throw invalid('this collection has no such index');
  }
  if (order !== undefined && order !== 'asc' && order !== 'desc') {
    throw invalid('order must be "asc" or "desc"');
  }
  if (limit !== undefined && !(Number.isInteger(limit) && (limit as number) > 0)) {
    throw invalid('limit must be a whole number above 0');
  }
  const bounded = [equals, from, to].some((value) => value !== undefined);
  if (bounded && index === undefined) throw invalid('equals, from and to need an index');
  if (equals !== undefined && (from !== undefined || to !== undefined)) {
    throw invalid('use equals, or from and to');
  }

  const field = (index as string | undefined) ?? '';
  const prefix = [app, collection, field];
  const value = (input: unknown): IndexValue => {
    const found = Number.isNaN(input) ? undefined : indexValue(input);
    if (!found) throw invalid('an index value is null, a boolean, a number or a string');
    return found;
  };

  let lower: unknown[] = prefix;
  let upper: unknown[] = [...prefix, TOP];
  if (equals !== undefined) {
    lower = [...prefix, ...value(equals)];
    upper = [...lower, TOP];
  } else {
    // A range with one end stays within that value's type.
    if (from !== undefined) {
      lower = [...prefix, ...value(from)];
      upper = [...prefix, value(from)[0], TOP];
    }
    if (to !== undefined) {
      upper = [...prefix, ...value(to), TOP];
      if (from === undefined) lower = [...prefix, value(to)[0]];
    }
  }

  const desc = order === 'desc';
  let lowerOpen = false;
  let upperOpen = false;
  if (cursor !== undefined) {
    const after = [app, collection, ...readCursor(cursor, field)];
    if (desc) {
      upper = after;
      upperOpen = true;
    } else {
      lower = after;
      lowerOpen = true;
    }
  }
  const size = Math.min((limit as number | undefined) ?? MAX_PAGE, MAX_PAGE);
  return { field, lower, upper, lowerOpen, upperOpen, desc, limit: size };
}

function readCursor(cursor: unknown, field: string): unknown[] {
  try {
    const parts: unknown = JSON.parse(cursor as string);
    if (Array.isArray(parts) && parts.length === 4) {
      const [at, rank, value, id] = parts;
      const isKey = typeof value === 'string' || typeof value === 'number';
      if (at === field && typeof rank === 'number' && isKey && typeof id === 'string') return parts;
    }
  } catch {
    // Reported below.
  }
  throw new SdkError('invalid', 'this cursor does not belong to this query');
}
