// Two devices, each the whole core, linked over an in-memory network.
import { device, install, internalApps, PLUGIN, start, type Device } from './core-helpers.js';
import { memoryNetwork } from '@sandook/sync/testing';
import { describe, expect, it, vi } from 'vitest';
import type { Core, SyncStatus } from '../src/core.js';
import { guessDeviceName } from '../src/sync/device-name.js';

function devices() {
  const net = memoryNetwork();
  const loaded = vi.fn(async () => net.network);
  const on = (): Device => {
    const made = device();
    return { ...made, env: { ...made.env, network: loaded } };
  };
  return { net, loaded, on };
}
const signal = () => new AbortController().signal;
const yes = async () => true;

async function link(a: Core, b: Core) {
  const offer = await a.sync.offerLink({ signal: signal(), confirm: yes });
  const [mine, theirs] = await Promise.all([
    offer.done,
    b.sync.acceptLink(offer.code.toLowerCase(), { signal: signal() }),
  ]);
  return { mine, theirs };
}
async function reaches(core: Core, check: (status: SyncStatus) => void) {
  await vi.waitFor(async () => check(await core.sync.status()), { timeout: 5000, interval: 20 });
}
const inState = (core: Core, state: string) =>
  reaches(core, ({ links }) => expect(links.map((each) => each.state)).toEqual([state]));

const put = async (core: Core, id: string, title: string) =>
  (await core.apps.sdk('journal')).records.put('entries', id, { title });
const titles = async (core: Core) =>
  (await (await core.apps.sdk('journal')).records.list<{ title: string }>('entries')).items
    .map(({ data }) => data.title)
    .sort();
const showing = (core: Core, expected: string[]) =>
  vi.waitFor(async () => expect(await titles(core)).toEqual(expected), {
    timeout: 5000,
    interval: 20,
  });

