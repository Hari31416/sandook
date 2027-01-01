// "The exchange" in docs/contracts.md: packages/sync between real stores.
import { noFiles, peer, settled, wire, type Peer } from './sync-helpers.js';
import type { Collection } from '@sandook/sdk';
import { createHub } from '@sandook/sync';
import { memoryChannels } from '@sandook/sync/testing';
import { describe, expect, it, vi } from 'vitest';
import { MAX_AHEAD_MS } from '../src/clock.js';
import type { RecordStore, Registration } from '../src/store.js';
import { APP, collection, data, defaults, NOW, openStore, registration } from './helpers.js';

const titles = async (store: RecordStore, name = 'plain', app = APP) =>
  (await store.records(app).list<{ title: string }>(name)).items
    .map(({ data: d }) => d.title)
    .sort();

const count = (log: { t: string }[], type: string) => log.filter(({ t }) => t === type).length;

describe('two devices', () => {
  it('end up with both sides’ records, and a second connection sends no states', async () => {
    const a = await peer('a');
    const b = await peer('b');
    await a.store.records(APP).put('plain', '1', data('from a'));
    await b.store.records(APP).put('plain', '2', data('from b'));
    const first = wire(a, b);
    await settled([a, b]);
    expect(first.states()).toHaveLength(2);
    for (const { store } of [a, b]) expect(await titles(store)).toEqual(['from a', 'from b']);

    first.drop();
    const second = wire(a, b);
    await settled([a, b]);
    expect(second.log.map(({ t }) => t).sort()).toEqual(
      ['hello', 'collections', 'end', 'end', 'end'].flatMap((t) => [t, t]).sort(),
    );
  });

  it('send more than the window and one message hold, both ways at once', async () => {
    const a = await peer('a');
    const b = await peer('b');
    for (const [each, name] of [
      [a, 'a'],
      [b, 'b'],
    ] as const) {
      for (let from = 0; from < 4000; from += 1000) {
        await each.store.records(APP).batch(
          Array.from({ length: 1000 }, (_, i) => ({
            op: 'put' as const,
            collection: 'plain',
            id: `${name}${from + i}`,
            data: data('x', { body: 'text '.repeat(100) }),
          })),
        );
      }
    }
    const { log } = wire(a, b);
    await settled([a, b]);
    expect(count(log, 'states')).toBeGreaterThan(8);
    for (const message of log) {
      if (message.t !== 'states') continue;
      expect(message.states.length).toBeLessThanOrEqual(500);
      expect(JSON.stringify(message).length).toBeLessThan(1_100_000);
    }
    expect(await a.store.sync.collections()).toEqual(await b.store.sync.collections());
  }, 60_000);

  it('send a change made while connected, once, and not back', async () => {
    const a = await peer('a');
    const b = await peer('b');
    const { states } = wire(a, b);
    await settled([a, b]);
    await a.store.records(APP).put('plain', '1', data('one'));
    await a.store.records(APP).put('plain', '1', data('two'));
    await vi.waitFor(async () => expect(await titles(b.store)).toEqual(['two']), 3000);
    await settled([a, b]);
    expect(states()).toHaveLength(1);
  });

  it('finish after a connection that drops at any message', async () => {
    const a = await peer('a');
    const b = await peer('b');
    for (let i = 0; i < 30; i++) {
      await a.store.records(APP).put('plain', `a${i}`, data('a'));
      await b.store.records(APP).put('both', `b${i}`, data('b'));
    }
    for (let messages = 1; messages < 12; messages += 2) {
      // Something new each time: devices that are already the same need only 10 messages.
      await a.store.records(APP).put('plain', `new${messages}`, data('a'));
      await b.store.records(APP).put('both', `new${messages}`, data('b'));
      const line = wire(a, b);
      await vi.waitFor(() => expect(line.log.length).toBeGreaterThanOrEqual(messages), 3000);
      line.drop();
      expect(a.hub.status(line.link)).toBeUndefined();
    }
    wire(a, b);
    await settled([a, b]);
    expect(await titles(b.store)).toHaveLength(36);
    expect(await titles(a.store, 'both')).toHaveLength(36);
  });
});

