// Closes the page in the middle of a change. "The middle" is after each write the database commits
// in turn: the page stops there, running nothing more, and is closed. It takes no knowledge of what
// is written, so every gap between two writes is tried.
import type { BrowserContext, Page } from 'playwright-core';

declare global {
  interface Window {
    cutAfter?: number;
  }
}

export async function arm(context: BrowserContext) {
  await context.addInitScript(() => {
    const begin = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const transaction = begin.apply(this, args);
      if (transaction.mode === 'readwrite') {
        // Added first, so it runs before the app hears of the commit. The dialog halts the page and
        // tells the test. Closing the page dismisses it, so the loop keeps anything more from running.
        transaction.addEventListener('complete', () => {
          if (window.cutAfter !== undefined && --window.cutAfter === 0) {
            alert('cut');
            for (;;);
          }
        });
      }
      return transaction;
    };
  });
}

/**
 * Starts a change and closes the page after its `writes`-th commit. False: it finished with fewer,
 * and `done` came true.
 */
export async function cutAfter(
  page: Page,
  writes: number,
  change: () => Promise<void>,
  done: () => Promise<void>,
): Promise<boolean> {
  const cut = new Promise<boolean>((resolve) => page.once('dialog', () => resolve(true)));
  await page.evaluate((n) => (window.cutAfter = n), writes);
  // The click may not return once the page has stopped.
  const changing = change().catch(() => {});
  // Fails the test if the change neither stops nor finishes.
  const finished = done().then(() => false);
  const interrupted = await Promise.race([cut, finished]);
  if (!interrupted) await changing;
  await page.close();
  return interrupted;
}
