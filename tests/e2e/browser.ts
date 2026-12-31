// Chrome on the built shell, collecting every console error and uncaught exception.
import type { BrowserContext, Page } from 'playwright-core';
import { chrome } from '../plugins/chrome.js';

/**
 * The frame tries to fetch sandook.invalid to read its own policy, and Connection-Allowlist stops
 * that and the probe's request.
 */
const EXPECTED = [/sandook\.invalid/, /ERR_NETWORK_ACCESS_REVOKED .*\/sandook-probe-target/];

export async function browser(origin: string) {
  const own = await chrome();
  const errors: string[] = [];
  const expected = (text: string) => EXPECTED.some((pattern) => pattern.test(text));
  own.context.on('console', (message) => {
    const text = `${message.text()} ${message.location().url}`;
    if (message.type() === 'error' && !expected(text)) errors.push(text);
  });
  own.context.on('weberror', (error) => errors.push(String(error.error())));

  async function open(path = '/'): Promise<Page> {
    const page = await own.context.newPage();
    await page.goto(origin + path);
    return page;
  }

  return { ...own, errors, open };
}

export type Browser = Awaited<ReturnType<typeof browser>>;

/** Deletes everything the browser keeps for the site, as its "clear site data" does. */
export async function wipe(context: BrowserContext, origin: string) {
  await Promise.all(context.pages().map((page) => page.close()));
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
  await session.send('Network.clearBrowserCache');
  await page.close();
}
