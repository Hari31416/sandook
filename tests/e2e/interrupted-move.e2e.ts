// The page closes in the middle of moving a plugin, and the shell starts again.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { arm, cutAfter } from './interrupted.js';
import {
  addHabit,
  expectHabits,
  goTo,
  habit,
  install,
  installed,
  openHabits,
  shown,
  storedData,
} from './screens.js';
import { authorServer, shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let author: Awaited<ReturnType<typeof authorServer>>;
let chrome: Browser;

beforeAll(async () => {
  shell = await shellServer();
  author = await authorServer();
  chrome = await browser(shell.origin);
  await arm(chrome.context);
});

afterAll(async () => {
  await chrome?.close();
  await author?.close();
  await shell?.close();
});

const DATA = ['Read, done, Streak: 1 day'];

it('leaves one plugin with all its data, wherever it was cut', async () => {
  let url = await author.publish('p0');
  const setup = await chrome.open();
  await install(setup, url);
  const frame = await openHabits(setup);
  await addHabit(frame, 'Read');
  await habit(frame, 'Read').getByRole('checkbox').check();
  await expectHabits(frame, DATA);
  await setup.close();

  let cuts = 0;
  for (let writes = 1; ; writes++) {
    const target = await author.publish(`p${writes}`);
    const page = await chrome.open('/settings/plugins');
    await installed(page).getByRole('button', { name: 'Move', exact: true }).click();
    await page.getByLabel('New manifest URL').fill(target);
    await page.getByRole('button', { name: 'Review move' }).click();
    const approve = page.getByRole('button', { name: 'Approve move' });
    await shown(approve);
    const interrupted = await cutAfter(
      page,
      writes,
      () => approve.click(),
      () => shown(page.getByText('Moved Habits and carried its data over.')),
    );

    const next = await chrome.open('/settings/plugins');
    await shown(installed(next).first());
    expect(await installed(next).count(), `installed after write ${writes}`).toBe(1);
    const now = (await installed(next).locator('p.font-mono').textContent()) ?? '';
    expect([url, target], `where it is after write ${writes}`).toContain(now);
    url = now;
    // One habit and one check, all under the installed plugin, alongside built-in Notes.
    expect(await storedData(next)).toEqual(['NotesNo records', 'Habits2 records']);
    await expectHabits(await openHabits(next), DATA);
    await goTo(next, 'Appearance');
    await next.close();
    if (!interrupted) {
      expect(url).toBe(target);
      break;
    }
    cuts++;
  }
  // Saving the new plugin, carrying records and files, dropping the old one.
  expect(cuts).toBeGreaterThanOrEqual(3);
  expect(chrome.errors).toEqual([]);
});
