// A file whose transfer is cut off continues where it was.
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser, type Browser } from './browser.js';
import { addNote, attach, linkDevices, openNotes, stored } from './devices.js';
import { relay } from './relay.js';
import { goTo, shown } from './screens.js';
import { shellServer } from './servers.js';

const MB = 1024 * 1024;
const SIZE = 200 * MB;

let shell: Awaited<ReturnType<typeof shellServer>>;
let nostr: Awaited<ReturnType<typeof relay>>;
let chromes: Browser[];
let folder: string;

beforeAll(async () => {
  [shell, nostr] = await Promise.all([shellServer(), relay()]);
  chromes = await Promise.all([browser(shell.origin), browser(shell.origin)]);
  folder = await mkdtemp(join(tmpdir(), 'sandook-e2e-sync-'));
});
afterAll(async () => {
  await Promise.all((chromes ?? []).map((chrome) => chrome.close()));
  await Promise.all([shell?.close(), nostr?.close()]);
  if (folder) await rm(folder, { recursive: true, force: true });
});

const saved = async (page: Page) =>
  // Chrome also lists the file it is writing, under another name.
  Object.entries(await stored(page, 'partial'))
    .filter(([name]) => /^[0-9a-f]{64}\.\d+$/.test(name))
    .reduce((sum, [, size]) => sum + size, 0);

it('finishes a file after the sender was closed halfway, without starting over', async () => {
  const [first, second] = chromes as [Browser, Browser];
  const content = randomBytes(SIZE);
  const hash = createHash('sha256').update(content).digest('hex');
  const path = join(folder, 'recording.bin');
  await writeFile(path, content);

  // Counts what arrives over WebRTC.
  await second.context.addInitScript(() => {
    const own = window as unknown as { received: number };
    own.received = 0;
    const listen = (channel: RTCDataChannel) =>
      channel.addEventListener('message', ({ data }: MessageEvent<ArrayBuffer | string>) => {
        own.received += typeof data === 'string' ? data.length : data.byteLength;
      });
    window.RTCPeerConnection = class extends window.RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        super(config);
        this.addEventListener('datachannel', ({ channel }) => listen(channel));
      }
      override createDataChannel(label: string, options?: RTCDataChannelInit) {
        const channel = super.createDataChannel(label, options);
        listen(channel);
        return channel;
      }
    };
  });
  const received = (page: Page) =>
    page.evaluate(() => (window as unknown as { received: number }).received);

  const a = await first.open();
  const b = await second.open();
  await addNote(a, 'Recording', 'From the field');
  await attach(a, path);
  await linkDevices(a, b, nostr.url);

  await expect.poll(() => saved(b), { interval: 20 }).toBeGreaterThanOrEqual(32 * MB);
  await a.close();
  await shown(b.getByText(/^Not connected/));
  const kept = await saved(b);
  expect(kept).toBeGreaterThanOrEqual(32 * MB);
  expect(kept).toBeLessThan(SIZE);
  expect(Object.keys(await stored(b, 'blobs'))).not.toContain(hash);

  const before = await received(b);
  await first.open();
  await expect.poll(async () => (await stored(b, 'blobs'))[hash], { timeout: 60_000 }).toBe(SIZE);
  const rest = (await received(b)) - before;
  expect(rest).toBeGreaterThan(SIZE - kept - 1);
  // Little besides what was missing.
  expect(rest).toBeLessThan(SIZE - kept + 10 * MB);

  await goTo(b, 'Sync');
  await expect.poll(() => b.getByText(/still to arrive/).count()).toBe(0);
  await openNotes(b);
  await b
    .getByRole('list', { name: 'Notes' })
    .getByRole('button', { name: /Recording/ })
    .click();
  await shown(b.getByRole('region', { name: 'Attachments' }).getByText('recording.bin'));
  expect([...first.errors, ...second.errors]).toEqual([]);
});
