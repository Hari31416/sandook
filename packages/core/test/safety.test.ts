import { describe, expect, it } from 'vitest';
import { checkSchema } from '../src/schema-check.js';
import { APP, data, openStore } from './helpers.js';

describe('schema check', () => {
  const schema = {
    type: 'object',
    required: ['kind', 'list'],
    additionalProperties: false,
    properties: {
      kind: { const: 'a' },
      list: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 0 } },
      note: { type: ['string', 'null'], maxLength: 3 },
      pick: { enum: ['x', 'y'] },
      either: { anyOf: [{ type: 'boolean' }, { type: 'number', exclusiveMaximum: 5 }] },
      tags: { type: 'object', additionalProperties: { type: 'string' } },
    },
  };

  it('accepts what fits and keeps unknown fields', () => {
    const value = { kind: 'a', list: [1], note: '😀😀😀', unknown: 1, either: 4, pick: 'y' };
    expect(checkSchema(schema, value)).toEqual([]);
  });

  it('reports readable problems', () => {
    const value = { kind: 'b', list: [-1], note: 'long', pick: 'z', either: 5, tags: { a: 1 } };
    expect(checkSchema(schema, value)).toEqual([
      'kind: must be "a"',
      'list.0: must be at least 0',
      'note: longer than 3 characters',
      'pick: is not one of the allowed values',
      'either: does not match any of the allowed forms',
      'tags.a: must be string',
    ]);
    expect(checkSchema(schema, {})).toEqual(['record: needs "kind"', 'record: needs "list"']);
  });

  it('gives up on a schema built to hang it', () => {
    let nested: unknown = { type: 'string' };
    for (let i = 0; i < 14; i++) nested = { anyOf: [nested, nested, nested, nested] };
    const started = performance.now();
    expect(checkSchema(nested, 5)).toEqual(['record: too complex to check against this schema']);
    const wide = { type: 'array', items: { enum: Array.from({ length: 5000 }, (_, i) => i) } };
    expect(checkSchema(wide, Array(100_000).fill(4999))).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('survives nonsense and prototype names', () => {
    for (const bad of [null, 5, 'x', [], { type: 9 }, { properties: null }, { required: 'a' }]) {
      expect(() => checkSchema(bad, { a: 1 })).not.toThrow();
    }
    const named = JSON.parse('{"properties":{"__proto__":{"type":"string"}},"type":"object"}');
    expect(checkSchema(named, {})).toEqual([]);
    expect(checkSchema({ required: ['toString', 'constructor'] }, {})).toHaveLength(2);
    let deep: unknown = {};
    for (let i = 0; i < 10_000; i++) deep = { items: deep };
    let value: unknown = [];
    for (let i = 0; i < 200; i++) value = [value];
    expect(() => checkSchema(deep, value)).not.toThrow();
  });
});

describe('hostile data', () => {
  const circular: Record<string, unknown> = { title: 'x' };
  circular.self = circular;

  it.each<[string, unknown]>([
    ['a __proto__ key', JSON.parse('{"title":"x","__proto__":{"polluted":true}}')],
    ['a cycle', circular],
    ['a date', { title: 'x', at: new Date() }],
    ['a function', { title: 'x', run: () => 1 }],
    ['NaN', { title: 'x', rank: NaN }],
    ['a huge sparse array', { title: 'x', list: new Array(1e8) }],
  ])('refuses %s', async (_name, value) => {
    const store = await openStore();
    await expect(store.records(APP).put('plain', '1', value)).rejects.toMatchObject({
      code: 'invalid',
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('stores fields and IDs named like object internals', async () => {
    const store = await openStore();
    const records = store.records(APP);
    const value = data('x', { constructor: 'a', toString: 'b', hasOwnProperty: 'c' });
    for (const name of ['plain', 'fields', 'both']) {
      expect((await records.put(name, 'constructor', value)).data).toEqual(value);
    }
  });

  it('merges states that use object internals as names', async () => {
    const store = await openStore();
    const clock = '000000000000001-000000-constructor';
    const state = {
      app: APP,
      collection: 'both',
      id: '__proto__',
      state: {
        merge: 'keep-both' as const,
        schema: 1,
        versions: [{ device: 'constructor', n: 1, clock, data: data('x') }],
        seen: { constructor: 1 },
      },
    };
    await store.apply([state]);
    await store.apply([state]);
    expect((await store.records(APP).versions('both', '__proto__')).items).toHaveLength(1);
  });
});
