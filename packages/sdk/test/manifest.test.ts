import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseManifest } from '../src/index.js';

// The examples come from the contract itself, so doc and code cannot drift.
const contract = readFileSync(new URL('../../../docs/contracts.md', import.meta.url), 'utf8');
const examples = [...contract.matchAll(/^```json\n(.*?)^```/gms)].map(
  (match) => JSON.parse(match[1] ?? '') as { id: string },
);

const schema = {
  type: 'object',
  required: ['title'],
  properties: { title: { type: 'string', maxLength: 10 } },
};
const collection = {
  version: 1,
  merge: 'latest',
  schema,
  indexes: ['title'],
  search: { title: 'title', text: ['title'], route: '/item/{id}' },
};
const valid = {
  manifest: 1,
  id: 'sample',
  name: 'Sample',
  version: '1.0.0',
  sdk: 1,
  entry: { ui: 'ui.js', logic: 'logic.js' },
  collections: { items: collection },
  actions: [{ id: 'add', title: 'Add', accepts: ['text/plain', 'image/*'] }],
};

function problems(input: unknown): string {
  const result = parseManifest(input);
  return result.ok ? '' : result.problems.join('\n');
}

const withCollection = (change: object) => ({
  ...valid,
  collections: { items: { ...collection, ...change } },
});
const withSchema = (change: object) => withCollection({ schema: { ...schema, ...change } });
const withField = (field: object) => withSchema({ properties: { title: field } });
const withAction = (change: object) => ({
  ...valid,
  actions: [{ ...valid.actions[0], ...change }],
});

const access = { host: 'api.example.com', why: 'Gets the rates' };
const withNetwork = (change: object) => ({ ...valid, network: [{ ...access, ...change }] });

function nest(levels: number): object {
  return levels === 1 ? { type: 'string' } : { type: 'array', items: nest(levels - 1) };
}

