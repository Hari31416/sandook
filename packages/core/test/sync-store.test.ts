// The "Sync" section of docs/contracts.md, as far as the store goes.
// First, so that IndexedDB exists before Dexie looks for it.
import { device, install, MOVED, PLUGIN, start } from './core-helpers.js';
import type { Collection } from '@sandook/sdk';
import { describe, expect, it, vi } from 'vitest';
import { MAX_AHEAD_MS } from '../src/clock.js';
import type { RecordStore } from '../src/store.js';
import { bucketOf } from '../src/sync/digests.js';
import { durablePluginStore } from '../src/plugin-store.js';
import { openTab, text } from './files-helpers.js';
import {
  APP,
  collection,
  data,
  defaults,
  NOW,
  openStore,
  random,
  registration,
  send,
} from './helpers.js';

const CORE = '@core';

/** Sends only what differs, as the exchange does, and says how many states that took. */
async function syncFrom(from: RecordStore, to: RecordStore): Promise<number> {
  const theirs = await to.sync.collections();
  let sent = 0;
  for (const { app, collection, digest } of await from.sync.collections()) {
    if (theirs.some((t) => t.app === app && t.collection === collection && t.digest === digest)) {
      continue;
    }
    const mine = await from.sync.buckets(app, collection);
    const other = await to.sync.buckets(app, collection);
    for (const [bucket, value] of mine.entries()) {
      if (value === (other[bucket] ?? '')) continue;
      const known = new Map(await to.sync.records(app, collection, bucket));
      const ids = (await from.sync.records(app, collection, bucket))
        .filter(([id, d]) => known.get(id) !== d)
        .map(([id]) => id);
      const states = await from.sync.states(app, collection, ids);
      sent += states.length;
      await to.sync.apply(states);
    }
  }
  return sent;
}

const title = async (store: RecordStore, name: string, id = '1') =>
  (await store.records(APP).get<{ title: string }>(name, id))?.data.title;

describe('digests', () => {
  it('match once two devices hold the same, whatever order it came in', async () => {
    const a = await openStore();
    const b = await openStore();
    for (const name of ['plain', 'fields', 'both']) {
      for (let id = 0; id < 20; id++) await a.records(APP).put(name, `a${id}`, data('a'));
      for (let id = 0; id < 20; id++) await b.records(APP).put(name, `b${id}`, data('b'));
    }
    expect(await a.sync.collections()).not.toEqual(await b.sync.collections());
    expect(await syncFrom(a, b)).toBe(60);
    expect(await syncFrom(b, a)).toBe(60);
    expect(await a.sync.collections()).toEqual(await b.sync.collections());
    expect(await syncFrom(a, b)).toBe(0);
  });

  it('send one record when one changed', async () => {
    const a = await openStore();
    const b = await openStore();
    for (let id = 0; id < 50; id++) await a.records(APP).put('plain', `${id}`, data('x'));
    await syncFrom(a, b);
    await a.records(APP).put('plain', '7', data('y'));
    expect(await syncFrom(a, b)).toBe(1);
    expect(await title(b, 'plain', '7')).toBe('y');
  });

  it('kept up to date equal ones read fresh, through every kind of change', async () => {
    const name = crypto.randomUUID();
    const time = { now: NOW };
    const store = await openStore({ name, time });
    const other = await openStore({ time });
    await store.sync.collections();
    const fresh = async () => {
      const again = await openStore({ name, time });
      const result = await again.sync.collections();
      again.close();
      return result;
    };
    const steps: (() => Promise<unknown>)[] = [
      () => store.records(APP).put('plain', '1', data('a')),
      () => store.records(APP).delete('plain', '1'),
      async () => {
        time.now += MAX_AHEAD_MS * 2;
        await other.records(APP).put('plain', '2', data('ahead'));
        time.now -= MAX_AHEAD_MS * 2;
        await send(other, store);
        expect(await store.held()).toHaveLength(1);
      },
      async () => {
        time.now += MAX_AHEAD_MS * 2;
        await store.retryHeld();
        expect(await store.held()).toHaveLength(0);
      },
      () => store.moveApp(APP, PLUGIN),
      () => store.clearApp(PLUGIN),
    ];
    for (const step of steps) {
      await step();
      expect(await store.sync.collections()).toEqual(await fresh());
    }
  });

  it('notice folding the states of another version, which the app does not see', async () => {
    const two = { ...defaults(), plain: collection('latest', { version: 2 }) };
    const old = await openStore();
    await old.records(APP).put('plain', '1', data('a'));
    const store = await openStore({ register: false });
    await send(old, store);
    const before = await store.sync.collections();
    await store.register(APP, { ...registration(two), migrate: (_c, _v, list) => list });
    const after = await store.sync.collections();
    expect(after).not.toEqual(before);
  });

  it('put a record in the bucket its ID gives', async () => {
    const store = await openStore();
    await store.records(APP).put('plain', 'x', data('a'));
    const buckets = await store.sync.buckets(APP, 'plain');
    expect(buckets).toHaveLength(256);
    expect(buckets.filter(Boolean)).toEqual([buckets[bucketOf('x')]]);
    expect(await store.sync.records(APP, 'plain', bucketOf('x'))).toMatchObject([['x', /./]]);
  });
});

