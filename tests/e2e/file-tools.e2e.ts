// PDF tools and Image tools on real pictures, and sending a file from one to the other.
import { PDFDocument } from 'pdf-lib';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { shown } from './screens.js';
import { shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let chrome: Browser;
let folder: string;

beforeAll(async () => {
  shell = await shellServer();
  chrome = await browser(shell.origin);
  folder = await mkdtemp(join(tmpdir(), 'sandook-e2e-files-'));
});
afterAll(async () => {
  await chrome?.close();
  await shell?.close();
  await rm(folder, { recursive: true, force: true });
});

/** A noisy photo, so its size in bytes depends on the quality. */
async function photo(page: Page, name: string, type = 'image/jpeg'): Promise<string> {
  const bytes = await page.evaluate(async (mime) => {
    const canvas = new OffscreenCanvas(800, 600);
    const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    for (let x = 0; x < 800; x += 8) {
      for (let y = 0; y < 600; y += 8) {
        context.fillStyle = `hsl(${(x * 7 + y * 13) % 360} 70% ${30 + ((x * y) % 40)}%)`;
        context.fillRect(x, y, 8, 8);
      }
    }
    const blob = await canvas.convertToBlob({ type: mime, quality: 0.98 });
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, type);
  const path = join(folder, name);
  await writeFile(path, Buffer.from(bytes));
  return path;
}

async function openApp(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name }).click();
  await shown(page.getByRole('heading', { name, level: 1 }));
}

async function add(page: Page, paths: string[]) {
  await page.getByRole('button', { name: 'Add files' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles(paths);
  await dialog.getByRole('button', { name: /^Use/ }).last().click();
}

async function saved(page: Page, name: string): Promise<Buffer> {
  await page.getByRole('button', { name: `Save ${name}` }).click();
  const dialog = page.getByRole('dialog');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save file' }).first().click();
  const path = join(folder, `saved-${name}`);
  await (await download).saveAs(path);
  return readFile(path);
}

const row = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });

it('makes, shrinks and splits a PDF from pictures', async () => {
  const page = await chrome.open();
  await openApp(page, 'PDF tools');
  await add(page, [await photo(page, 'a.jpg'), await photo(page, 'b.png', 'image/png')]);
  await shown(row(page, 'a.jpg').locator('..'));
  await page.getByRole('tab', { name: 'Pictures to PDF' }).click();
  await page.getByRole('button', { name: 'Make PDF' }).click();
  await shown(page.getByText('a.pdf', { exact: true }));
  const made = await saved(page, 'a.pdf');
  const pdf = await PDFDocument.load(made);
  expect(pdf.getPages().map((each) => Math.round(each.getHeight()))).toEqual([632, 632]);

  await row(page, 'a.jpg').locator('..').click();
  await row(page, 'b.png').locator('..').click();
  await row(page, 'a.pdf').locator('..').click();
  await page.getByRole('tab', { name: 'Shrink' }).click();
  await page.getByRole('radio', { name: 'Strong' }).check();
  await page.getByRole('button', { name: 'Shrink' }).click();
  await shown(page.getByText('a-small.pdf', { exact: true }));
  const small = await saved(page, 'a-small.pdf');
  expect(small.length).toBeLessThan(made.length / 2);
  expect((await PDFDocument.load(small)).getPageCount()).toBe(2);

  await page.getByRole('tab', { name: 'Take out pages' }).click();
  await page.getByRole('textbox', { name: 'Pages' }).fill('2');
  await page.getByRole('textbox', { name: 'Pages' }).press('Enter');
  await shown(page.getByText('a-pages.pdf', { exact: true }));
  expect(chrome.errors).toEqual([]);
  await page.close();
});

it('resizes, shrinks and converts a picture, and sends it on', async () => {
  const page = await chrome.open();
  await openApp(page, 'Image tools');
  await add(page, [await photo(page, 'c.jpg')]);
  await shown(row(page, 'c.jpg').locator('..'));
  await page.getByLabel('Width in pixels').fill('200');
  await page.getByRole('button', { name: 'Resize' }).click();
  await shown(page.getByText('c-200x150.jpg'));

  await page.getByRole('tab', { name: 'Shrink' }).click();
  await page.getByLabel('Largest size in KB').fill('30');
  await page.getByRole('button', { name: 'Shrink' }).click();
  await shown(page.getByText('c-small.jpg'));
  expect((await saved(page, 'c-small.jpg')).length).toBeLessThanOrEqual(30 * 1024);

  await page.getByRole('tab', { name: 'Convert' }).click();
  await page.getByRole('radio', { name: 'WebP' }).check();
  await page.getByRole('button', { name: 'Convert' }).click();
  await shown(page.getByText('c.webp'));
  expect((await saved(page, 'c.webp')).subarray(8, 12).toString()).toBe('WEBP');

  await page.getByRole('button', { name: 'Send c.webp to another app' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Open in PDF tools/ })
    .click();
  await shown(page.getByRole('heading', { name: 'PDF tools', level: 1 }));
  await expect.poll(() => row(page, 'c.webp').isChecked()).toBe(true);
  expect(chrome.errors).toEqual([]);
  await page.close();
});