describe('parseManifest', () => {
  it('finds the three examples in the contract', () => {
    expect(examples.map((example) => example.id)).toEqual(['notes', 'scan', 'habits']);
  });

  it.each(examples)('accepts the $id example', (example) => {
    expect(problems(example)).toBe('');
    const result = parseManifest(example);
    expect(result.ok && result.manifest).toEqual(example);
  });

  it('accepts the manifest in the plugin guide', () => {
    const guide = readFileSync(new URL('../../../docs/plugin-guide.md', import.meta.url), 'utf8');
    const block = /^```json\n(\{.*?)^```/ms.exec(guide)?.[1] ?? '';
    expect(problems(JSON.parse(block))).toBe('');
  });

  it('accepts the base used by the cases below', () => {
    expect(problems(valid)).toBe('');
  });

  it('accepts schema keywords inside the subset', () => {
    const field = {
      anyOf: [{ type: 'null' }, { enum: ['a', 1, true, null] }, { type: 'number', minimum: 0 }],
    };
    expect(problems(withField(field))).toBe('');
    expect(problems(withField(nest(15)))).toBe('');
  });

  it('accepts what Zod generates for plain fields', () => {
    const generated = z.toJSONSchema(
      z.object({
        title: z.string().max(10),
        note: z.string().nullable(),
        kind: z.literal('a'),
        count: z.int().optional(),
        tags: z.array(z.enum(['x', 'y'])),
      }),
    );
    expect(problems(withCollection({ schema: generated }))).toBe('');
  });

  it('leaves out top-level keys and categories it does not know, and names them', () => {
    const result = parseManifest({ ...valid, widgets: true, category: 'stuff' });
    expect(result).toEqual({ ok: true, manifest: valid, ignored: ['widgets', 'category'] });
  });

  const rejected: [string, unknown, RegExp][] = [
    ['not an object', 'text', /manifest: /],
    ['no JSON form', undefined, /JSON value/],
    ['wrong manifest version', { ...valid, manifest: 2 }, /^manifest: /],
    ['wrong sdk version', { ...valid, sdk: 2 }, /^sdk: /],
    ['id with capitals', { ...valid, id: 'Sample' }, /^id: /],
    ['id too short', { ...valid, id: 'a' }, /^id: /],
    ['id too long', { ...valid, id: `a${'b'.repeat(40)}` }, /^id: /],
    ['empty name', { ...valid, name: '' }, /^name: /],
    ['bad version', { ...valid, version: 'one' }, /semver/],
    ['no entry', { ...valid, entry: {}, actions: [] }, /needs "ui", "logic" or both/],
    ['entry on another host', { ...valid, entry: { ui: 'https://x.test/a.js' } }, /relative path/],
    ['entry outside the app', { ...valid, entry: { ui: '../a.js' } }, /relative path/],
    ['icon of another type', { ...valid, icon: 'icon.gif' }, /SVG or PNG/],
    ['unknown permission', { ...valid, permissions: ['network'] }, /permissions\.0/],
    ['repeated permission', { ...valid, permissions: ['ai.ocr', 'ai.ocr'] }, /twice/],
    ['network that is not a list', { ...valid, network: true }, /^network: /],
    ['unknown network key', withNetwork({ port: 1 }), /port/],
    ['network without a reason', withNetwork({ why: ' ' }), /one line/],
    ['a reason of two lines', withNetwork({ why: 'a\nb' }), /one line/],
    ['a reason that reverses text', withNetwork({ why: 'a\u202Eb' }), /one line/],
    ['a long reason', withNetwork({ why: 'x'.repeat(201) }), /network\.0\.why/],
    ['repeated host', { ...valid, network: [access, access] }, /network: .*twice/],
    ['unknown frame key', { ...valid, frame: { camera: true } }, /camera/],
    ['actions without logic', { ...valid, entry: { ui: 'ui.js' } }, /entry\.logic/],
    ['repeated action', { ...valid, actions: [valid.actions[0], valid.actions[0]] }, /twice/],
    ['action accepting nothing', withAction({ accepts: [] }), /accepts/],
    ['action accepting a non-MIME type', withAction({ accepts: ['pdf'] }), /MIME/],
    ['action accepting everything', withAction({ accepts: ['*/*'] }), /MIME/],
    ['bad collection name', { ...valid, collections: { 'a b': collection } }, /lowercase/],
    ['unknown collection key', withCollection({ serach: {} }), /serach/],
    ['collection version 0', withCollection({ version: 0 }), /version/],
    ['unknown merge', withCollection({ merge: 'crdt' }), /merge/],
    ['unknown index field', withCollection({ indexes: ['missing'] }), /indexes: "missing"/],
    ['index on an inherited name', withCollection({ indexes: ['toString'] }), /"toString"/],
    [
      'unknown search title',
      withCollection({ search: { title: 'no', route: '/a/{id}' } }),
      /search\.title/,
    ],
    [
      'unknown search text',
      withCollection({ search: { title: 'title', text: ['no'], route: '/a/{id}' } }),
      /search\.text/,
    ],
    ['unknown required field', withSchema({ required: ['missing'] }), /required: "missing"/],
    ['non-object record', withCollection({ schema: { type: 'string' } }), /must be an "object"/],
    ['$ref', withField({ $ref: '#/x' }), /\$ref/],
    ['pattern', withField({ type: 'string', pattern: '(a+)+$' }), /pattern: .*not supported/],
    ['unknown type', withField({ type: 'date' }), /type: must be one of/],
    ['unknown type in a list', withField({ type: ['string', 'date'] }), /type: must be one of/],
    ['empty type list', withField({ type: [] }), /type: must be one of/],
    ['object as const', withField({ const: {} }), /const/],
    ['negative length', withField({ type: 'string', maxLength: -1 }), /maxLength/],
    ['empty anyOf', withField({ anyOf: [] }), /anyOf/],
    ['object in enum', withField({ enum: [{}] }), /enum/],
    ['schema too deep', withField(nest(16)), /nested more than/],
    ['category that is not text', { ...valid, category: 1 }, /category/],
    ['manifest too large', { ...valid, description: 'x'.repeat(70_000) }, /larger than 64 KB/],
    ['__proto__ key', JSON.parse('{"__proto__": {}}'), /__proto__/],
  ];

  it.each(rejected)('rejects %s', (_name, input, expected) => {
    expect(problems(input)).toMatch(expected);
  });

  it.each(['api.example.com', 'a-1.example.co', 'xn--bcher-kva.example'])(
    'accepts the host %s',
    (host) => expect(problems(withNetwork({ host }))).toBe(''),
  );

  it.each([
    'https://api.example.com',
    'api.example.com:8443',
    'api.example.com/v1',
    '*.example.com',
    'API.example.com',
    'api.example.com.',
    'b\u00fccher.example',
    'user@example.com',
    'localhost',
    '127.0.0.1',
    '127.1',
    'a.0x7f',
    '[::1]',
    '-a.example.com',
    '',
  ])('rejects the host "%s"', (host) => {
    expect(problems(withNetwork({ host }))).toMatch(/network\.0\.host/);
  });

  it.each(['note/{id}', '/note', '//host/{id}', '/note/{id}/{other}', 'https://x.test/{id}'])(
    'rejects the route %s',
    (route) => {
      expect(problems(withCollection({ search: { title: 'title', route } }))).toMatch(
        /search\.route/,
      );
    },
  );

  it('reports several problems at once', () => {
    const result = parseManifest({ ...valid, id: 'X', version: '1', name: '' });
    expect(result.ok ? [] : result.problems).toHaveLength(3);
  });
});
