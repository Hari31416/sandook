// The simulation in docs/milestone-2.md. Split over several test files, which run side by side.
import { peer, settled, wire, type Peer } from './sync-helpers.js';
import type { Json } from '@sandook/sdk';
import { expect } from 'vitest';
import type { Registration } from '../src/store.js';
import { APP, data, defaults, NOW, openStore, random, registration } from './helpers.js';

/** Renames `body` to `text`, so the two versions store different data. */
const migrated = (): Registration => ({
  ...registration(
    Object.fromEntries(
      Object.entries(defaults()).map(([name, spec]) => [name, { ...spec, version: 2 }]),
    ),
  ),
  migrate: (_collection, _version, list) =>
    list.map((item) => {
      const { body, ...rest } = item as Record<string, Json>;
      return body === undefined ? rest : { ...rest, text: body };
    }),
});

/**
 * Four devices edit, connect and lose connections at random. One has an older version of the app,
 * and one does not have it. At the end both get the current version, and all must show the same.
 */
async function simulate(seed: number) {
  const r = random(seed);
  const time = { now: NOW };
  const peers: Peer[] = [];
  for (const name of ['a', 'b', 'old', 'without']) {
    const store = await openStore({ time, register: false });
    if (name === 'old') await store.register(APP, registration());
    else if (name !== 'without') await store.register(APP, migrated());
    peers.push(await peer(name, store));
  }
  const clocks = [0, 0, 60_000, 0];
  const lines = new Map<string, ReturnType<typeof wire>>();
  const late = (fn: () => void) => void setTimeout(fn, r.below(3));
  const connect = (x: Peer, y: Peer) => {
    const line = wire(x, y, late);
    lines.set(line.link, line);
  };
  let states = 0;
  const drop = (key: string) => {
    states += lines.get(key)?.states().length ?? 0;
    lines.get(key)?.drop();
    lines.delete(key);
  };

  for (let step = 0; step < 80; step++) {
    time.now += r.below(1000);
    const roll = r.next();
    if (roll < 0.15) {
      const x = r.pick(peers);
      const y = r.pick(peers.filter((each) => each !== x));
      const key = [x.name, y.name].sort().join('-');
      if (lines.has(key)) drop(key);
      connect(x, y);
    } else if (roll < 0.22 && lines.size > 0) {
      drop(r.pick([...lines.keys()]));
    } else if (roll < 0.35) {
      await new Promise((resolve) => setTimeout(resolve, r.below(15)));
    } else {
      const at = r.below(3);
      const { store } = peers[at] as Peer;
      const records = store.records(APP);
      const name = r.pick(['plain', 'fields', 'both']);
      const id = `${r.below(5)}`;
      // The old device's clock runs a minute ahead.
      time.now += clocks[at] as number;
      const found = await records.get(name, id);
      const field = at === 2 ? 'body' : r.pick(['text', 'rank']);
      const value = data(`t${step}`, { [field]: `${step}` });
      try {
        const base = found && { base: found.base };
        if (r.next() < 0.25) await records.delete(name, id, base);
        else if (found && name === 'fields') await records.update(name, id, { [field]: `${step}` });
        else await records.put(name, id, value, base);
      } catch (error) {
        // A sync changed or deleted the record between the read and the write.
        if (!/stale|not-found/.test((error as { code: string }).code)) throw error;
      }
      time.now -= clocks[at] as number;
    }
  }

  for (const key of [...lines.keys()]) drop(key);
  time.now += 60_000;
  // A line, so some changes have to pass through two devices.
  for (let i = 1; i < peers.length; i++) connect(peers[i - 1] as Peer, peers[i] as Peer);
  await settled(peers);

  for (const at of [2, 3]) await peers[at]?.store.register(APP, migrated());
  await new Promise((resolve) => setTimeout(resolve, 400));
  await settled(peers);

  const shown = await Promise.all(
    peers.map(async ({ store }) =>
      Object.fromEntries(
        await Promise.all(
          Object.keys(defaults()).map(async (name) => [
            name,
            (await store.records(APP).list(name)).items.map(({ id, data: d, conflict }) => ({
              id,
              d,
              conflict,
            })),
          ]),
        ),
      ),
    ),
  );
  const held = (await Promise.all(peers.map(({ store }) => store.held()))).flat();
  const sent = states + [...lines.values()].reduce((sum, line) => sum + line.states().length, 0);
  peers.forEach(({ hub }) => hub.close());
  return { shown, held, sent };
}

export async function simulateSeeds(from: number, to: number): Promise<void> {
  for (let seed = from; seed <= to; seed++) {
    const { shown, held, sent } = await simulate(seed);
    expect(held, `seed ${seed}`).toEqual([]);
    expect(sent).toBeGreaterThan(20);
    for (const other of shown.slice(1)) expect(other, `seed ${seed}`).toEqual(shown[0]);
  }
}