describe('devices in a chain', () => {
  it('pass changes on, and then fall silent', async () => {
    const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((name) => peer(name)));
    const all = [a, b, c] as Peer[];
    const lines = [
      wire(a as Peer, b as Peer),
      wire(b as Peer, c as Peer),
      wire(a as Peer, c as Peer),
    ];
    await settled(all);
    await (a as Peer).store.records(APP).put('both', '1', data('x'));
    await vi.waitFor(async () => {
      for (const each of all) expect(await titles(each.store, 'both')).toEqual(['x']);
    }, 3000);
    await settled(all);
    const before = lines.map(({ log }) => log.length);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(lines.map(({ log }) => log.length)).toEqual(before);
  });
});

describe('devices that cannot hold the same', () => {
  const two = (): Registration => ({
    ...registration({ ...defaults(), plain: collection('latest', { version: 2 }) }),
    migrate: (_collection, _version, list) => list,
  });

  it('do not exchange the same difference twice', async () => {
    const newer = await peer('newer', await openStore({ register: false }));
    await newer.store.register(APP, two());
    const older = await peer('older');
    await older.store.records(APP).put('plain', '1', data('one'));
    await newer.store.records(APP).put('plain', '2', data('two'));
    const first = wire(newer, older);
    await settled([newer, older]);
    expect(await titles(newer.store)).toEqual(['one', 'two']);
    expect(await titles(older.store)).toEqual(['one']);
    first.drop();

    // The migrated copy of "1" is new to the older device, which holds it. Then what it holds is
    // new to the newer one. After that both know all there is.
    const counts: number[] = [];
    for (let i = 0; i < 5; i++) {
      const line = wire(newer, older);
      await settled([newer, older]);
      counts.push(line.states().length);
      line.drop();
    }
    expect(counts).toEqual([1, 2, 0, 0, 0]);

    // An edit makes only its own bucket differ in a new way.
    await older.store.records(APP).put('plain', '3', data('three'));
    const third = wire(newer, older);
    await settled([newer, older]);
    expect(new Set(third.states().map(({ id }) => id))).toEqual(new Set(['3']));

    await older.store.register(APP, two());
    await settled([newer, older]);
    expect(await titles(older.store)).toEqual(['one', 'three', 'two']);
  });

  it('pass on a change that is held here', async () => {
    const time = { now: NOW + 2 * MAX_AHEAD_MS };
    const ahead = await peer('ahead', await openStore({ time }));
    const middle = await peer('middle');
    const far = await peer('far');
    wire(ahead, middle);
    wire(middle, far);
    await settled([ahead, middle, far]);
    await ahead.store.records(APP).put('plain', '1', data('x'));
    await vi.waitFor(async () => expect(await far.store.held()).toHaveLength(1), 3000);
    expect(await middle.store.held()).toHaveLength(1);
  });
});

describe('what stays here', () => {
  it('a paused app’s records neither leave nor arrive, until it is turned on', async () => {
    const a = await peer('a');
    const b = await peer('b');
    await b.store.sync.setPaused(APP, true);
    await a.store.records(APP).put('plain', '1', data('a'));
    await b.store.records(APP).put('plain', '2', data('b'));
    const { states } = wire(a, b);
    await settled([a, b]);
    expect(states()).toEqual([]);
    await b.store.sync.setPaused(APP, false);
    b.hub.compare();
    await vi.waitFor(async () => {
      for (const { store } of [a, b]) expect(await titles(store)).toEqual(['a', 'b']);
    }, 3000);
  });

  it('a local collection is never sent', async () => {
    const local: Record<string, Collection> = {
      ...defaults(),
      view: collection('latest', { sync: false }),
    };
    const a = await peer('a');
    const b = await peer('b');
    for (const { store } of [a, b]) await store.register(APP, registration(local));
    await a.store.records(APP).put('view', '1', data('before'));
    const { log } = wire(a, b);
    await settled([a, b]);
    await a.store.records(APP).put('view', '2', data('after'));
    await a.store.records(APP).put('plain', '1', data('marker'));
    await vi.waitFor(async () => expect(await titles(b.store)).toEqual(['marker']), 3000);
    expect(JSON.stringify(log)).not.toContain('view');
  });
});

