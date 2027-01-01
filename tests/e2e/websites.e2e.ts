// A website beside the apps: a real picture as its icon, kept after a reload, opened in a new tab.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { goTo, shown } from './screens.js';
import { shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let chrome: Browser;

beforeAll(async () => {
  shell = await shellServer();
  chrome = await browser(shell.origin);
});
afterAll(async () => {
  await chrome?.close();
  await shell?.close();
});

const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="#f00"/></svg>';

it('is added with an icon, kept, and opened without a way back', async () => {
  await chrome.context.route('https://site.example.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Site</title>' }),
  );
  const page = await chrome.open();
  await goTo(page, 'Websites');
  await page.getByLabel('Name').fill('My site');
  await page.getByLabel('Address').fill('https://site.example.com/start');
  await page.getByLabel('Icon (optional)').setInputFiles({
    name: 'icon.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(PICTURE),
  });
  await shown(page.getByRole('button', { name: 'Remove icon' }));
  await page.getByRole('button', { name: 'Add website' }).click();

  const link = page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'My site (opens in a new tab)' });
  await shown(link);
  await page.reload();
  const icon = await link.locator('img').evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return {
      start: image.src.slice(0, 22),
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  });
  expect(icon).toEqual({ start: 'data:image/png;base64,', width: 128, height: 128 });

  const [tab] = await Promise.all([chrome.context.waitForEvent('page'), link.click()]);
  await tab.waitForURL('https://site.example.com/start');
  expect(await tab.evaluate(() => [window.opener, document.referrer])).toEqual([null, '']);
  await tab.close();
  expect(chrome.errors).toEqual([]);
});
