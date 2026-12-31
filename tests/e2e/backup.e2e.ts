// Export, wipe the site, restore.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, wipe, type Browser } from './browser.js';
import {
  addHabit,
  applyButton,
  exportBackup,
  expectHabits,
  habit,
  install,
  installed,
  openHabits,
  previewRestore,
  restore,
  shown,
  storedData,
  goTo,
} from './screens.js';
import { authorServer, shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let chrome: Browser;
let folder: string;

beforeAll(async () => {
  shell = await shellServer();
  chrome = await browser(shell.origin);
  folder = await mkdtemp(join(tmpdir(), 'sandook-e2e-backup-'));
});

afterAll(async () => {
  await chrome?.close();
  await shell?.close();
  await rm(folder, { recursive: true, force: true });
});

const READ = 'Read, done, Streak: 1 day';
const WATER = 'Water, 2 of 8 today, Streak: 0 days';
const DATA = [READ, WATER];

it('restores the same plugin and data after the site is wiped', async () => {
  const author = await authorServer();
  const url = await author.publish('habits');
  const file = join(folder, 'backup.sandook');

  let page = await chrome.open();
  await install(page, url);
  const frame = await openHabits(page);
  await addHabit(frame, 'Read');
  await addHabit(frame, 'Water', 8);
  await habit(frame, 'Read').getByRole('checkbox').check();
  await habit(frame, 'Water').getByRole('button', { name: 'Add one' }).click();
  await habit(frame, 'Water').getByRole('button', { name: 'Add one' }).click();
  await expectHabits(frame, DATA);
  await exportBackup(page, file);

  // The backup holds the code: its server is not needed again.
  await author.close();
  await wipe(chrome.context, shell.origin);
  page = await chrome.open();
  await shown(page.getByRole('heading', { name: 'Apps' }));
  expect(await storedData(page)).toEqual(['NotesNo records']);

  await previewRestore(page, file, 'Merge', 'not the passphrase');
  await shown(page.getByText('Wrong passphrase.'));
  expect(await applyButton(page).count()).toBe(0);
  expect(await storedData(page)).toEqual(['NotesNo records']);
  await goTo(page, 'Plugins');
  await shown(page.getByText('No external plugins installed.'));

  await restore(page, file);
  await goTo(page, 'Plugins');
  await shown(installed(page).getByText(url));
  await shown(installed(page).getByText('Permissions: Own data only'));
  const restored = await openHabits(page);
  await expectHabits(restored, DATA);

  // With data here, a wrong passphrase leaves it alone too, in the mode that would wipe.
  await addHabit(restored, 'Walk');
  await previewRestore(page, file, 'Replace', 'not the passphrase');
  await shown(page.getByText('Wrong passphrase.'));
  const untouched = [READ, 'Walk, not done, Streak: 0 days', WATER];
  await expectHabits(await openHabits(page), untouched);

  await restore(page, file, 'Replace');
  await expectHabits(await openHabits(page), DATA);
  expect(chrome.errors).toEqual([]);
});
