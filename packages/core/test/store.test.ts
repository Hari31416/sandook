import type { Json } from '@sandook/sdk';
import { describe, expect, it } from 'vitest';
import { canonical } from '../src/json.js';
import type { RecordStore } from '../src/store.js';
import { APP, collection, data, defaults, openStore, random, send } from './helpers.js';

describe('lists for the shell', () => {
  const searchable = () => ({
    name: 'Sample',
    collections: {
      ...defaults(),
      both: collection('keep-both', {
        search: { title: 'title', text: ['body'], route: '/note/{id}' },
      }),
    },
  });

  it('lists conflicts with a title and a route', async () => {
    const a = await openStore();
    const b = await openStore();
    await a.register(APP, searchable());
    await a.records(APP).put('both', 'a/1', data('one'));
    await b.records(APP).put('both', 'a/1', data('two'));
    await send(b, a);
    expect(await a.conflicts()).toEqual([
      {
        app: APP,
        appName: 'Sample',
        collection: 'both',
        id: 'a/1',
        title: expect.stringMatching(/one|two/),
        route: '/note/a%2F1',
        versions: 2,
      },
    ]);
  });

  it('searches the declared fields as plain text', async () => {
    const store = await openStore();
    await store.register(APP, searchable());
    const records = store.records(APP);
    await records.put('both', 't', data('Roof repair'));
    await records.put('both', 'b', data('Other', { body: `${'x '.repeat(100)}the ROOF leaks` }));
    await records.put('plain', 'p', data('roof'));
    const hits = await store.search('roof');
    expect(hits).toMatchObject([
      { title: 'Roof repair', route: '/note/t', app: APP, score: 2 },
      { title: 'Other', route: '/note/b', score: 1 },
    ]);
    expect(hits[1]?.snippet).toContain('the ROOF leaks');
    expect(await store.search('roof', { limit: 1 })).toHaveLength(1);
    expect(await store.search('roof', { app: 'other' })).toEqual([]);
    expect(await store.search('  ')).toEqual([]);
  });

  it('counts, clears and moves an app', async () => {
    const store = await openStore();
    await store.records(APP).put('plain', '1', data('a', { rank: 1 }));
    await store.records(APP).put('plain', '2', data('b'));
    await store.records(APP).delete('plain', '2');
    const [before] = await store.usage();
    expect(before).toMatchObject({ app: APP, records: 1 });
    expect(before?.bytes).toBeGreaterThan(100);

    await store.moveApp(APP, 'https://example.com/manifest.json');
    store.unregister(APP);
    await store.register('https://example.com/manifest.json', {
      name: 'Moved',
      collections: defaults(),
    });
    const moved = store.records('https://example.com/manifest.json');
    expect((await moved.list('plain', { index: 'rank' })).items).toHaveLength(1);
    expect(await store.exportStates(APP)).toEqual([]);

    await store.clearApp('https://example.com/manifest.json');
    expect(await store.usage()).toEqual([]);
  });
});

/** Random writes through the real store on 4 devices, synced by export and apply. */
async function converge(seed: number) {
  const r = random(seed);
  const time = { now: 1_000_000_000 };
  const devices: RecordStore[] = [];
  // Each device with the app has three tabs, each with its own memory of what it last read.
  const tabs: { store: RecordStore; bases: Map<string, string> }[][] = [];
  for (let i = 0; i < 4; i++) {
    const name = crypto.randomUUID();
    const register = i < 3;
    devices.push(await openStore({ name, time, register }));
    if (!register) continue;
    const others = [await openStore({ name, time }), await openStore({ name, time })];
    tabs.push([devices[i] as RecordStore, ...others].map((store) => ({ store, bases: new Map() })));
  }
  let kept = 0;

  for (let step = 0; step < 60; step++) {
    time.now += r.below(1000);
    const at = r.below(3);
    if (r.next() < 0.3) {
      await send(devices[at] as RecordStore, r.pick(devices));
      continue;
    }
    const tab = r.pick(tabs[at] ?? []);
    const records = tab.store.records(APP);
    const name = r.pick(['plain', 'fields', 'both']);
    const id = r.pick(['x', 'y']);
    const found = await records.get(name, id);
    const base = found && r.next() < 0.5 ? (await records.versions(name, id)).base : found?.base;
    const options = base === undefined ? {} : { base };
    const value = data(`t${r.below(100)}`, { [r.pick(['body', 'rank'])]: String(step) } as Record<
      string,
      Json
    >);
    const remembered = tab.bases.get(id);
    if (name === 'both' && remembered !== undefined && r.next() < 0.7) {
      // Typing on: the base this tab holds may be long out of date.
      const saved = await records.put(name, id, value, { base: remembered, stale: 'keep-both' });
      tab.bases.set(id, saved.base);
      if (saved.conflict) kept++;
    } else if (r.next() < 0.25) await records.delete(name, id, options);
    else if (found && name === 'fields' && r.next() < 0.5) {
      await records.update(name, id, { body: `u${step}` });
    } else {
      const saved = await records.put(name, id, value, options);
      if (name === 'both') tab.bases.set(id, saved.base);
    }
  }
  for (let round = 0; round < 2; round++) {
    for (const to of devices) for (const from of devices) await send(from, to);
  }
  const results = await Promise.all(
    devices.map(async (device) => (await device.exportStates()).map(canonical).sort().join('\n')),
  );
  devices.forEach((device) => device.close());
  tabs.flat().forEach(({ store }) => store.close());
  return { results, kept };
}

describe('convergence through the store', () => {
  it('leaves every device with the same states', async () => {
    let conflicts = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { results, kept } = await converge(seed);
      const [first, ...rest] = results;
      conflicts += kept;
      expect(first).not.toBe('');
      for (const other of rest) expect(other, `seed ${seed}`).toBe(first);
    }
    expect(conflicts).toBeGreaterThan(20);
  });
});
