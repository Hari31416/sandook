// `Rec.base`, opaque to apps: the record's revision, and for `keep-both` also which versions the
// reader saw, so that a stale put can replace those and no others.
import type { MergeStrategy } from '@sandook/sdk';
import { dot } from '../merge/merge.js';
import type { Version } from '../merge/state.js';

export const makeBase = (rev: string, covered?: Version[]): string =>
  covered ? JSON.stringify([rev, ...covered.map(dot)]) : rev;

/** Text that is no base of this kind matches no revision and covers nothing. */
export function readBase(
  base: string,
  merge: MergeStrategy,
): { rev: string; covers: Set<string> | undefined } {
  if (merge !== 'keep-both') return { rev: base, covers: undefined };
  let parts: unknown;
  try {
    parts = JSON.parse(base);
  } catch {
    parts = undefined;
  }
  const [rev, ...covered] = Array.isArray(parts) ? (parts as unknown[]).map(String) : [''];
  return { rev: rev ?? '', covers: new Set(covered) };
}
