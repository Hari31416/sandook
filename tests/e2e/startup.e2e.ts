// What opening the shell downloads.
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { goTo, install, navApp, shown } from './screens.js';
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

/** Everything asked for while the shell starts, fonts aside. */
async function startup(ready: (page: Page) => Promise<void>): Promise<string[]> {
  const page = await chrome.context.newPage();
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await page.goto(shell.origin);
  await ready(page);
  await page.waitForLoadState('networkidle');
  await page.close();
  return asked
    .filter((url) => !/\.woff2?$|\/favicon|^data:/.test(url))
    .map((url) => url.replace(shell.origin, '').replace(/-[\w-]{8}\.(js|css)$/, '.$1'));
}

const SHELL_ONLY = ['/', '/assets/index.js', '/assets/index.css'];

it('downloads only the shell on a new device', async () => {
  const asked = await startup(async (page) => {
    await shown(page.getByRole('heading', { name: 'Apps' }));
    await shown(
      page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Notes' }),
    );
  });
  expect(asked.sort()).toEqual([...SHELL_ONLY].sort());
  expect(chrome.errors).toEqual([]);
});

it('with a plugin installed, adds only the proof that it can be contained', async () => {
  const setup = await chrome.open();
  await install(setup, await author.publish('habits'));
  await goTo(setup, 'Appearance');
  await setup.close();

  const asked = await startup((page) => shown(navApp(page)));
  // Listing plugins says whether this browser can run them, which takes the frame and its probes.
  // Neither the plugin's code nor the settings screens are asked for.
  const proof = asked.filter((url) => url.startsWith('/sandook-'));
  expect(proof.length).toBeGreaterThan(0);
  expect(asked.filter((url) => !proof.includes(url)).sort()).toEqual([...SHELL_ONLY].sort());
  expect(chrome.errors).toEqual([]);
});
