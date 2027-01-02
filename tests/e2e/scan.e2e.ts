// From a scanned PDF to a note, with the real Tesseract. This process stands in for the host of the
// model. The files come from `.cache/models`, and the first run fetches 5 MB.
import { readFile } from 'node:fs/promises';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MODELS } from '../../packages/ai/src/models.js';
import { modelFiles } from '../models/cache.js';
import { browser, type Browser } from './browser.js';
import { allowInstall, goTo, offer, shown } from './screens.js';
import { authorServer, shellServer } from './servers.js';

const fixture = (name: string) =>
  decodeURIComponent(new URL(`../models/fixtures/${name}`, import.meta.url).pathname);

let shell: Awaited<ReturnType<typeof shellServer>>;
let author: Awaited<ReturnType<typeof authorServer>>;
let chrome: Browser;
let page: Page;
/** Everything the browser asked for. */
const asked: string[] = [];
const elsewhere = () =>
  asked.filter((url) => /^https?:/.test(url) && !url.startsWith(shell.origin));
const ocrCode = () => asked.filter((url) => /\.wasm$|\/worker-|\/spawn-/.test(url));

beforeAll(async () => {
  const files = await modelFiles(['tesseract']);
  const urls = new Map(
    MODELS.flatMap(({ parts }) => parts.flatMap((part) => part.files)).map(
      ({ url, sha256 }) => [url, files.get(sha256)] as const,
    ),
  );
  shell = await shellServer();
  author = await authorServer();
  chrome = await browser(shell.origin);
  chrome.context.on('request', (request) => asked.push(request.url()));
  await chrome.context.route(/^https:\/\//, (route) => {
    const body = urls.get(route.request().url());
    const headers = { 'Access-Control-Allow-Origin': '*' };
    return body ? route.fulfill({ headers, body }) : route.abort();
  });
  page = await chrome.open();
});

afterAll(async () => {
  await chrome?.close();
  await author?.close();
  await shell?.close();
});

afterEach(() => expect(chrome.errors.splice(0)).toEqual([]));

const nav = (name: string) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name }).click();

