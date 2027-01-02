// What a person does on the shell's screens and the example plugin's.
import type { FrameLocator, Locator, Page } from 'playwright-core';
import { expect } from 'vitest';

export const shown = (locator: Locator) => locator.waitFor();

export async function goTo(
  page: Page,
  name: 'Appearance' | 'Sync' | 'Storage' | 'Models' | 'Backup' | 'Websites' | 'Plugins',
) {
  await page
    .getByRole('navigation', { name: 'Primary' })
    .locator('..')
    .getByRole('button', { name: 'Settings' })
    .click();
  await page.getByRole('tab', { name }).click();
}

export const navApp = (page: Page) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /Habits/ });

export async function allowInstall(page: Page) {
  const toggle = page.getByRole('switch', { name: 'Allow installing plugins' });
  await toggle.click();
  await shown(page.getByRole('heading', { name: 'Install from URL' }));
}

/** From the plugin settings: offers the URL, and returns the dialog that asks. */
export async function offer(page: Page, url: string): Promise<Locator> {
  await page.getByLabel('Manifest URL').fill(url);
  await page.getByRole('button', { name: 'Check plugin' }).click();
  const dialog = page.getByRole('dialog');
  await shown(dialog);
  return dialog;
}

export async function install(page: Page, url: string) {
  await goTo(page, 'Plugins');
  await allowInstall(page);
  const dialog = await offer(page, url);
  await dialog.getByRole('button', { name: 'Install plugin' }).click();
  await shown(page.getByText('Installed Habits.'));
}

export const installed = (page: Page) =>
  page.getByRole('region', { name: 'Installed plugins' }).getByRole('listitem');

export async function openHabits(page: Page): Promise<FrameLocator> {
  await navApp(page).click();
  return habits(page);
}

export function habits(page: Page): FrameLocator {
  return page.frameLocator('iframe[title="Habits"]');
}

export async function addHabit(frame: FrameLocator, name: string, times?: number) {
  await frame.getByRole('textbox', { name: 'Habit', exact: true }).fill(name);
  if (times) await frame.getByLabel(/Times a day/).fill(String(times));
  // Enter in one test and the button in another both have to work.
  if (times) await frame.getByRole('button', { name: 'Add habit' }).click();
  else await frame.getByRole('textbox', { name: 'Habit', exact: true }).press('Enter');
  await shown(habit(frame, name));
}

/** A habit that is not archived. */
export const habit = (frame: FrameLocator, name: string) =>
  frame.getByRole('list', { name: 'Habits' }).getByRole('listitem', { name, exact: true });

/**
 * What the list shows, one line per habit: its name, today's state and its streak. Read in one go,
 * so a redraw cannot mix two states.
 */
export function summary(frame: FrameLocator): Promise<string[]> {
  // An empty list is hidden.
  const habits = frame.getByRole('list', { name: 'Habits', exact: true, includeHidden: true });
  return habits.evaluate((list) =>
    [...list.querySelectorAll('li')].map((item) => {
      const part = <T extends Element = HTMLElement>(selector: string) =>
        item.querySelector(selector) as T;
      const box = part<HTMLInputElement>('input[type=checkbox]');
      const yesNo = !(box.parentElement as HTMLElement).hidden;
      const state = yesNo ? (box.checked ? 'done' : 'not done') : part('span').textContent;
      return `${part('h3').textContent}, ${state}, ${part('p').textContent}`;
    }),
  );
}

export const expectHabits = (frame: FrameLocator, lines: string[]) =>
  expect.poll(() => summary(frame)).toEqual(lines);

export async function archived(frame: FrameLocator) {
  return frame
    .getByRole('list', { name: 'Archived habits', includeHidden: true })
    .getByRole('heading', { includeHidden: true })
    .allTextContents();
}

export const PASSPHRASE = 'correct horse battery staple';

export async function exportBackup(page: Page, to: string) {
  await goTo(page, 'Backup');
  await page.getByLabel('Passphrase', { exact: true }).first().fill(PASSPHRASE);
  await page.getByLabel('Confirm passphrase').fill(PASSPHRASE);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export encrypted backup' }).click();
  await (await download).saveAs(to);
}

export async function previewRestore(
  page: Page,
  file: string,
  mode: 'Merge' | 'Replace' = 'Merge',
  passphrase = PASSPHRASE,
) {
  await goTo(page, 'Backup');
  const section = page.getByRole('region', { name: 'Restore backup' });
  await section.getByLabel('Backup or sync file').setInputFiles(file);
  await section.getByLabel('Passphrase', { exact: true }).fill(passphrase);
  await section.getByRole('radio', { name: new RegExp(`^${mode}`) }).check();
  await section.getByRole('button', { name: 'Preview restore' }).click();
}

export const applyButton = (page: Page) =>
  page.getByRole('button', { name: /^(Merge backup|Merge sync file|Replace and restore)$/ });

export async function restore(page: Page, file: string, mode: 'Merge' | 'Replace' = 'Merge') {
  await previewRestore(page, file, mode);
  await applyButton(page).click();
  await shown(page.getByText(/^The (backup|sync file) has (been merged|replaced)/));
}

/** The "Data by app" rows in the storage settings, without the built-in apps these tests leave alone. */
export async function storedData(page: Page): Promise<string[]> {
  await goTo(page, 'Storage');
  const section = page.getByRole('region', { name: 'Data by app' });
  await shown(section);
  return (await section.getByRole('listitem').allTextContents())
    .map((text) => text.replace(/ \([\d.]+ \w+\).*|Clear data$/, ''))
    .filter((text) => !/^(PDF tools|Image tools|Scan)/.test(text));
}