describe('what crosses', () => {
  const local = (): Record<string, Collection> => ({
    ...defaults(),
    view: collection('latest', { sync: false }),
  });

  it('leaves out local collections, also once the app is removed, and drops them on arrival', async () => {
    const a = await openStore({ register: false });
    const b = await openStore({ register: false });
    await a.register(APP, registration(local()));
    await b.register(APP, registration(local()));
    await a.records(APP).put('view', '1', data('mine'));
    await a.records(APP).put('plain', '1', data('shared'));
    a.unregister(APP);
    expect((await a.sync.collections()).map((each) => each.collection)).toEqual(['plain']);
    expect(await a.sync.states(APP, 'view', ['1'])).toEqual([]);
    expect(await a.sync.all()).toHaveLength(1);
    expect((await b.sync.apply(await a.exportStates())).touched).toEqual([
      { app: APP, collection: 'plain', id: '1' },
    ]);
    expect(await title(b, 'view')).toBeUndefined();
  });

  it('skips what is not a record state and keeps the rest', async () => {
    const a = await openStore();
    const b = await openStore();
    await a.records(APP).put('plain', '1', data('good'));
    const [good] = await a.exportStates();
    const strange = { ...good, app: '@other' };
    const unknown = { ...good, app: CORE, collection: 'secrets' };
    const result = await b.sync.apply([null, { app: APP }, good, strange, unknown]);
    expect(result).toEqual({
      skipped: 2,
      touched: [{ app: APP, collection: 'plain', id: '1' }],
      changes: [{ app: APP, added: 1, changed: 0, removed: 0 }],
    });
    expect(await b.exportStates()).toHaveLength(1);
    // The second time nothing changes, so nothing is passed on.
    expect((await b.sync.apply([good])).touched).toEqual([]);
  });

  it('keeps a paused app out, both ways, until it is turned on again', async () => {
    const a = await openStore();
    const b = await openStore();
    await a.records(APP).put('plain', '1', data('a'));
    await b.sync.setPaused(APP, true);
    expect(await b.sync.paused()).toEqual([APP]);
    await syncFrom(a, b);
    expect(await title(b, 'plain')).toBeUndefined();
    await b.records(APP).put('plain', '2', data('b'));
    expect(await b.sync.collections()).toEqual([]);
    expect(await b.sync.all()).toHaveLength(1);
    await b.sync.setPaused(APP, false);
    await syncFrom(a, b);
    await syncFrom(b, a);
    expect(await title(b, 'plain')).toBe('a');
    expect(await title(a, 'plain', '2')).toBe('b');
  });
});

