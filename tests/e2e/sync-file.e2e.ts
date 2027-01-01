// Two devices without a network that carry a sync file each way.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { addNote, expectNotes } from './devices.js';
import {
  addHabit,
  expectHabits,
  goTo,
  install,
  openHabits,
  PASSPHRASE,
  restore,
  storedData,
} from './screens.js';
import { authorServer, shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let author: Awaited<ReturnType<typeof authorServer>>;
let chromes: Browser[];
let folder: string;

beforeAll(async () => {
  [shell, author] = await Promise.all([shellServer(), authorServer()]);
  chromes = await Promise.all([browser(shell.origin), browser(shell.origin)]);
  folder = await mkdtemp(join(tmpdir(), 'sandook-e2e-sync-file-'));
});
afterAll(async () => {
  await Promise.all((chromes ?? []).map((chrome) => chrome.close()));
  await Promise.all([shell?.close(), author?.close()]);
  if (folder) await rm(folder, { recursive: true, force: true });
});

async function exportSyncFile(page: Page, to: string) {
  await goTo(page, 'Backup');
  await page.getByRole('radio', { name: /^Sync file/ }).check();
  await page.getByLabel('Passphrase', { exact: true }).first().fill(PASSPHRASE);
  await page.getByLabel('Confirm passphrase').fill(PASSPHRASE);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export encrypted sync file' }).click();
  await (await download).saveAs(to);
}

it('ends up with the same notes and habits on both', async () => {
  const [first, second] = chromes as [Browser, Browser];
  const url = await author.publish('habits');
  const a = await first.open();
  const b = await second.open();
  await addNote(a, 'Monsoon list', 'Umbrella');
  await install(a, url);
  await addHabit(await openHabits(a), 'Read');
  await addNote(b, 'Lake walk', 'Kingfisher');

  await exportSyncFile(a, join(folder, 'a.sandook'));
  await restore(b, join(folder, 'a.sandook'));
  // The plugin's data came, and its code did not.
  expect((await storedData(b)).some((row) => row.includes('Not installed'))).toBe(true);
  await install(b, url);
  await addHabit(await openHabits(b), 'Water');
  await exportSyncFile(b, join(folder, 'b.sandook'));
  await restore(a, join(folder, 'b.sandook'));

  for (const page of [a, b]) {
    await expectNotes(page, ['Monsoon list', 'Lake walk']);
    await expectHabits(await openHabits(page), [
      'Read, not done, Streak: 0 days',
      'Water, not done, Streak: 0 days',
    ]);
  }
  expect([...first.errors, ...second.errors]).toEqual([]);
});
