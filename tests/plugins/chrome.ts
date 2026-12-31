// The installed Chrome, headless, with a temporary profile.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import type { AppServer } from './servers.js';

/** `profile` reuses an earlier run's folder, which `close(true)` leaves in place. */
export async function chrome(args: string[] = [], profile?: string) {
  const folder = profile ?? (await mkdtemp(join(tmpdir(), 'sandook-chrome-')));
  // A real profile: incognito-like contexts ignore preconnect and dns-prefetch, which hides leaks.
  const context: BrowserContext = await chromium.launchPersistentContext(join(folder, 'profile'), {
    channel: 'chrome',
    headless: true,
    ignoreDefaultArgs: ['--disable-popup-blocking', '--disable-background-networking'],
    args: args.map((arg) => arg.replace('$TMP', folder)),
  });
  return {
    folder,
    context,
    async close(keep = false) {
      await context.close();
      if (!keep) await rm(folder, { recursive: true, force: true });
    },
  };
}

export async function hostPage(
  context: BrowserContext,
  app: AppServer,
  query = '',
  frameTimeoutMs?: number,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${app.origin}/${query}`);
  await page.waitForFunction(() => window.harness);
  await page.evaluate(([url, ms]) => window.harness.setup(url, ms), [
    app.frameUrl,
    frameTimeoutMs,
  ] as const);
  return page;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a plugin to write a report, and returns it. */
export async function report<T>(page: Page, key: string, name: string, timeout = 15_000) {
  // Polled from here: waitForFunction would take the pending promise as already true.
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(50)) {
    const value = await page.evaluate(
      ([k, n]) => window.harness.report(k as string, n as string),
      [key, name],
    );
    if (value !== undefined) return value as T;
  }
  throw new Error(`no "${name}" report from ${key}`);
}