describe('held changes', () => {
  it('of one record from a newer version become one, and apply after the update', async () => {
    const two = { ...defaults(), plain: collection('latest', { version: 2 }) };
    const newer = await openStore({ register: false });
    await newer.register(APP, registration(two));
    const store = await openStore();
    for (const name of ['one', 'two', 'three']) {
      await newer.records(APP).put('plain', '1', data(name));
      expect((await store.sync.apply(await newer.exportStates())).touched).toHaveLength(1);
    }
    expect(await store.held()).toHaveLength(1);
    await store.register(APP, { ...registration(two), migrate: (_c, _v, list) => list });
    expect(await store.held()).toEqual([]);
    expect(await title(store, 'plain')).toBe('three');
  });

  it('name the device whose clock is off, once its name has arrived', async () => {
    const time = { now: NOW };
    const other = await openStore({ time });
    const store = await openStore();
    await other.setDeviceName('Kitchen tablet');
    expect(await store.deviceName(await other.deviceId())).toBeUndefined();
    await send(other, store);
    expect(await store.deviceName(await other.deviceId())).toBe('Kitchen tablet');
    time.now += MAX_AHEAD_MS * 2;
    await other.records(APP).put('plain', '1', data('x'));
    await send(other, store);
    expect(await store.held()).toMatchObject([
      { reason: { kind: 'clock-ahead', deviceName: 'Kitchen tablet' } },
    ]);
  });
});

describe('deleting everywhere', () => {
  it('reaches other devices, in every collection', async () => {
    const a = await openStore();
    const b = await openStore();
    for (const name of ['plain', 'fields', 'both']) {
      await a.records(APP).put(name, '1', data('x'));
    }
    await syncFrom(a, b);
    await a.deleteApp(APP);
    await syncFrom(a, b);
    await syncFrom(b, a);
    for (const store of [a, b]) {
      for (const name of ['plain', 'fields', 'both']) {
        expect((await store.records(APP).list(name)).items).toEqual([]);
      }
    }
    expect(await a.sync.collections()).toEqual(await b.sync.collections());
  });

  it('keeps an edit another device made meanwhile, in a keep-both collection', async () => {
    const a = await openStore();
    const b = await openStore();
    const first = await a.records(APP).put('both', '1', data('x'));
    await syncFrom(a, b);
    const seen = await b.records(APP).get('both', '1');
    expect(seen?.data).toEqual(first.data);
    await b.records(APP).put('both', '1', data('edited'), { base: seen?.base as string });
    await a.deleteApp(APP);
    await syncFrom(a, b);
    await syncFrom(b, a);
    expect(await title(a, 'both')).toBe('edited');
    expect(await title(b, 'both')).toBe('edited');
  });

  it('covers held changes and apps that are not installed', async () => {
    const two = { ...defaults(), plain: collection('latest', { version: 2 }) };
    // Its clock is ahead, but not by enough to be held for that.
    const newer = await openStore({ register: false, time: { now: NOW + 60_000 } });
    await newer.register(APP, registration(two));
    await newer.records(APP).put('plain', '1', data('x'));
    const holding = await openStore();
    await send(newer, holding);
    expect(await holding.held()).toHaveLength(1);
    const without = await openStore({ register: false });
    await send(newer, without);
    for (const store of [holding, without]) {
      const target = await openStore({ register: false });
      await target.register(APP, registration(two));
      await send(newer, target);
      await store.deleteApp(APP);
      await syncFrom(store, target);
      expect(await title(target, 'plain')).toBeUndefined();
    }
  });

  it('ends access to files, where clearing here does not', async () => {
    const a = await openTab();
    const b = await openTab();
    await a.files.bound(APP).create(text('x'), { name: 'x.txt' });
    await syncFrom(a.store, b.store);
    await b.files.clearApp(APP);
    await syncFrom(b.store, a.store);
    expect(await a.files.bound(APP).list()).toHaveLength(1);
    await b.files.removeApp(APP);
    await syncFrom(a.store, b.store);
    expect(await b.files.bound(APP).list()).toHaveLength(1);
    await b.files.removeApp(APP);
    await syncFrom(b.store, a.store);
    expect(await a.files.bound(APP).list()).toEqual([]);
    expect(await a.files.core.unused()).toHaveLength(1);
  });

  it('is what the shell asks for with `everywhere`', async () => {
    const { core } = await start();
    await install(core);
    await (await core.apps.sdk(PLUGIN)).records.put('notes', '1', { title: 'x' });
    await core.apps.clearData(PLUGIN, { everywhere: true });
    expect((await (await core.apps.sdk(PLUGIN)).records.list('notes')).items).toEqual([]);
    const usage = (await core.storage.usage()).apps.find(({ app }) => app === PLUGIN);
    expect(usage?.recordBytes).toBeGreaterThan(0);
  });
});

