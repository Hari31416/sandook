import { SdkError, type Json } from '@sandook/sdk';

export type JsonObject = { [key: string]: Json };

const MAX_DEPTH = 100;

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A checked deep copy of untrusted input. Object properties that are `undefined` are left out.
 * Stops as soon as the copy would pass `maxBytes`, so a hostile value costs bounded work.
 */
export function toJson(input: unknown, maxBytes: number): Json {
  let budget = maxBytes;
  const spend = (bytes: number) => {
    budget -= bytes;
    if (budget < 0) throw new SdkError('invalid', `larger than ${maxBytes} bytes`);
  };
  const copy = (value: unknown, depth: number): Json => {
    if (depth > MAX_DEPTH) throw new SdkError('invalid', 'nested too deeply');
    if (value === null || typeof value === 'boolean') {
      spend(4);
      return value;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new SdkError('invalid', 'numbers must be finite');
      spend(String(value).length);
      return value;
    }
    if (typeof value === 'string') {
      spend(value.length > budget ? value.length : byteLength(JSON.stringify(value)));
      return value;
    }
    if (Array.isArray(value)) {
      spend(2 + value.length);
      return Array.from(value, (item) => copy(item, depth + 1));
    }
    const proto = typeof value === 'object' ? Object.getPrototypeOf(value) : undefined;
    // A plain object from another realm (a frame or worker) has a different Object.prototype.
    if (proto !== null && (proto === undefined || Object.getPrototypeOf(proto) !== null)) {
      throw new SdkError('invalid', 'only JSON values can be stored');
    }
    spend(2);
    const entries: [string, Json][] = [];
    for (const [key, item] of Object.entries(value as object)) {
      if (item === undefined) continue;
      if (key === '__proto__') throw new SdkError('invalid', '"__proto__" is not allowed as a key');
      spend(byteLength(JSON.stringify(key)) + 2);
      entries.push([key, copy(item, depth + 1)]);
    }
    return Object.fromEntries(entries);
  };
  return copy(input, 0);
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** JSON with sorted keys: equal values give equal text. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? '';
  const record = value as Record<string, unknown>;
  const parts = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`);
  return `{${parts.join(',')}}`;
}

export function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
