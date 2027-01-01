// A second device for a test, and what a person does to link the two.
import type { Page } from 'playwright-core';
import { expect } from 'vitest';
import { goTo, shown } from './screens.js';

/** From the settings on two devices, as a person who scans the code would. */
export async function linkDevices(a: Page, b: Page, relay: string) {
  await goTo(a, 'Sync');
  await a.getByText('Use your own servers').click();
  await a.getByLabel('Relays, one per line').fill(relay);
  await a.getByRole('button', { name: 'Show a code' }).click();
  await shown(a.getByRole('img', { name: 'QR code for linking' }));
  const code = (await a.getByTestId('link-code').textContent()) ?? '';
  const values = new URLSearchParams([
    ['link', code],
    ['relay', relay],
  ]);
  await b.goto(`${new URL(b.url()).origin}/settings/sync#${values}`);
  await b.getByRole('button', { name: 'Link this device' }).click();
  await shown(a.getByText(/^Link with Chrome on .*\?$/));
  await a.getByRole('button', { name: 'Link', exact: true }).click();
  await shown(a.getByText(/^Linked with Chrome on /));
  await shown(b.getByText(/^Linked with Chrome on /));
}

export const upToDate = (page: Page) =>
  shown(
    page.getByRole('region', { name: 'Sync', exact: true }).getByText('In sync', { exact: true }),
  );

export async function openNotes(page: Page) {
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Notes' })
    .click();
  await shown(page.getByRole('heading', { name: 'Notes' }));
}

/** Ends on the saved note. */
export async function addNote(page: Page, title: string, body: string) {
  await openNotes(page);
  await page.getByRole('button', { name: 'New note' }).first().click();
  await page.getByLabel('Note title').fill(title);
  await page.getByLabel('Note body').fill(body);
  await shown(page.getByText('Saved', { exact: true }));
}

export async function attach(page: Page, path: string) {
  await page.getByRole('button', { name: 'Attach file' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type="file"]').setInputFiles(path);
  await dialog.getByRole('button', { name: 'Use 1 file' }).click();
  await shown(page.getByRole('region', { name: 'Attachments' }).getByRole('listitem'));
  await shown(page.getByText('Saved', { exact: true }));
}

export async function expectNotes(page: Page, titles: string[]) {
  await openNotes(page);
  const list = page.getByRole('list', { name: 'Notes' });
  await expect.poll(() => list.getByRole('button').count()).toBe(titles.length);
  for (const title of titles) await shown(list.getByRole('button', { name: new RegExp(title) }));
}

/** Names and sizes of the files core keeps in one of its folders. */
export const stored = (page: Page, folder: string): Promise<Record<string, number>> =>
  page.evaluate(async (name) => {
    const sizes: Record<string, number> = {};
    try {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('sandook');
      const directory = await root.getDirectoryHandle(name);
      for await (const [key, handle] of directory as unknown as AsyncIterable<
        [string, FileSystemFileHandle]
      >) {
        sizes[key] = (await handle.getFile()).size;
      }
    } catch {
      // Not made yet, or a file that just went away.
    }
    return sizes;
  }, folder);
