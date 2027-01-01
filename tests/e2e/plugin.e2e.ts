// The example plugin, from installing it to removing it.
import type { FrameLocator, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import {
  addHabit,
  allowInstall,
  archived,
  expectHabits,
  goTo,
  habit,
  installed,
  navApp,
  offer,
  openHabits,
  shown,
  storedData,
} from './screens.js';
import { authorServer, shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let author: Awaited<ReturnType<typeof authorServer>>;
let chrome: Browser;
let page: Page;
let first: string;
let moved: string;

beforeAll(async () => {
  shell = await shellServer();
  author = await authorServer();
  chrome = await browser(shell.origin);
  first = await author.publish('first');
  page = await chrome.open('/settings/plugins');
});

afterAll(async () => {
  await chrome?.close();
  await author?.close();
  await shell?.close();
});

afterEach(() => expect(chrome.errors.splice(0)).toEqual([]));

const DATA = [
  'Exercise, not done, Streak: 0 days',
  'Read more, done, Streak: 1 day',
  'Water, 2 of 2 today, Streak: 1 day',
];

describe('the example plugin', () => {
  it('installs from its URL, with the permissions it was shown to ask', async () => {
    await allowInstall(page);
    const dialog = await offer(page, first);
    await shown(dialog.getByText('This plugin does not need any extra permissions.'));
    await shown(dialog.getByText(`URL: ${first}`));
    expect(await dialog.getByRole('listitem').count()).toBe(0);
    await dialog.getByRole('button', { name: 'Install plugin' }).click();
    await shown(page.getByText('Installed Habits.'));
    await shown(installed(page).getByText('Permissions: Own data only'));
  });

  it('does everything a habit tracker should, in its sandbox', async () => {
    const frame = await openHabits(page);
    await addHabit(frame, 'Read');
    await addHabit(frame, 'Water', 2);
    await addHabit(frame, 'Stretch');
    await addHabit(frame, 'Exercise');

    const read = habit(frame, 'Read');
    await read.getByRole('checkbox').check();
    await shown(read.getByText('Streak: 1 day'));
    await read.getByRole('checkbox').uncheck();
    await shown(read.getByText('Streak: 0 days'));
    await read.getByRole('checkbox').check();

    const water = habit(frame, 'Water');
    const add = water.getByRole('button', { name: 'Add one' });
    await add.click();
    await shown(water.getByText('1 of 2 today'));
    await add.click();
    await shown(water.getByText('2 of 2 today'));
    await add.click();
    await shown(water.getByText('3 of 2 today'));
    await water.getByRole('button', { name: 'Remove one' }).click();
    await shown(water.getByText('2 of 2 today'));

    await read.getByText('Rename').click();
    await read.getByLabel('New name').fill('Read more');
    await read.getByRole('button', { name: 'Save name' }).click();
    await shown(habit(frame, 'Read more'));

    await habit(frame, 'Stretch').getByRole('button', { name: 'Archive' }).click();
    await expectHabits(frame, DATA);
    expect(await archived(frame)).toEqual(['Stretch']);
    await frame.getByText('Archived', { exact: true }).click();
    await frame.getByRole('button', { name: 'Restore' }).click();
    await shown(habit(frame, 'Stretch'));
    await habit(frame, 'Stretch').getByRole('button', { name: 'Archive' }).click();
    await expectHabits(frame, DATA);
  });

  it('follows the theme', async () => {
    const background = (frame: FrameLocator) =>
      frame.locator('main').evaluate((main) => getComputedStyle(main).backgroundColor);
    await goTo(page, 'Appearance');
    await page.getByRole('radio', { name: 'Light' }).click();
    const light = await background(await openHabits(page));
    await goTo(page, 'Appearance');
    await page.getByRole('radio', { name: 'Dark' }).click();
    const frame = await openHabits(page);
    await expect.poll(() => background(frame)).not.toBe(light);
  });

  it('keeps its data over a reload', async () => {
    await page.reload();
    const frame = await openHabits(page);
    await expectHabits(frame, DATA);
    expect(await archived(frame)).toEqual(['Stretch']);
  });

  it('updates to a new version, asking again for what it newly wants', async () => {
    await goTo(page, 'Plugins');
    const check = page.getByRole('button', { name: 'Check for update' });
    await check.click();
    await shown(page.getByText('Habits is up to date.'));

    await author.publish('first', {
      manifest: { version: '0.2.0', permissions: ['search.all'] },
      ui: (code) => code.replace('No habits yet.', 'No habits yet!'),
    });
    await check.click();
    const dialog = page.getByRole('dialog');
    await shown(dialog.getByText('Version 0.1.1 to 0.2.0.'));
    const asked = dialog.getByRole('listitem');
    expect(await asked.count()).toBe(1);
    expect(await asked.textContent()).toContain('New');
    const title = (await asked.locator('span').first().textContent()) ?? '';
    await dialog.getByRole('button', { name: 'Approve and update' }).click();
    await shown(page.getByText('Updated Habits.'));
    await shown(installed(page).getByText(`Permissions: ${title}`, { exact: true }));
    await shown(installed(page).getByText('0.2.0', { exact: true }));

    const frame = await openHabits(page);
    await expectHabits(frame, DATA);
    // The new code is what runs.
    await frame.getByText('No habits yet!', { exact: true }).waitFor({ state: 'attached' });
  });

  it('moves to a new URL with its data', async () => {
    moved = await author.publish('moved', { manifest: { version: '0.2.0' } });
    await goTo(page, 'Plugins');
    await installed(page).getByRole('button', { name: 'Move', exact: true }).click();
    await page.getByLabel('New manifest URL').fill(moved);
    await page.getByRole('button', { name: 'Review move' }).click();
    const dialog = page.getByRole('dialog');
    await shown(dialog.getByText(`From: ${first}`));
    await shown(dialog.getByText(`To: ${moved}`));
    await dialog.getByRole('button', { name: 'Approve move' }).click();
    await shown(page.getByText('Moved Habits along with its data.'));
    expect(await installed(page).count()).toBe(1);
    await shown(installed(page).getByText(moved));
    await expectHabits(await openHabits(page), DATA);
  });

  const remove = async (choice: 'keep' | 'delete') => {
    await goTo(page, 'Plugins');
    await installed(page).getByRole('button', { name: 'Remove' }).click();
    const dialog = page.getByRole('dialog');
    await shown(dialog.getByText(/delete its \d+ records/));
    await dialog.getByRole('button', { name: `Remove and ${choice} data` }).click();
    await shown(page.getByText('No external plugins installed.'));
    expect(await navApp(page).count()).toBe(0);
  };

  const reinstall = async () => {
    await goTo(page, 'Plugins');
    const dialog = await offer(page, moved);
    await dialog.getByRole('button', { name: 'Install plugin' }).click();
    await shown(page.getByText('Installed Habits.'));
    return openHabits(page);
  };

  it('can be removed and its data kept for later', async () => {
    await remove('keep');
    // 4 habits, 3 checks, alongside built-in Notes with no records.
    expect(await storedData(page)).toEqual([
      'NotesNo records',
      expect.stringContaining('Not installed7 records'),
    ]);
    await expectHabits(await reinstall(), DATA);
  });

  it('can be removed with its data', async () => {
    await remove('delete');
    expect(await storedData(page)).toEqual(['NotesNo records']);
    const frame = await reinstall();
    await shown(frame.getByText('No habits yet.', { exact: false }));
    await expectHabits(frame, []);
  });

  it('leaves installed plugins running when installing is turned off', async () => {
    await goTo(page, 'Plugins');
    await page.getByRole('switch', { name: 'Allow installing plugins' }).click();
    await expect.poll(() => page.getByLabel('Manifest URL').count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Check for update' }).count()).toBe(0);
    await shown((await openHabits(page)).getByRole('button', { name: 'Add habit' }));
  });
});

describe('a URL that is not a plugin', () => {
  it('is refused with a message', async () => {
    await goTo(page, 'Plugins');
    await allowInstall(page);
    await page.getByLabel('Manifest URL').fill(`${author.origin}/nothing/manifest.json`);
    await page.getByRole('button', { name: 'Check plugin' }).click();
    await shown(page.getByRole('alert').getByText('The server answered 404.'));
    // The browser logs the failed request itself.
    expect(chrome.errors.splice(0)).toEqual([expect.stringMatching(/404.*nothing\/manifest/)]);
  });
});
