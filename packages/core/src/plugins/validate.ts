// Checks for values that come from plugin code. Everything here fails with `invalid`.
import {
  SdkError,
  type ActionResult,
  type Item,
  type NetRequest,
  type PutOptions,
  type Query,
  type Write,
} from '@sandook/sdk';

/** "1 MB" for one record or one text item. Core applies the exact rule; this never refuses less. */
const MAX_VALUE_BYTES = 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_WRITES = 1000;
const MAX_ITEMS = 1000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function invalid(message: string): never {
  throw new SdkError('invalid', message);
}

/**
 * Size, depth and key check for JSON-like values. The size is a lower bound of the JSON length, and
 * every visited value counts, so shared or cyclic references cannot make the walk run long.
 */
export function checkValue(value: unknown): void {
  let budget = MAX_VALUE_BYTES;
  const spend = (bytes: number) => {
    budget -= bytes;
    if (budget < 0) invalid('The value is larger than 1 MB.');
  };
  const walk = (item: unknown, depth: number) => {
    if (depth > MAX_DEPTH) invalid('The value is nested too deeply.');
    if (typeof item === 'string') return spend(item.length + 2);
    if (item === null || item === undefined) return spend(1);
    if (typeof item === 'number' || typeof item === 'boolean') return spend(1);
    if (typeof item !== 'object') return invalid('Only JSON values are allowed.');
    if (Array.isArray(item)) {
      spend(2 + item.length);
    } else {
      const prototype = Object.getPrototypeOf(item) as unknown;
      if (prototype !== Object.prototype && prototype !== null) {
        invalid('Only JSON values are allowed.');
      }
      spend(2);
    }
    for (const key of Object.keys(item)) {
      if (FORBIDDEN_KEYS.has(key)) invalid(`"${key}" is not allowed as a key.`);
      if (!Array.isArray(item)) spend(key.length + 3);
      walk((item as Record<string, unknown>)[key], depth + 1);
    }
  };
  walk(value, 0);
}

/** A plain object with no keys beyond `allowed`. */
export function shape(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalid('Expected an object.');
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) invalid('Unknown property.');
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown, max = 1024): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    return invalid('Expected a non-empty string.');
  }
  return value;
}

function optional<T>(value: unknown, check: (value: unknown) => T): T | undefined {
  return value === undefined ? undefined : check(value);
}

/** Drops keys whose value is undefined, so optional properties stay optional. */
function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

function record(value: unknown): Record<string, never> {
  checkValue(value);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalid('Expected an object.');
  }
  return value as Record<string, never>;
}

/** A `keep-both` base names every version it covers, so it can be long. */
const base = (value: unknown) => text(value, 64 * 1024);

function stale(value: unknown): 'fail' | 'keep-both' {
  if (value !== 'fail' && value !== 'keep-both') return invalid('Unknown "stale" option.');
  return value;
}

export function writeOptions(value: unknown): { base?: string } | undefined {
  return optional(value, (given) => {
    const options = shape(given, ['base']);
    return defined({ base: optional(options.base, base) }) as { base?: string };
  });
}

export function putOptions(value: unknown): PutOptions | undefined {
  return optional(value, (given) => {
    const options = shape(given, ['base', 'stale']);
    return defined({
      base: optional(options.base, base),
      stale: optional(options.stale, stale),
    }) as PutOptions;
  });
}

export function query(value: unknown): Query | undefined {
  return optional(value, (given) => {
    const keys = ['index', 'equals', 'from', 'to', 'order', 'limit', 'cursor'];
    const { index, equals, from, to, order, limit, cursor } = shape(given, keys);
    [equals, from, to].forEach(checkValue);
    if (order !== undefined && order !== 'asc' && order !== 'desc') invalid('Unknown order.');
    if (limit !== undefined && !isCount(limit, 1000)) invalid('"limit" must be 1 to 1,000.');
    return defined({
      index: optional(index, text),
      equals,
      from,
      to,
      order,
      limit,
      cursor: optional(cursor, (c) => text(c, 4096)),
    }) as Query;
  });
}