describe('a plugin that moved', () => {
  it('gets what other devices still send under its old key', async () => {
    const other = await openTab();
    await other.store.register(PLUGIN, registration());
    await other.store.records(PLUGIN).put('plain', '1', data('old key'));
    await other.files.bound(PLUGIN).create(text('x'), { name: 'x.txt' });

    const tab = await openTab();
    const plugins = durablePluginStore(tab.store.db);
    await tab.store.register(MOVED, registration());
    await plugins.rememberMove({ from: PLUGIN, to: 'https://middle.example.com/manifest.json' });
    await plugins.rememberMove({ from: 'https://middle.example.com/manifest.json', to: MOVED });
    await tab.store.sync.apply(await other.store.sync.all());
    expect((await tab.store.records(MOVED).get('plain', '1'))?.data).toEqual(data('old key'));
    expect(await tab.files.bound(MOVED).list()).toHaveLength(1);
    expect(await tab.store.exportStates(PLUGIN)).toEqual([]);

    // Moving back, the old key is the plugin's own again.
    await plugins.rememberMove({ from: MOVED, to: PLUGIN });
    await tab.store.sync.apply(await other.store.sync.all());
    expect(await tab.store.exportStates(PLUGIN)).toHaveLength(1);
  });

  it('is remembered when the shell moves it', async () => {
    const on = device();
    const { core } = await start(on);
    await install(core);
    await core.plugins.accept((await core.plugins.offerMove(PLUGIN, MOVED)).id);

    const other = await openStore();
    const { notes } = (await core.apps.list()).find(({ key }) => key === MOVED)?.manifest
      .collections as Record<string, Collection>;
    await other.register(PLUGIN, registration({ notes: notes as Collection }));
    await other.records(PLUGIN).put('notes', '1', { title: 'late' });
    const disk = await openStore({ name: on.env.name, register: false });
    await disk.sync.apply(await other.sync.all());
    const moved = (await core.apps.sdk(MOVED)).records;
    await vi.waitFor(async () => {
      expect((await moved.list('notes')).items).toMatchObject([{ data: { title: 'late' } }]);
    });
  });
});

describe('random devices', () => {
  it('end with the same digests by sending only what differs', async () => {
    for (let seed = 1; seed <= 15; seed++) {
      const { below, pick } = random(seed);
      const time = { now: NOW };
      const stores = await Promise.all([1, 2, 3].map(() => openStore({ time })));
      for (let step = 0; step < 60; step++) {
        time.now += below(3);
        const store = pick(stores);
        const records = store.records(APP);
        const name = pick(['plain', 'fields', 'both']);
        const id = `${below(4)}`;
        const base = (await records.get(name, id))?.base;
        const options = base === undefined ? {} : { base };
        const action = below(10);
        if (action < 5) await records.put(name, id, data(`${step}`), options);
        else if (action < 7) await records.delete(name, id, options);
        else if (action === 7) await store.deleteApp(APP);
        else await syncFrom(store, pick(stores.filter((each) => each !== store)));
      }
      for (let round = 0; round < 2; round++) {
        for (const a of stores) for (const b of stores) if (a !== b) await syncFrom(a, b);
      }
      const [first, ...rest] = await Promise.all(stores.map((store) => store.sync.collections()));
      for (const each of rest) expect(each, `seed ${seed}`).toEqual(first);
      stores.forEach((store) => store.close());
    }
  });
});
