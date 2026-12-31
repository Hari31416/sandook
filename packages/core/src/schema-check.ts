// Validates data against the JSON Schema subset in @sandook/sdk. It never runs code from a schema,
// and it gives up after a fixed number of steps, so a hostile schema cannot hang the core.
import { isJsonObject, own } from './json.js';

const MAX_PROBLEMS = 10;
const MAX_DEPTH = 100;
export const MAX_STEPS = 5_000_000;

class TooComplex extends Error {}

interface Run {
  steps: number;
}

/** Readable problems, empty when the value fits. `additionalProperties: false` is ignored. */
export function checkSchema(schema: unknown, value: unknown): string[] {
  const problems: string[] = [];
  try {
    check(schema, value, '', 0, problems, MAX_PROBLEMS, { steps: MAX_STEPS });
  } catch (error) {
    if (!(error instanceof TooComplex)) throw error;
    return ['record: too complex to check against this schema'];
  }
  return problems;
}

function spend(run: Run, steps: number): void {
  run.steps -= steps;
  if (run.steps < 0) throw new TooComplex();
}

function check(
  schema: unknown,
  value: unknown,
  path: string,
  depth: number,
  problems: string[],
  limit: number,
  run: Run,
): void {
  spend(run, 1);
  if (problems.length >= limit) return;
  const report = (text: string) => {
    if (problems.length < limit) problems.push(`${path || 'record'}: ${text}`);
  };
  if (!isJsonObject(schema) || depth > MAX_DEPTH) return report('the schema cannot be read');
  const rule = (keyword: string): unknown => own(schema as Record<string, unknown>, keyword);
  const child = (sub: unknown, item: unknown, at: string) =>
    check(sub, item, path ? `${path}.${at}` : at, depth + 1, problems, limit, run);

  const type = rule('type');
  if (type !== undefined) {
    const allowed: unknown[] = Array.isArray(type) ? type : [type];
    spend(run, allowed.length);
    if (!allowed.some((name) => isType(value, name))) {
      return report(`must be ${allowed.map(String).join(' or ')}`);
    }
  }
  const constant = rule('const');
  if (constant !== undefined && value !== constant) report(`must be ${JSON.stringify(constant)}`);
  const choices = rule('enum');
  if (Array.isArray(choices)) {
    spend(run, choices.length);
    if (!choices.includes(value)) report('is not one of the allowed values');
  }
  const branches = rule('anyOf');
  if (Array.isArray(branches)) {
    const fits = branches.some((branch) => {
      const found: string[] = [];
      check(branch, value, path, depth + 1, found, 1, run);
      return found.length === 0;
    });
    if (!fits) report('does not match any of the allowed forms');
  }

  if (typeof value === 'string') {
    const min = rule('minLength');
    const max = rule('maxLength');
    if (typeof min === 'number' || typeof max === 'number') {
      spend(run, value.length);
      const length = [...value].length;
      if (typeof min === 'number' && length < min) report(`shorter than ${min} characters`);
      if (typeof max === 'number' && length > max) report(`longer than ${max} characters`);
    }
  } else if (typeof value === 'number') {
    const bound = (keyword: string, fails: (limit: number) => boolean, text: string) => {
      const limit = rule(keyword);
      if (typeof limit === 'number' && fails(limit)) report(`${text} ${limit}`);
    };
    bound('minimum', (n) => value < n, 'must be at least');
    bound('maximum', (n) => value > n, 'must be at most');
    bound('exclusiveMinimum', (n) => value <= n, 'must be more than');
    bound('exclusiveMaximum', (n) => value >= n, 'must be less than');
  } else if (Array.isArray(value)) {
    const min = rule('minItems');
    const max = rule('maxItems');
    if (typeof min === 'number' && value.length < min) report(`needs at least ${min} items`);
    if (typeof max === 'number' && value.length > max) report(`has more than ${max} items`);
    const items = rule('items');
    if (items !== undefined) value.forEach((item, index) => child(items, item, String(index)));
  } else if (isJsonObject(value)) {
    const object = value as Record<string, unknown>;
    const required = rule('required');
    if (Array.isArray(required)) {
      spend(run, required.length);
      for (const name of required) {
        if (typeof name === 'string' && !Object.hasOwn(object, name)) report(`needs "${name}"`);
      }
    }
    const declared = rule('properties');
    const properties = isJsonObject(declared) ? (declared as Record<string, unknown>) : {};
    const names = Object.keys(properties);
    spend(run, names.length);
    for (const name of names) {
      if (Object.hasOwn(object, name)) child(properties[name], object[name], name);
    }
    const extra = rule('additionalProperties');
    if (isJsonObject(extra)) {
      for (const [name, item] of Object.entries(object)) {
        spend(run, 1);
        if (!Object.hasOwn(properties, name)) child(extra, item, name);
      }
    }
  }
}

function isType(value: unknown, type: unknown): boolean {
  switch (type) {
    case 'object':
      return isJsonObject(value);
    case 'array':
      return Array.isArray(value);
    case 'integer':
      return Number.isInteger(value);
    case 'number':
      return Number.isFinite(value);
    case 'null':
      return value === null;
    case 'string':
    case 'boolean':
      return typeof value === type;
    default:
      return false;
  }
}
