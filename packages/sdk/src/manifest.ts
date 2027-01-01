import { z } from 'zod';
import { isObject, schemaProblems } from './schema-subset.js';
import type { Category, Manifest } from './types.js';

const MAX_BYTES = 64 * 1024;

const permissions = ['search.all', 'ai.ocr', 'ai.embed', 'ai.generate'] as const;

const categories = [
  'writing',
  'tracking',
  'documents',
  'media',
  'converters',
  'developer',
  'games',
  'learning',
] as const;

export const isCategory = (value: unknown): value is Category =>
  (categories as readonly unknown[]).includes(value);

const text = (max: number) => z.string().min(1).max(max);
const matching = (pattern: RegExp, message: string) => z.string().regex(pattern, message);

const hostOf = (name: string) =>
  URL.canParse(`https://${name}/`) ? new URL(`https://${name}/`).hostname : undefined;

const appId = matching(/^[a-z][a-z0-9-]{1,39}$/, 'must match ^[a-z][a-z0-9-]{1,39}$');
const name = matching(
  /^[a-z][A-Za-z0-9-]{0,39}$/,
  'must start with a lowercase letter and use only letters, digits and "-" (40 at most)',
);
const semver = matching(
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/,
  'must be a semver version such as 1.2.0',
).max(64);
// Relative to the manifest: no scheme, leading slash or "..", so it cannot point elsewhere.
const file = text(200).refine(
  (path) => !/^\/|[:\\?#%]|(^|\/)\.\.(\/|$)/.test(path),
  'must be a relative path inside the app',
);
const mime = matching(
  /^[a-z0-9][a-z0-9!#$&^_.+-]*\/([a-z0-9][a-z0-9!#$&^_.+-]*|\*)$/,
  'must be a MIME type such as text/plain or image/*',
).max(127);
const route = matching(
  /^\/(?!\/)[A-Za-z0-9/_.~-]*\{id\}[A-Za-z0-9/_.~-]*$/,
  'must be a path such as /note/{id}',
).max(200);

// What the URL parser gives back for a host, so it can be compared as it is. No IP addresses: the last
// label of a name never starts with a digit.
const host = matching(
  /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?$/,
  'must be a host name such as api.example.com, in lower case',
)
  .max(253)
  .refine((name) => hostOf(name) === name, 'must be a valid host name');
const network = z.strictObject({
  host,
  // No control, line or direction characters, which could make the dialog show something else.
  why: text(200).refine(
    (why) => why.trim() !== '' && !/[\p{C}\p{Zl}\p{Zp}]/u.test(why),
    'must be one line of plain text',
  ),
});

const collection = z.strictObject({
  version: z.int().min(1),
  schema: z.record(z.string(), z.unknown()),
  merge: z.enum(['latest', 'latest-per-field', 'keep-both']),
  sync: z.boolean().optional(),
  indexes: z.array(z.string()).max(16).optional(),
  search: z
    .strictObject({ title: z.string(), text: z.array(z.string()).max(16).optional(), route })
    .optional(),
});

const action = z.strictObject({
  id: name,
  title: text(80),
  accepts: z.array(mime).min(1).max(32),
  returns: z.array(mime).max(32).optional(),
});

// Not strict: see `dropUnknown`.
const manifest = z.object({
  manifest: z.literal(1),
  id: appId,
  name: text(60),
  version: semver,
  sdk: z.literal(1),
  description: z.string().max(500).optional(),
  category: z.enum(categories).optional(),
  icon: file.regex(/\.(svg|png)$/i, 'must be an SVG or PNG file').optional(),
  entry: z
    .strictObject({ ui: file.optional(), logic: file.optional() })
    .refine((entry) => entry.ui || entry.logic, 'needs "ui", "logic" or both'),
  permissions: z.array(z.enum(permissions)).max(permissions.length).optional(),
  network: z.array(network).max(16).optional(),
  frame: z
    .strictObject({ isolated: z.boolean().optional(), clipboardWrite: z.boolean().optional() })
    .optional(),
  collections: z.record(name, collection).optional(),
  actions: z.array(action).max(32).optional(),
});

/** `ignored` names what a newer shell may know and this one left out of the manifest. */
export type ManifestResult =
  { ok: true; manifest: Manifest; ignored: string[] } | { ok: false; problems: string[] };

/** Validates untrusted JSON. The result is a copy, detached from the input. */
export function parseManifest(input: unknown): ManifestResult {
  let json: string | undefined;
  try {
    json = JSON.stringify(input);
  } catch {
    json = undefined;
  }
  if (json === undefined) return failed(['manifest: must be a JSON value']);
  if (new TextEncoder().encode(json).length > MAX_BYTES) {
    return failed([`manifest: larger than ${MAX_BYTES / 1024} KB`]);
  }

  // A "__proto__" key is dropped or misread by later object handling, so refuse it up front.
  let hasProtoKey = false;
  const copy: unknown = JSON.parse(json, (key, value: unknown) => {
    hasProtoKey ||= key === '__proto__';
    return value;
  });
  if (hasProtoKey) return failed(['manifest: "__proto__" is not allowed as a key']);

  const { known, ignored } = dropUnknown(copy);
  const shape = manifest.safeParse(known);
  const problems = shape.success
    ? []
    : shape.error.issues.map(
        (issue) => `${issue.path.join('.') || 'manifest'}: ${describe(issue)}`,
      );
  problems.push(...crossChecks(known));
  return problems.length ? failed(problems) : { ok: true, manifest: known as Manifest, ignored };
}

/**
 * Takes out top-level keys and a category this version does not know, so an app that uses a later
 * addition still installs. They are not kept: a stored key must not start to count after a shell
 * update without the user seeing it.
 */
function dropUnknown(input: unknown): { known: unknown; ignored: string[] } {
  if (!isObject(input)) return { known: input, ignored: [] };
  const isKnown = (key: string, value: unknown) =>
    Object.hasOwn(manifest.shape, key) &&
    (key !== 'category' ||
      typeof value !== 'string' ||
      (categories as readonly string[]).includes(value));
  const entries = Object.entries(input);
  return {
    known: Object.fromEntries(entries.filter(([key, value]) => isKnown(key, value))),
    // They are shown to the user, so a long list must not push the permissions out of sight.
    ignored: entries
      .filter(([key, value]) => !isKnown(key, value))
      .slice(0, 10)
      .map(([key]) => key.slice(0, 40)),
  };
}

function failed(problems: string[]): ManifestResult {
  return { ok: false, problems };
}

function describe(issue: z.core.$ZodIssue): string {
  // For a bad record key, zod keeps the useful message one level down.
  return issue.code === 'invalid_key' ? (issue.issues[0]?.message ?? issue.message) : issue.message;
}

/** Rules that span fields. Runs on unchecked input, so every problem is reported at once. */
function crossChecks(input: unknown): string[] {
  if (!isObject(input)) return [];
  const problems: string[] = [];

  const collections = isObject(input.collections) ? input.collections : {};
  for (const [key, value] of Object.entries(collections)) {
    if (!isObject(value) || !isObject(value.schema)) continue;
    const at = `collections.${key}`;
    const { schema, indexes, search } = value;
    problems.push(...schemaProblems(schema, `${at}.schema`));
    if (schema.type !== 'object') problems.push(`${at}.schema.type: a record must be an "object"`);

    const fields = isObject(schema.properties) ? schema.properties : {};
    const needField = (field: unknown, where: string) => {
      if (typeof field === 'string' && !Object.hasOwn(fields, field)) {
        problems.push(`${at}.${where}: "${field}" is not a field in the schema`);
      }
    };
    if (Array.isArray(indexes)) {
      indexes.forEach((field) => needField(field, 'indexes'));
      problems.push(...repeated(indexes, `${at}.indexes`));
    }
    if (isObject(search)) {
      needField(search.title, 'search.title');
      if (Array.isArray(search.text)) search.text.forEach((f) => needField(f, 'search.text'));
    }
  }

  if (Array.isArray(input.permissions)) {
    problems.push(...repeated(input.permissions, 'permissions'));
  }
  if (Array.isArray(input.network)) {
    const hosts = input.network.map((item) => (isObject(item) ? item.host : undefined));
    problems.push(...repeated(hosts, 'network'));
  }
  if (Array.isArray(input.actions) && input.actions.length > 0) {
    if (!isObject(input.entry) || !input.entry.logic) {
      problems.push('actions: need "entry.logic" to run them');
    }
    const ids = input.actions.map((item) => (isObject(item) ? item.id : undefined));
    problems.push(...repeated(ids, 'actions'));
  }
  return problems;
}

function repeated(values: unknown[], at: string): string[] {
  const duplicates = values.filter(
    (value, index) => typeof value === 'string' && values.indexOf(value) !== index,
  );
  return [...new Set(duplicates)].map((value) => `${at}: "${String(value)}" appears twice`);
}