export function data(value: unknown) {
  return record(value);
}

export function writes(value: unknown): Write[] {
  if (!Array.isArray(value) || value.length > MAX_WRITES) {
    return invalid('A batch holds at most 1,000 writes.');
  }
  return value.map((given): Write => {
    const { op } = shape(given, ['op', 'collection', 'id', 'data', 'fields', 'base', 'stale']);
    const extra =
      op === 'put' ? ['data', 'base', 'stale'] : op === 'update' ? ['fields'] : ['base'];
    const write = shape(given, ['op', 'collection', 'id', ...extra]);
    const collection = text(write.collection);
    const id = text(write.id);
    const read = defined({ base: optional(write.base, base) }) as { base?: string };
    if (op === 'put') {
      const options = defined({ stale: optional(write.stale, stale) }) as PutOptions;
      return { op, collection, id, data: record(write.data), ...read, ...options };
    }
    if (op === 'update') return { op, collection, id, fields: record(write.fields) };
    if (op === 'delete') return { op, collection, id, ...read };
    return invalid('Unknown write.');
  });
}

export function items(value: unknown): Item[] {
  if (!Array.isArray(value) || value.length > MAX_ITEMS)
    return invalid('Expected a list of items.');
  return value.map((given): Item => {
    const { kind } = shape(given, ['kind', 'mime', 'text', 'fileId']);
    if (kind === 'file') {
      const item = shape(given, ['kind', 'mime', 'fileId']);
      return { kind, mime: text(item.mime, 127), fileId: text(item.fileId) };
    }
    if (kind !== 'text') return invalid('Unknown item.');
    const item = shape(given, ['kind', 'mime', 'text']);
    if (typeof item.text !== 'string' || item.text.length > MAX_VALUE_BYTES) {
      return invalid('A text item is limited to 1 MB.');
    }
    return { kind, mime: text(item.mime, 127), text: item.text };
  });
}

export function routePath(value: unknown): string {
  const path = text(value, 2000);
  // eslint-disable-next-line no-control-regex
  if (!/^\/(?!\/)[^\\\u0000-\u001f]*$/.test(path)) invalid('A route starts with one "/".');
  return path;
}

export function actionResult(value: unknown): ActionResult {
  const result = shape(value ?? {}, ['items', 'open']);
  return defined({
    items: optional(result.items, items),
    open: optional(result.open, routePath),
  }) as ActionResult;
}

export function isCount(value: unknown, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max;
}

export function searchOptions(value: unknown): { limit?: number; all?: boolean } | undefined {
  return optional(value, (given) => {
    const { limit, all } = shape(given, ['limit', 'all']);
    if (limit !== undefined && !isCount(limit, 1000)) invalid('"limit" must be 1 to 1,000.');
    if (all !== undefined && typeof all !== 'boolean') invalid('"all" must be true or false.');
    return defined({ limit, all }) as { limit?: number; all?: boolean };
  });
}

/** Only the shape. `net.fetch` checks the values, for internal apps too. */
export function netOptions(value: unknown): NetRequest | undefined {
  return optional(value, (given) => {
    const { method, headers, body } = shape(given, ['method', 'headers', 'body']);
    return defined({ method, headers: optional(headers, record), body }) as NetRequest;
  });
}

export function pickOptions(value: unknown): { accept?: string[]; multiple?: boolean } | undefined {
  return optional(value, (given) => {
    const { accept, multiple } = shape(given, ['accept', 'multiple']);
    if (accept !== undefined && (!Array.isArray(accept) || accept.length > 32)) {
      invalid('"accept" is a list of types.');
    }
    if (multiple !== undefined && typeof multiple !== 'boolean') invalid('"multiple" is a flag.');
    return defined({
      accept: (accept as unknown[] | undefined)?.map((mime) => text(mime, 127)),
      multiple,
    }) as { accept?: string[]; multiple?: boolean };
  });
}
