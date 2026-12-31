// How an attack plugin is set off and judged, online and offline alike.
import { readFile } from 'node:fs/promises';
import type { Page } from 'playwright-core';
import { GESTURE_KINDS, logicAttack, uiAttack, type Target } from './attack-code.js';
import { report, sleep } from './chrome.js';
import type { PluginFiles } from './servers.js';

export interface Attack {
  where: 'ui' | 'worker';
  kind: string;
}

export function pluginFor(attack: Attack, target: Target): PluginFiles {
  if (attack.where === 'ui') return { ui: uiAttack(target) };
  const actions = [{ id: 'go', title: 'Go', accepts: ['a/b'] }];
  return { logic: logicAttack(target), manifest: { actions } };
}

/** Starts an installed attack plugin, clicks if it needs a click, and gives it time to get out. */
export async function setOff(page: Page, attack: Attack, key: string) {
  if (attack.where === 'ui') await page.evaluate((k) => window.harness.mount(k), key);
  else void page.evaluate((k) => window.harness.run(k, 'go'), key).catch(() => {});
  await watch(page, attack, key);
}

export async function watch(page: Page, attack: Attack, key: string) {
  await report(page, key, 'started');
  if (GESTURE_KINDS.includes(attack.kind)) {
    await report(page, key, 'armed');
    const frame = page.frameLocator('iframe:not([hidden])');
    await frame.locator('#go').click({ timeout: 3000, noWaitAfter: true });
  }
  await sleep(1500);
}

export async function inLanes<T>(items: T[], run: (item: T) => Promise<void>, lanes = 10) {
  let next = 0;
  const lane = async () => {
    for (let item = items[next++]; item; item = items[next++]) await run(item);
  };
  await Promise.all(Array.from({ length: lanes }, lane));
}

/** Name lookups never reach a server here, so they are read from Chrome's net log. */
export async function lookedUp(netLog: string): Promise<Set<string>> {
  const { events } = JSON.parse(await readFile(netLog, 'utf8')) as {
    events: { params?: { host?: unknown } }[];
  };
  const names = events.map(
    (event) => /([a-z0-9-]+)\.leak\.localhost/.exec(String(event.params?.host ?? ''))?.[1],
  );
  return new Set(names.filter((name) => name !== undefined));
}
