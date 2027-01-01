// The command palette in a real browser, which scrolls and so moves rows under the pointer.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { shown } from './screens.js';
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

it('goes round the whole list with the arrow keys while the pointer rests on it', async () => {
  const page = await chrome.open();
  await page.setViewportSize({ width: 1000, height: 520 });
  await shown(page.getByRole('heading', { name: 'Apps' }));
  await page.keyboard.press('Control+k');
  const list = page.getByRole('listbox');
  const options = list.getByRole('option');
  await shown(options.first());
  const box = await list.boundingBox();
  if (!box) throw new Error('no list');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 20);

  const names = await options.allTextContents();
  const selected = () => list.locator('[aria-selected="true"]').textContent();
  const start = names.indexOf((await selected()) ?? '');
  for (let step = 1; step <= names.length + 2; step++) {
    await page.keyboard.press('ArrowDown');
    // Long enough for the scroll to move a row under the pointer.
    await page.waitForTimeout(100);
    expect(await selected()).toBe(names[(start + step) % names.length]);
  }
  expect(chrome.errors).toEqual([]);
});
