// Checks that a collection schema stays within the part of JSON Schema that core validates.
// No $ref and no pattern: a hostile regular expression can hang the core.

const MAX_DEPTH = 16;

const types = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'];
const counts = ['minLength', 'maxLength', 'minItems', 'maxItems'];
const bounds = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'];
const notes = ['$schema', 'title', 'description'];

export function schemaProblems(schema: unknown, at: string, depth = 1): string[] {
  if (!isObject(schema)) return [`${at}: a schema must be an object`];
  if (depth > MAX_DEPTH) return [`${at}: nested more than ${MAX_DEPTH} levels`];

  const problems: string[] = [];
  const nested = (child: unknown, path: string) => {
    problems.push(...schemaProblems(child, path, depth + 1));
  };
  const expect = (ok: boolean, keyword: string, what: string) => {
    if (!ok) problems.push(`${at}.${keyword}: must be ${what}`);
  };

  for (const [keyword, value] of Object.entries(schema)) {
    if (keyword === 'type') {
      // A list such as ["string", "null"] is what Zod generates for a nullable field.
      const listed: unknown[] = Array.isArray(value) ? value : [value];
      const ok = listed.length > 0 && listed.every((type) => types.includes(type as string));
      expect(ok, keyword, `one of ${types.join(', ')}, or a list of them`);
    } else if (keyword === 'const') {
      expect(isPrimitive(value), keyword, 'a string, number, boolean or null');
    } else if (keyword === 'properties') {
      if (!isObject(value)) expect(false, keyword, 'an object');
      else
        for (const [name, child] of Object.entries(value))
          nested(child, `${at}.properties.${name}`);
    } else if (keyword === 'required') {
      expect(isStringList(value), keyword, 'a list of field names');
    } else if (keyword === 'additionalProperties') {
      if (typeof value !== 'boolean') nested(value, `${at}.${keyword}`);
    } else if (keyword === 'items') {
      nested(value, `${at}.items`);
    } else if (keyword === 'anyOf') {
      if (!Array.isArray(value) || value.length === 0) expect(false, keyword, 'a non-empty list');
      else value.forEach((child, index) => nested(child, `${at}.anyOf.${index}`));
    } else if (keyword === 'enum') {
      const ok = Array.isArray(value) && value.length > 0 && value.every(isPrimitive);
      expect(ok, keyword, 'a non-empty list of strings, numbers, booleans or null');
    } else if (counts.includes(keyword)) {
      expect(
        Number.isInteger(value) && (value as number) >= 0,
        keyword,
        'a whole number, 0 or more',
      );
    } else if (bounds.includes(keyword)) {
      expect(typeof value === 'number', keyword, 'a number');
    } else if (notes.includes(keyword)) {
      expect(typeof value === 'string', keyword, 'text');
    } else {
      problems.push(`${at}.${keyword}: this JSON Schema keyword is not supported`);
    }
  }

  if (isStringList(schema.required)) {
    const properties = isObject(schema.properties) ? schema.properties : {};
    for (const name of schema.required) {
      if (!Object.hasOwn(properties, name)) {
        problems.push(`${at}.required: "${name}" is not listed in properties`);
      }
    }
  }
  return problems;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isPrimitive(value: unknown): boolean {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}
