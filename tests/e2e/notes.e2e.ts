// Notes internal app: lazy loading, CRUD, search, backup/restore with attachment, conflicts, fast leave.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, wipe, type Browser } from './browser.js';
import { exportBackup, restore, shown } from './screens.js';
import { shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let chrome: Browser;
let folder: string;
let imagePath: string;

// Valid 1x1 peacock-teal PNG.
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

beforeAll(async () => {
  shell = await shellServer();
  chrome = await browser(shell.origin);
  folder = await mkdtemp(join(tmpdir(), 'sandook-e2e-notes-'));
  imagePath = join(folder, 'dot.png');
  await writeFile(imagePath, PNG_BYTES);
});

afterAll(async () => {
  await chrome?.close();
  await shell?.close();
  await rm(folder, { recursive: true, force: true });
});

async function openNotes(page: Page) {
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Notes' })
    .click();
  await shown(page.getByRole('heading', { name: 'Notes' }));
}

async function saveNoteBody(page: Page, text: string) {
  await page.getByLabel('Note body').fill(text);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await shown(page.getByText('Saved', { exact: true }));
  await expect.poll(() => page.getByText('Unsaved', { exact: true }).count()).toBe(0);
  await expect.poll(() => page.getByText('Saving...', { exact: true }).count()).toBe(0);
}

it('creates, edits, reloads, searches, shows literal raw HTML, and blocks remote images without downloading Notes at startup', async () => {
  const page = await chrome.context.newPage();
  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  await page.goto(shell.origin);

  await shown(page.getByRole('heading', { name: 'Apps' }));
  await page.waitForLoadState('networkidle');
  const beforeOpen = requests.filter((url) => url.startsWith(shell.origin) && url.endsWith('.js'));
  expect(beforeOpen).toHaveLength(1);

  await openNotes(page);
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel('Note title').fill('Field log');
  await page
    .getByLabel('Note body')
    .fill(
      'Saw **indigo** heron.\n\n<script>window.__xss = 1</script>\n\n![tracker](https://evil.invalid/pixel.png)',
    );
  await shown(page.getByText('Saved', { exact: true }));
  expect(await page.getByRole('button', { name: 'Compare versions' }).count()).toBe(0);

  await page.getByRole('button', { name: 'Preview' }).click();
  await shown(page.getByText('Remote image not loaded: tracker'));
  await shown(page.getByText('<script>window.__xss = 1</script>'));
  expect(await page.locator('article script').count()).toBe(0);
  expect(requests.some((url) => url.includes('evil.invalid'))).toBe(false);

  await page.reload();
  await shown(page.getByRole('list', { name: 'Notes' }).getByText('Field log'));

  await page.getByLabel('Search notes').fill('heron');
  await shown(page.getByRole('list', { name: 'Search results' }).getByText('Field log'));
  await page.close();
  expect(chrome.errors).toEqual([]);
});

it('keeps fast typing when leaving the note immediately and after reload', async () => {
  await wipe(chrome.context, shell.origin);
  const page = await chrome.open();
  await openNotes(page);

  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel('Note title').fill('Quick note');
  await page.getByLabel('Note body').fill('Typed fast and left at once');

  // Leave immediately before the 450 ms autosave debounce timer fires.
  await page
    .getByRole('navigation', { name: 'Primary' })
    .locator('..')
    .getByRole('button', { name: 'Settings' })
    .click();
  await shown(page.getByRole('heading', { name: 'Settings' }));

  await page.reload();
  await openNotes(page);
  await page
    .getByRole('list', { name: 'Notes' })
    .getByRole('button', { name: /Quick note/ })
    .click();
  await expect
    .poll(() => page.getByLabel('Note body').inputValue())
    .toBe('Typed fast and left at once');
  await page.close();
  expect(chrome.errors).toEqual([]);
});

it('keeps a note and its image attachment across backup, wiped storage, and restore', async () => {
  const backupFile = join(folder, 'notes-backup.sandook');
  await wipe(chrome.context, shell.origin);

  let page = await chrome.open();
  await openNotes(page);
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel('Note title').fill('Sketch note');
  await page.getByLabel('Note body').fill('Attached drawing below.');
  await shown(page.getByText('Saved', { exact: true }));

  await page.getByRole('button', { name: 'Attach file' }).click();
  const dialog = page.getByRole('dialog');
  await shown(dialog);
  await dialog.locator('input[type="file"]').setInputFiles(imagePath);
  await dialog.getByRole('button', { name: 'Use 1 file' }).click();
  await shown(
    page.getByRole('region', { name: 'Attachments' }).getByText('dot.png', { exact: true }),
  );
  await shown(page.getByText('Saved', { exact: true }));

  await exportBackup(page, backupFile);

  await wipe(chrome.context, shell.origin);
  page = await chrome.open();
  await restore(page, backupFile);

  await openNotes(page);
  await page
    .getByRole('list', { name: 'Notes' })
    .getByRole('button', { name: /Sketch note/ })
    .click();
  await shown(
    page.getByRole('region', { name: 'Attachments' }).getByText('dot.png', { exact: true }),
  );
  await page.getByRole('button', { name: 'Preview' }).click();
  const img = page.getByRole('article').getByRole('img', { name: 'dot.png' });
  await shown(img);
  const loadedWidth = await img.evaluate((el: HTMLImageElement) => el.naturalWidth);
  expect(loadedWidth).toBeGreaterThan(0);

  await page.close();
  expect(chrome.errors).toEqual([]);
});

it('stores two versions when two tabs edit concurrently and loses nothing when leaving during a conflict', async () => {
  await wipe(chrome.context, shell.origin);
  const backupOther = join(folder, 'other-device.sandook');

  // Create a shared starting note.
  const one = await chrome.open();
  await openNotes(one);
  await one.getByRole('button', { name: 'New note' }).first().click();
  await one.getByLabel('Note title').fill('Shared');
  await saveNoteBody(one, 'Start');
  const noteUrl = one.url();

  // Part A: two tabs editing the same note concurrently store both versions cleanly.
  const two = await chrome.open();
  await two.goto(noteUrl);
  await shown(two.getByLabel('Note body'));

  // Tab 2 starts editing (450 ms debounce) while Tab 1 saves immediately via pagehide.
  await two.getByLabel('Note body').fill('Start\nFrom tab two');
  await saveNoteBody(one, 'Start\nFrom tab one');

  // Non-blocking notice appears in Tab 2 without replacing or wiping Tab 2's textarea.
  await shown(two.getByRole('button', { name: 'Compare versions' }));
  expect(await two.getByLabel('Note body').inputValue()).toBe('Start\nFrom tab two');

  // Flush Tab 2 immediately and leave the note during the conflict: nothing may be lost.
  await two.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await shown(two.getByText('Saved', { exact: true }));
  await two
    .getByRole('navigation', { name: 'Primary' })
    .locator('..')
    .getByRole('button', { name: 'Settings' })
    .click();
  await shown(two.getByRole('heading', { name: 'Settings' }));

  // Return after reload: BOTH stored versions are preserved and shown side by side.
  await two.goto(noteUrl);
  await shown(two.getByRole('heading', { name: 'This note has multiple versions' }));
  const v1Text = await two.getByLabel('Version 1').innerText();
  const v2Text = await two.getByLabel('Version 2').innerText();
  expect([v1Text, v2Text].join('\n')).toContain('From tab one');
  expect([v1Text, v2Text].join('\n')).toContain('From tab two');

  await two.getByLabel('Body').fill('Start\nFrom tab one\nFrom tab two');
  await two.getByRole('button', { name: 'Save combined' }).click();
  await expect
    .poll(() => one.getByLabel('Note body').inputValue())
    .toBe('Start\nFrom tab one\nFrom tab two');
  await two.close();

  // Part B: real keep-both conflict across two devices via backup merge.
  await exportBackup(one, backupOther);
  await wipe(chrome.context, shell.origin);

  const deviceB = await chrome.open();
  await restore(deviceB, backupOther);
  await openNotes(deviceB);
  await deviceB
    .getByRole('list', { name: 'Notes' })
    .getByRole('button', { name: /Shared/ })
    .click();
  await saveNoteBody(deviceB, 'Version from device B');
  const backupB = join(folder, 'device-b.sandook');
  await exportBackup(deviceB, backupB);

  await wipe(chrome.context, shell.origin);
  const deviceA = await chrome.open();
  await restore(deviceA, backupOther);
  await openNotes(deviceA);
  await deviceA
    .getByRole('list', { name: 'Notes' })
    .getByRole('button', { name: /Shared/ })
    .click();
  await saveNoteBody(deviceA, 'Version from device A');

  await restore(deviceA, backupB, 'Merge');
  await openNotes(deviceA);
  await deviceA
    .getByRole('list', { name: 'Notes' })
    .getByRole('button', { name: /Shared/ })
    .click();
  await shown(deviceA.getByRole('heading', { name: 'This note has multiple versions' }));
  await shown(deviceA.getByLabel('Version 1'));
  await shown(deviceA.getByLabel('Version 2'));

  await deviceA.getByLabel('Body').fill('Combined A and B');
  await deviceA.getByRole('button', { name: 'Save combined' }).click();
  await shown(deviceA.getByText('Saved', { exact: true }));
  expect(await deviceA.getByText('Conflict').count()).toBe(0);

  await deviceA.close();
  expect(chrome.errors).toEqual([]);
});