describe('a link that cannot work', () => {
  /** A device that says only what the test tells it to. */
  async function raw(messages: unknown[]) {
    const a = await peer('a');
    const [mine, theirs] = memoryChannels();
    const heard: unknown[] = [];
    theirs.onMessage((message) => void heard.push(message));
    a.hub.connect('x', mine);
    for (const message of messages) await theirs.send(message as never).catch(() => undefined);
    await vi.waitFor(() => expect(a.links.get('x')?.state).toMatch(/failed|closed/), 3000);
    return { status: a.links.get('x'), heard, a };
  }
  const hello = { t: 'hello', protocol: 1, device: 'other', name: 'Other', apps: {} };

  it('says which side needs an update', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const newer = await raw([{ ...hello, protocol: 2 }]);
    expect(newer.status).toMatchObject({ state: 'failed', reason: 'update-here' });
    expect(newer.heard).toContainEqual({ t: 'bye', reason: 'protocol' });
    expect((await raw([{ ...hello, protocol: 0 }])).status?.reason).toBe('update-there');
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('refuses a device with the same ID', async () => {
    const store = await openStore();
    const a = await peer('a', store);
    const copy = await peer('copy', store);
    const { link } = wire(a, copy);
    await vi.waitFor(
      () =>
        expect([a.links.get(link)?.reason, copy.links.get(link)?.reason]).toContain('same-device'),
      3000,
    );
  });

  it('ends at a malformed message, and ignores unknown ones', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const bad of [
      null,
      { t: 'buckets', app: APP, collection: 'plain', digests: ['x'] },
      { t: 'applied', count: 3 },
      hello,
    ]) {
      const { status } = await raw([hello, { t: 'from-the-future' }, bad]);
      expect(status, JSON.stringify(bad)).toMatchObject({ state: 'failed', reason: 'error' });
    }
    expect((await raw([{ t: 'end', round: 1, step: 'states' }])).status?.reason).toBe('error');
    error.mockRestore();
  });

  it('counts broken records and stays connected', async () => {
    const a = await peer('a');
    const [mine, theirs] = memoryChannels();
    a.hub.connect('x', mine);
    await theirs.send(hello as never);
    await theirs.send({ t: 'states', states: [{ app: APP }, null] } as never);
    await vi.waitFor(() => expect(a.links.get('x')?.skipped).toBe(2), 3000);
    expect(a.links.get('x')?.state).toBe('comparing');
  });

  it('stops when storage is full', async () => {
    const a = await peer('a');
    const store = await openStore();
    await a.store.records(APP).put('plain', '1', data('x'));
    const full = createHub({
      files: noFiles,
      store: {
        ...store.sync,
        apply: () => Promise.reject(Object.assign(new Error('full'), { code: 'quota' })),
      },
      hello: async () => ({ device: await store.deviceId(), name: 'full', apps: {} }),
      onStatus: (_link, status) => void seen.push(status),
    });
    const seen: { state: string; reason?: string }[] = [];
    const [left, right] = memoryChannels();
    a.hub.connect('x', left);
    full.connect('x', right);
    await vi.waitFor(() => expect(seen.at(-1)).toMatchObject({ reason: 'quota' }), 3000);
    await vi.waitFor(() => expect(a.links.get('x')?.state).toBe('closed'), 3000);
    full.close();
  });

  it('tells the other device when it is unlinked', async () => {
    const a = await peer('a');
    const store = await openStore();
    const unlinked = vi.fn();
    const hub = createHub({
      files: noFiles,
      store: store.sync,
      hello: async () => ({ device: await store.deviceId(), name: 'b', apps: {} }),
      onUnlinked: unlinked,
    });
    const [left, right] = memoryChannels();
    a.hub.connect('x', left);
    hub.connect('x', right);
    await vi.waitFor(() => expect(a.hub.status('x')?.state).toBe('up-to-date'), 3000);
    a.hub.disconnect('x', 'unlinked');
    await vi.waitFor(() => expect(unlinked).toHaveBeenCalledWith('x'), 3000);
    hub.close();
  });
});
