import type { FileInfo } from '@sandook/sdk';
import { expect, it } from 'vitest';
import { watchFiles } from '../src/files/watch-files.js';

const file = (id: string, here = true): FileInfo => ({
  id,
  name: id,
  mime: 'application/pdf',
  size: 1,
  createdAt: 0,
  here,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

it('says when content arrives, and reads the list once for many changes', async () => {
  let files = [file('a', false), file('b')];
  let reads = 0;
  let changed = () => {};
  const seen: string[][] = [];
  const stop = watchFiles(
    async () => (reads++, files),
    (fn) => ((changed = fn), () => {}),
    (ids) => seen.push(ids),
  );
  await settle();
  files = [file('a'), file('b')];
  for (let i = 0; i < 100; i++) changed();
  await settle();
  expect(seen).toEqual([['a']]);
  expect(reads).toBeLessThanOrEqual(3);

  // Nothing this app can see.
  changed();
  await settle();
  expect(seen).toHaveLength(1);

  files = [file('b')];
  changed();
  stop();
  await settle();
  expect(seen).toHaveLength(1);
});
