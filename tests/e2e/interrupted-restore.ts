// The page closes in the middle of a restore, and the shell starts again. Each mode has a test file
// of its own, so the two run side by side.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, wipe, type Browser } from './browser.js';
import { arm, cutAfter } from './interrupted.js';
import {
  addHabit,
  applyButton,
  exportBackup,
  expectHabits,
  habit,
  install,
  openHabits,
  previewRestore,
  restore,
  shown,
  storedData,
} from './screens.js';
import { authorServer, shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let author: Awaited<ReturnType<typeof authorServer>>;
let chrome: Browser;
let folder: string;
let file: string;
let url: string;

/** 2 habits and 1 check. */
const DATA = ['Read, done, Streak: 1 day', 'Run, not done, Streak: 0 days'];

async function setup() {
  shell = await shellServer();
  author = await authorServer();
  chrome = await browser(shell.origin);
  await arm(chrome.context);
  folder = await mkdtemp(join(tmpdir(), 'sandook-e2e-restore-'));
  file = join(folder, 'backup.sandook');
  url = await author.publish('habits');
  const page = await chrome.open();
  await install(page, url);
  const frame = await openHabits(page);
  await addHabit(frame, 'Read');
  await addHabit(frame, 'Run');
  await habit(frame, 'Read').getByRole('checkbox').check();
  await shown(habit(frame, 'Read').getByText('Streak: 1 day'));
  await exportBackup(page, file);
}

async function teardown() {
  await chrome?.close();
  await author?.close();
  await shell?.close();
  await rm(folder, { recursive: true, force: true });
}

/** A device with data of its own, which "replace" is to get rid of. */
async function otherData() {
  const page = await chrome.open();
  await install(page, url);
  const frame = await openHabits(page);
  await addHabit(frame, 'Walk');
  await page.close();
}

const MODES = {
  Merge: { prepare: async () => {}, before: [] as string[] },
  Replace: { prepare: otherData, before: ['1 record'] },
};

export function testRestoreCutShort(mode: keyof typeof MODES) {
  const { prepare, before } = MODES[mode];

  beforeAll(setup);
  afterAll(teardown);

  it(`a restore cut short, ${mode}: keeps the old data or the new, never part`, async () => {
    let cuts = 0;
    for (let writes = 1; ; writes++) {
      await wipe(chrome.context, shell.origin);
      await prepare();
      const page = await chrome.open();
      await previewRestore(page, file, mode);
      await shown(applyButton(page));
      const interrupted = await cutAfter(
        page,
        writes,
        () => applyButton(page).click(),
        () => shown(page.getByText(/^The backup has (been merged|replaced)/)),
      );

      const next = await chrome.open();
      // All of the old records or all of the new, alongside built-in Notes with no records.
      const rows = await storedData(next);
      expect(rows, `after write ${writes}`).toContain('NotesNo records');
      const data = rows
        .filter((row) => row !== 'NotesNo records')
        .map((row) => /\d+ records?$/.exec(row)?.[0]);
      expect([before, ['3 records']], `after write ${writes}`).toContainEqual(data);
      // Doing it again finishes the job.
      await restore(next, file, mode);
      await expectHabits(await openHabits(next), DATA);
      await next.close();
      if (!interrupted) break;
      cuts++;
    }
    expect(cuts).toBeGreaterThanOrEqual(2);
    expect(chrome.errors).toEqual([]);
  });
}
