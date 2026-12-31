// File names and types come from outside. They are kept as bounded, plain text.

const MAX_NAME = 255;
// Control characters, and the marks that reorder text so "gpj.exe" can read as "exe.jpg".
const UNSAFE = /[\p{Cc}\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/;

export function cleanName(name: unknown): string {
  const text = typeof name === 'string' ? name.slice(0, 4 * MAX_NAME) : '';
  const clean = text.toWellFormed().replace(UNSAFE, '').trim();
  return [...clean].slice(0, MAX_NAME).join('') || 'file';
}

export function cleanMime(type: unknown): string {
  const essence = typeof type === 'string' ? type.split(';')[0]?.trim().toLowerCase() : '';
  return essence && MIME.test(essence) ? essence : 'application/octet-stream';
}