describe('linked devices', () => {
  it('load no network code before the first link', async () => {
    const { loaded, on } = devices();
    const { core } = await start(on());
    await put(core, '1', 'one');
    expect(await core.sync.status()).toMatchObject({ enabled: false, links: [], paused: [] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(loaded).not.toHaveBeenCalled();
  });

  it('end up with the same records, and follow each other', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on())).core;
    await put(a, '1', 'from a');
    await put(b, '2', 'from b');
    await b.sync.setDeviceName('  Kitchen tablet ');
    const { mine } = await link(a, b);
    expect(mine.name).toBe('Kitchen tablet');
    await showing(a, ['from a', 'from b']);
    await showing(b, ['from a', 'from b']);
    await put(a, '3', 'later');
    await showing(b, ['from a', 'from b', 'later']);
    await inState(a, 'up-to-date');
    const { links, enabled } = await a.sync.status();
    expect(enabled).toBe(true);
    expect(links[0]?.lastSynced).toBeGreaterThan(0);
  });

  it('say what arrived, until something new arrives over a new connection', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on())).core;
    await put(a, '1', 'one');
    await put(a, '2', 'two');
    await link(a, b);
    const received = (added: number, changed: number, removed: number) =>
      reaches(b, ({ links }) =>
        expect(links[0]?.received?.apps).toEqual([
          { app: 'journal', name: 'Journal', added, changed, removed },
        ]),
      );
    await received(2, 0, 0);
    await put(a, '1', 'edited');
    await received(2, 1, 0);
    await inState(a, 'up-to-date');
    expect((await a.sync.status()).links[0]?.received).toBeUndefined();

    await a.sync.setEnabled(false);
    await inState(b, 'offline');
    await a.sync.setEnabled(true);
    await inState(b, 'up-to-date');
    await received(2, 1, 0);
    await (await a.apps.sdk('journal')).records.delete('entries', '2');
    await received(0, 0, 1);
  });

  it('stop when sync is off, and continue after', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on())).core;
    await link(a, b);
    await inState(a, 'up-to-date');
    await a.sync.setEnabled(false);
    await inState(a, 'offline');
    await inState(b, 'offline');
    await put(a, '1', 'one');
    await a.sync.setEnabled(true);
    await showing(b, ['one']);
  });

  it('remove a link on both, and keep the data', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on())).core;
    await put(a, '1', 'one');
    const { mine } = await link(a, b);
    await showing(b, ['one']);
    await a.sync.unlink(mine.id);
    expect((await a.sync.status()).links).toEqual([]);
    await reaches(b, ({ links }) => expect(links).toEqual([]));
    await put(a, '2', 'two');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await titles(b)).toEqual(['one']);
  });

  it('replace an older link between the same two', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on())).core;
    const first = await link(a, b);
    const second = await link(b, a);
    expect(second.mine.id).not.toBe(first.mine.id);
    for (const core of [a, b]) {
      await reaches(core, ({ links }) =>
        expect(links).toMatchObject([{ id: second.mine.id, state: 'up-to-date' }]),
      );
    }
  });

  it('are connected by one tab, and another takes over', async () => {
    const { on } = devices();
    const disk = on();
    const first = await start(disk);
    const second = await start(disk);
    const b = (await start(on())).core;
    // The link is made in the tab that is not connected.
    await link(second.core, b);
    await inState(first.core, 'up-to-date');
    await inState(second.core, 'up-to-date');
    await put(second.core, '1', 'one');
    await showing(b, ['one']);
    first.close();
    await put(b, '2', 'two');
    await showing(second.core, ['one', 'two']);
    await inState(second.core, 'up-to-date');
  });

  it('keep what was cleared on one of them away from it', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on())).core;
    await put(a, '1', 'one');
    await link(a, b);
    await showing(b, ['one']);
    await b.apps.clearData('journal');
    expect((await b.sync.status()).paused).toEqual(['journal']);
    await put(a, '2', 'two');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await titles(b)).toEqual([]);
    expect(await titles(a)).toEqual(['one', 'two']);
    await expect(b.apps.clearData('journal', { everywhere: true })).rejects.toMatchObject({
      code: 'denied',
    });
    await b.sync.setPaused('journal', false);
    await showing(b, ['one', 'two']);
    await a.apps.clearData('journal', { everywhere: true });
    await showing(b, []);
  });

  it('carry files, and tell watchers when content arrives', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on())).core;
    const sdk = await a.apps.sdk('journal');
    const text = new Blob(['hello'], { type: 'text/plain' });
    const { id } = await sdk.files.create(text, { name: 'a.txt' });
    await link(a, b);
    await vi.waitFor(async () => expect(await (await b.files.read(id)).text()).toBe('hello'), {
      timeout: 5000,
    });
    await reaches(b, ({ files }) => expect(files).toEqual({ waiting: 0, bytes: 0, broken: 0 }));
  });

  it('show the name of an app that only the other one has', async () => {
    const { on } = devices();
    const a = (await start(on())).core;
    const b = (await start(on(), { apps: internalApps().slice(0, 1) })).core;
    await install(a);
    await (await a.apps.sdk(PLUGIN)).records.put('notes', '1', { title: 'one' });
    await link(a, b);
    await vi.waitFor(async () => {
      const { apps } = await b.storage.usage();
      expect(apps.find(({ app }) => app === PLUGIN)).toMatchObject({
        name: 'Sample plugin',
        installed: false,
        records: 1,
      });
    });
  });

  it('refuse bad codes and addresses before anything is contacted', async () => {
    const { loaded, on } = devices();
    const { core } = await start(on());
    const invalid = { code: 'invalid' };
    await expect(core.sync.acceptLink('hello', { signal: signal() })).rejects.toMatchObject(
      invalid,
    );
    for (const network of [
      { relays: ['https://relay.example.com'] },
      { relays: ['ws://relay.example.com'] },
      { iceServers: [{ urls: 'https://stun.example.com' }] },
      { iceServers: [{ urls: 'turn:turn.example.com' }] },
    ]) {
      await expect(
        core.sync.offerLink({ network, signal: signal(), confirm: yes }),
      ).rejects.toMatchObject(invalid);
    }
    expect(loaded).not.toHaveBeenCalled();
  });
});

it('guesses a name for the device', () => {
  const safari = 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
  const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
  expect(guessDeviceName(`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${chrome}`)).toBe(
    'Chrome on macOS',
  );
  expect(guessDeviceName(`Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) ${safari}`)).toBe(
    'Safari on iPhone',
  );
  expect(guessDeviceName(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Edg/150.0`)).toBe(
    'Edge on Windows',
  );
  expect(guessDeviceName('Node.js/24')).toBe('Browser');
});
