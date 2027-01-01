// Two browser profiles that link through a relay of our own and talk over WebRTC.
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { addNote, expectNotes, linkDevices, upToDate } from './devices.js';
import { relay } from './relay.js';
import { addHabit, expectHabits, goTo, habit, install, openHabits, shown } from './screens.js';
import { authorServer, shellServer } from './servers.js';

let shell: Awaited<ReturnType<typeof shellServer>>;
let author: Awaited<ReturnType<typeof authorServer>>;
let nostr: Awaited<ReturnType<typeof relay>>;
let chromes: Browser[];

beforeAll(async () => {
  [shell, author, nostr] = await Promise.all([shellServer(), authorServer(), relay()]);
  chromes = await Promise.all([browser(shell.origin), browser(shell.origin)]);
});
afterAll(async () => {
  await Promise.all((chromes ?? []).map((chrome) => chrome.close()));
  await Promise.all([shell?.close(), author?.close(), nostr?.close()]);
});

/** Everything a page contacts, and every WebRTC connection it starts. */
async function record(chrome: Browser) {
  const seen: string[] = [];
  chrome.context.on('request', (request) => seen.push(request.url()));
  chrome.context.on('page', (page) => page.on('websocket', (socket) => seen.push(socket.url())));
  await chrome.context.addInitScript(() => {
    const own = window as unknown as { connections: number };
    own.connections = 0;
    window.RTCPeerConnection = new Proxy(window.RTCPeerConnection, {
      construct(target, args) {
        own.connections++;
        return Reflect.construct(target, args) as object;
      },
    });
  });
  return seen;
}
const connections = (page: Page) =>
  page.evaluate(() => (window as unknown as { connections: number }).connections);

it('brings Notes and a plugin in step, after contacting nobody before the link', async () => {
  const [first, second] = chromes as [Browser, Browser];
  const seen = await record(first);
  const url = await author.publish('habits');
  const a = await first.open();
  const b = await second.open();

  // Apart.
  await addNote(a, 'Monsoon list', 'Umbrella');
  await install(a, url);
  await addHabit(await openHabits(a), 'Read');
  await addNote(b, 'Lake walk', 'Kingfisher');
  await install(b, url);
  await addHabit(await openHabits(b), 'Water');
  await goTo(a, 'Sync');
  await shown(a.getByText(/public Nostr relays/));

  const outside = seen.filter(
    (each) =>
      /^(https?|wss?):/.test(each) && ![shell.origin, author.origin].includes(new URL(each).origin),
  );
  // The plugin frame checks with this that it cannot reach anything.
  expect(outside.filter((each) => !each.includes('sandook.invalid'))).toEqual([]);
  expect(await connections(a)).toBe(0);
  expect(nostr.seen).toEqual([]);
  const scripts = new Set(seen.filter((each) => each.endsWith('.js')));

  await linkDevices(a, b, nostr.url);
  await Promise.all([upToDate(a), upToDate(b)]);
  expect(seen.filter((each) => each.startsWith('ws'))).toContain(nostr.url);
  // The network code came now.
  expect(seen.some((each) => each.endsWith('.js') && !scripts.has(each))).toBe(true);

  for (const page of [a, b]) {
    await expectNotes(page, ['Monsoon list', 'Lake walk']);
    await expectHabits(await openHabits(page), [
      'Read, not done, Streak: 0 days',
      'Water, not done, Streak: 0 days',
    ]);
  }

  // Together, without reloading.
  await habit(await openHabits(a), 'Read')
    .getByRole('checkbox')
    .check();
  await expectHabits(await openHabits(b), [
    'Read, done, Streak: 1 day',
    'Water, not done, Streak: 0 days',
  ]);

  // One is closed and edited on its own, then both meet again in a new tab.
  await a.close();
  await addNote(b, 'While away', 'Written alone');
  const again = await first.open();
  await expectNotes(again, ['Monsoon list', 'Lake walk', 'While away']);

  // Nothing readable went through the relay.
  for (const word of ['Monsoon', 'Kingfisher', 'Chrome on', 'fingerprint']) {
    expect(nostr.seen.some((message) => message.includes(word))).toBe(false);
  }
  expect([...first.errors, ...second.errors]).toEqual([]);
});

it('stops when one device unlinks', async () => {
  const [first, second] = chromes as [Browser, Browser];
  const a = first.context.pages().at(-1) as Page;
  const b = second.context.pages().at(-1) as Page;
  await Promise.all([goTo(a, 'Sync'), goTo(b, 'Sync')]);
  await upToDate(a);
  await a.getByRole('button', { name: 'Unlink' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Unlink' }).click();
  for (const page of [a, b]) {
    await expect
      .poll(() => page.getByRole('region', { name: 'Sync', exact: true }).count())
      .toBe(0);
  }
  await expectNotes(a, ['Monsoon list', 'Lake walk', 'While away']);
});