async function pick(name: string) {
  await page.getByRole('button', { name: 'Scan a file' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles(fixture(name));
  await dialog.getByRole('button', { name: 'Use 1 file' }).click();
}
const title = (name: string) => shown(page.getByRole('heading', { name, level: 1 }));

describe('scanning', () => {
  it('asks for a model first, and contacts nobody until the user agrees', async () => {
    await nav('Scan');
    await title('Scan');
    await pick('scan.pdf');
    const dialog = page.getByRole('dialog', { name: 'Download a model to read text' });
    await shown(dialog.getByText('raw.githubusercontent.com', { exact: false }));
    await page.waitForLoadState('networkidle');
    expect(elsewhere()).toEqual([]);
    expect(ocrCode()).toEqual([]);

    await dialog.getByRole('button', { name: 'Download (5.0 MB)' }).click();
    await title('scan.pdf');
    expect(new Set(elsewhere().map((url) => new URL(url).host))).toEqual(
      new Set(['raw.githubusercontent.com']),
    );
    await shown(page.getByText('Invoice number: SD-4821'));
    await shown(page.getByRole('region', { name: 'Page 2' }).getByText(/बिजली का बिल/));
    await shown(
      page.getByRole('region', { name: 'Page 3' }).getByText('There is no text on this page.'),
    );
    await shown(page.getByRole('region', { name: 'Page 4' }).getByText(/Brass lantern/));
  });

  it('sends the text to Notes, where search finds it', async () => {
    await page.getByRole('button', { name: 'Send to...' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /New note from text/ }).click();
    await shown(page.getByLabel('Note title'));
    expect(await page.getByLabel('Note title').inputValue()).toMatch(/Northwind Lantern/);

    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox').fill('wicks');
    // The note, and the page of the scan.
    const hits = page.getByRole('option', { name: /Northwind|scan\.pdf, page 1/ });
    await expect.poll(() => hits.count()).toBe(2);
    await page.getByRole('option', { name: /scan\.pdf, page 1/ }).click();
    await title('scan.pdf');
  });

  it('works without a network, also when the model has to start again', async () => {
    await page.getByRole('button', { name: 'All scans' }).click();
    await chrome.context.setOffline(true);
    asked.length = 0;
    try {
      // Cancelling ends the worker, as being idle does.
      await pick('mixed.pdf');
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect.poll(() => page.getByRole('progressbar').count()).toBe(0);
      expect(await page.getByRole('list', { name: 'Scans' }).getByRole('listitem').count()).toBe(1);

      await pick('photo.jpg');
      await title('photo.jpg');
      await shown(page.getByText('Invoice number: SD-4821'));
      expect(asked.filter((url) => url.startsWith('http'))).toEqual([]);
    } finally {
      await chrome.context.setOffline(false);
    }
  });

  it('says why it cannot read a locked PDF', async () => {
    await page.getByRole('button', { name: 'All scans' }).click();
    await pick('locked.pdf');
    await shown(page.getByText('This PDF is locked with a password.'));
  });

  it('shows the model in settings, and deletes it', async () => {
    await goTo(page, 'Models');
    const row = page.getByRole('listitem', { name: 'Tesseract' });
    await shown(row.getByText('5.0 MB · English, Hindi'));
    await row.getByRole('button', { name: 'Delete Tesseract' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await shown(row.getByText('Not downloaded'));
    const left = await page.evaluate(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('sandook');
      const models = await root.getDirectoryHandle('models');
      const names: string[] = [];
      for (const folder of ['blobs', 'tmp']) {
        for await (const name of (await models.getDirectoryHandle(folder)).keys()) names.push(name);
      }
      return names;
    });
    expect(left).toEqual([]);
  });
});

describe('a plugin', () => {
  beforeAll(async () => {
    await goTo(page, 'Plugins');
    await allowInstall(page);
  });

  /** Reads a file of its own, and shows the result. */
  async function reader(id: string, permissions: string[]) {
    const pdf = (await readFile(fixture('text.pdf'))).toString('base64');
    return author.publish(id, {
      manifest: { id, name: id, permissions },
      ui: (code) => `${code}
        sandookPlugin.mount = (root, sdk) => {
          const out = document.createElement('output');
          document.body.append(out);
          const bytes = Uint8Array.from(atob('${pdf}'), (letter) => letter.charCodeAt(0));
          sdk.files
            .create(new Blob([bytes], { type: 'application/pdf' }), { name: 'own.pdf' })
            .then(({ id }) => sdk.ai.ocr(id, { onProgress: (done, total) => out.title = done + '/' + total }))
            .then(({ pages }) => pages[0].source + ': ' + pages[0].markdown, (error) => error.code)
            .then((text) => { out.textContent = text; });
        };`,
    });
  }

  async function install(id: string, permissions: string[]) {
    const url = await reader(id, permissions);
    await goTo(page, 'Plugins');
    const dialog = await offer(page, url);
    const asks = dialog.getByText('Read text from images and PDFs');
    expect(await asks.count()).toBe(permissions.length);
    await dialog.getByRole('button', { name: 'Install plugin' }).click();
    await shown(page.getByText(`Installed ${id}.`));
    await nav(id);
    return page.frameLocator(`iframe[title="${id}"]`).locator('output');
  }

  it('without the permission cannot read a file', async () => {
    const out = await install('nosy', []);
    await expect.poll(() => out.textContent()).toBe('denied');
  });

  it('with it can, once the user has a model', async () => {
    const out = await install('reader', ['ai.ocr']);
    const dialog = page.getByRole('dialog', { name: 'Download a model to read text' });
    await shown(dialog.getByText(/^reader needs a model/));
    await dialog.getByRole('button', { name: /^Download \(/ }).click();
    await expect.poll(() => out.textContent()).toMatch(/^text: .*Northwind Lantern Supply/);
    expect(await out.getAttribute('title')).toBe('1/1');
  });
});
