// Two tabs of one browser.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import {
  addHabit,
  expectHabits,
  goTo,
  habit,
  install,
  installed,
  navApp,
  openHabits,
  shown,
} from './screens.js';
import { authorServer, shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let author: Awaited<ReturnType<typeof authorServer>>;
let chrome: Browser;

beforeAll(async () => {
  shell = await shellServer();
  author = await authorServer();
  chrome = await browser(shell.origin);
});

afterAll(async () => {
  await chrome?.close();
  await author?.close();
  await shell?.close();
});

it('shows in one tab what changes in the other', async () => {
  const one = await chrome.open();
  const two = await chrome.open();
  await shown(two.getByRole('heading', { name: 'Your trunk is empty' }));

  await install(one, await author.publish('habits'));
  await shown(navApp(two));

  const first = await openHabits(one);
  const second = await openHabits(two);
  await addHabit(first, 'Read');
  await expectHabits(second, ['Read, not done, Streak: 0 days']);
  await habit(second, 'Read').getByRole('checkbox').check();
  await expectHabits(first, ['Read, done, Streak: 1 day']);
  await habit(first, 'Read').getByText('Rename').click();
  await habit(first, 'Read').getByLabel('New name').fill('Read a page');
  await habit(first, 'Read').getByRole('button', { name: 'Save name' }).click();
  await expectHabits(second, ['Read a page, done, Streak: 1 day']);

  await goTo(one, 'Plugins');
  await installed(one).getByRole('button', { name: 'Remove' }).click();
  await one.getByRole('button', { name: 'Remove and delete data' }).click();
  await shown(two.getByRole('heading', { name: 'App not found' }));
  expect(await two.locator('iframe').count()).toBe(0);
  expect(chrome.errors).toEqual([]);
});
