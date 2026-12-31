// The simulation from the spikes branch, run against the real clock, write, merge and migration
// code. Four devices edit offline on different app versions: version 2 renames a field, version 3
// changes the merge strategy. Two more do not have the app and only pass states along. One clock
// runs ahead. Devices exchange states in random pairs.
import type { Collection, MergeStrategy } from '@sandook/sdk';
import { describe, expect, it } from 'vitest';
import { migrateStates } from '../src/apply/migrate-state.js';
import { clockTime, latestClock, MAX_AHEAD_MS, nextClock } from '../src/clock.js';
import type { Registration } from '../src/context.js';
import { canonical, type JsonObject } from '../src/json.js';
import { dot, joinStates, mergeStates } from '../src/merge/merge.js';
import { maxClock, type State, type Version } from '../src/merge/state.js';
import { liveVersions, view } from '../src/merge/view.js';
import { writeState } from '../src/merge/write.js';
import { random } from './helpers.js';

const DEVICES = 4;
const TABS = 3;
const RELAYS = 2;
const LATEST = 3;
const strategies: MergeStrategy[] = ['latest', 'latest-per-field', 'keep-both'];
const changes = strategies.flatMap((from) =>
  strategies.flatMap((to) => (from === to ? [] : [[from, to] as const])),
);

const registration: Registration = {
  name: 'Sample',
  collections: {},
  // Version 2 renames `a` to `name` and drops `c`. Version 3 only changes the strategy.
  migrate: (_collection, version, list) =>
    list.map((data) => {
      if (version !== 2) return data;
      const { a, c: _c, ...rest } = data as JsonObject;
      return { ...rest, ...(a !== undefined && { name: a }) };
    }),
};

async function migrateOne(spec: Collection, state: State): Promise<State> {
  const one = { ...registration, collections: { sample: spec } };
  const result = (await migrateStates(one, [{ collection: 'sample', state }])).get(state);
  if (result === undefined || result instanceof Error) throw result ?? new Error('not migrated');
  return result;
}

interface Device {
  /** Undefined: the app is not installed. */
  version: number | undefined;
  /** With the app, at most one state, at its version. Without, one per version. */
  states: State[];
  held: State[];
  clock: string | undefined;
  skew: number;
  seq: number;
  /** For each tab, the versions its base covers. It goes stale as others save and sync. */
  tabs: (ReadonlySet<string> | undefined)[];
}

type Join = (...states: State[]) => State[];

interface Result {
  failure: string | undefined;
  held: { newer: number; ahead: number };
  /** Times a device without the app held states of two versions at once. */
  apart: number;
  /** Saves from a tab that had not seen every version. */
  staleSaves: number;
  /** Times one state held two versions from one device. */
  twins: number;
}

/** `join` is how a device without the app combines states. */
async function run(from: MergeStrategy, to: MergeStrategy, seed: number, join: Join = joinStates) {
  const r = random(seed);
  const spec = (version: number): Collection => ({
    version,
    merge: version < LATEST ? from : to,
    schema: { type: 'object' },
  });
  const devices: Device[] = Array.from({ length: DEVICES + RELAYS }, (_, index) => ({
    version: index < DEVICES ? 1 : undefined,
    states: [],
    held: [],
    clock: undefined,
    // One device's clock is far ahead, so its changes are held for a while.
    skew: index === 3 ? 3 * MAX_AHEAD_MS : 0,
    seq: 0,
    tabs: Array.from({ length: TABS }, () => undefined),
  }));
  // Every `keep-both` version written, and every one a write replaced.
  const written = new Set<string>();
  const replaced = new Set<string>();
  let staleSaves = 0;
  let twins = 0;
  const relayed: State[][] = [];
  const held = { newer: 0, ahead: 0 };
  let apart = 0;
  let now = 1_000_000_000;

  const migrate = (state: State, version: number) =>
    state.schema < version ? migrateOne(spec(version), state) : Promise.resolve(state);

  const receive = async (device: Device, state: State) => {
    if (clockTime(maxClock(state)) > now + device.skew + MAX_AHEAD_MS) {
      held.ahead++;
      device.held.push(state);
    } else if (device.version === undefined) {
      device.states = join(...device.states, state);
      relayed.push(device.states);
      if (device.states.length > 1) apart++;
    } else if (state.schema > device.version) {
      held.newer++;
      device.held.push(state);
    } else {
      const ready = await migrate(state, device.version);
      device.states = [mergeStates(device.states[0], ready)];
      device.clock = latestClock(device.clock, maxClock(ready));
    }
  };
  const retry = async (device: Device) => {
    for (const state of device.held.splice(0)) await receive(device, state);
  };
  const send = async (source: Device, target: Device) => {
    for (const state of [...source.states, ...source.held]) await receive(target, state);
    await retry(target);
  };
  const update = async (device: Device, version: number) => {
    device.version = version;
    device.states = await Promise.all(device.states.map((state) => migrate(state, version)));
    await retry(device);
  };

  const edit = (device: Device, index: number) => {
    const version = device.version as number;
    const { merge } = spec(version);
    device.clock = nextClock(device.clock, now + device.skew, `device-${index}`);
    const value = r.below(1000);
    const names = version === 1 ? ['a', 'b', 'c'] : ['name', 'b'];
    const kind = r.next();
    const [current] = device.states;
    // A tab keeps what it last wrote, or reads again: what `get` shows, or every version.
    const tab = r.below(TABS);
    const versions = current?.merge === 'keep-both' ? current.versions : [];
    const reading = r.next();
    if (reading < 0.15) device.tabs[tab] = new Set(liveVersions(versions).slice(0, 1).map(dot));
    else if (reading < 0.3) device.tabs[tab] = new Set(versions.map(dot));
    const covers = device.tabs[tab];
    const change =
      kind < 0.2
        ? { op: 'delete' as const }
        : kind < 0.5 && current && view(current) && merge !== 'keep-both'
          ? { op: 'update' as const, fields: { [r.pick(names)]: value } }
          : {
              op: 'put' as const,
              data: Object.fromEntries(
                names.filter(() => r.next() < 0.8).map((name) => [name, value]),
              ),
            };
    const next = writeState(current, change, {
      merge,
      version,
      schema: { type: 'object' },
      clock: device.clock,
      device: `device-${index}`,
      n: device.seq + 1,
      // A tab that has read nothing replaces nothing.
      covers: covers ?? new Set(),
    });
    if (next) {
      device.seq++;
      device.states = [next];
      if (next.merge !== 'keep-both') return;
      const name = dot({ device: `device-${index}`, n: device.seq } as Version);
      written.add(name);
      const gone = versions.map(dot).filter((each) => covers?.has(each));
      gone.forEach((each) => replaced.add(each));
      if (gone.length < versions.length) staleSaves++;
      device.tabs[tab] = new Set([name]);
      if (new Set(next.versions.map((each) => each.device)).size < next.versions.length) twins++;
    }
  };

  for (let step = r.below(30) + 10; step > 0; step--) {
    now += r.below(MAX_AHEAD_MS / 4);
    const index = r.below(DEVICES);
    const device = devices[index] as Device;
    const roll = r.next();
    if (roll < 0.45) edit(device, index);
    else if (roll < 0.9) await send(r.pick(devices), r.pick(devices));
    else if ((device.version as number) < LATEST) {
      await update(device, r.next() < 0.7 ? (device.version as number) + 1 : LATEST);
    }
  }

  const result = (failure?: string): Result => ({ failure, held, apart, staleSaves, twins });
  // The merge laws, over what the devices without the app actually held.
  const same = (x: State[], y: State[]) => canonical(x) === canonical(y);
  if (relayed.length) {
    for (let i = 0; i < 40; i++) {
      const [x, y, z] = [r.pick(relayed), r.pick(relayed), r.pick(relayed)];
      if (!same(join(...x, ...y), join(...y, ...x))) return result('commutative');
      if (!same(join(...join(...x, ...y), ...z), join(...x, ...join(...y, ...z)))) {
        return result('associative');
      }
      if (!same(join(...x, ...x), x)) return result('idempotent');
    }
  }

  // Time passes, every app is updated, and everyone hears from everyone.
  now += 100 * MAX_AHEAD_MS;
  const installed = devices.slice(0, DEVICES);
  for (const device of installed) await update(device, LATEST);
  for (let round = 0; round < 3; round++) {
    const order = [...devices].sort(() => r.next() - 0.5);
    for (const target of order) for (const source of order) await send(source, target);
  }
  if (installed.some((device) => device.held.length)) return result('still held');

  const visible = installed.map(({ states: [state] }) => {
    const shown = state && view(state);
    const versions =
      state?.merge === 'keep-both' ? liveVersions(state.versions).map((each) => each.data) : [];
    return canonical({ data: shown?.data, conflict: shown?.conflict, versions });
  });
  if (new Set(visible).size > 1) return result('converge');
  if (visible.some((text) => /"[ac]":/.test(text))) return result('unmigrated field visible');
  // Where the strategy never changes, exactly the versions nothing replaced are left.
  if (from === 'keep-both' && to === 'keep-both') {
    const left = installed[0]?.states[0];
    const names = left?.merge === 'keep-both' ? left.versions.map(dot).sort() : [];
    const expected = [...written].filter((name) => !replaced.has(name)).sort();
    if (canonical(names) !== canonical(expected)) return result('lost or revived a version');
  }
  return result();
}

describe('merge simulation', () => {
  const runs = 300;

  it.each(changes)('%s, renamed, then %s converges', async (from, to) => {
    let newer = 0;
    let ahead = 0;
    let apart = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const result = await run(from, to, seed);
      expect(result.failure, `seed ${seed}, ${from} then ${to}`).toBeUndefined();
      newer += result.held.newer;
      ahead += result.held.ahead;
      apart += result.apart;
    }
    // The runs must really have exercised held records and versions kept apart.
    expect(newer).toBeGreaterThan(100);
    expect(ahead).toBeGreaterThan(100);
    expect(apart).toBeGreaterThan(100);
  });

  // The first engine merged across versions on devices without the app, and labelled the result
  // with the newer one.
  it('keep-both with several tabs per device loses no edit', async () => {
    let staleSaves = 0;
    let twins = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const result = await run('keep-both', 'keep-both', seed);
      expect(result.failure, `seed ${seed}`).toBeUndefined();
      staleSaves += result.staleSaves;
      twins += result.twins;
    }
    // Saves really did go stale, and states really held two versions of one device.
    expect(staleSaves).toBeGreaterThan(runs);
    expect(twins).toBeGreaterThan(runs);
  });

  it('detects what merging across versions breaks', async () => {
    const across: Join = (...states) => {
      const merged = states.reduce<State | undefined>((a, b) => {
        if (!a) return b;
        const schema = Math.max(a.schema, b.schema);
        if (a.merge === b.merge) return mergeStates({ ...a, schema }, { ...b, schema });
        if (a.schema !== b.schema) return a.schema > b.schema ? a : b;
        return a.merge > b.merge ? a : b;
      }, undefined);
      return merged ? [merged] : [];
    };
    const failures = new Set<string>();
    for (const [from, to] of changes) {
      for (let seed = 1; seed <= 100; seed++) {
        const { failure } = await run(from, to, seed, across);
        if (failure) failures.add(failure);
      }
    }
    // In these runs the old rule still converges. What it breaks is that a device on the newest
    // version ends up showing data that was never migrated.
    expect([...failures]).toContain('unmigrated field visible');
  });

  // The simpler per-field design the contract rejects: a delete clock that later edits revive.
  it('detects divergence in the known-bad per-field design', () => {
    interface Naive {
      deleted: number;
      fields: Map<string, number>;
    }
    const merge = (x: Naive | undefined, y: Naive | undefined): Naive | undefined => {
      if (!x || !y) return x ?? y;
      const deleted = Math.max(x.deleted, y.deleted);
      const fields = new Map(x.fields);
      for (const [name, at] of y.fields) fields.set(name, Math.max(at, fields.get(name) ?? 0));
      const revived = [...fields.values()].some((at) => at > deleted);
      return { deleted, fields: revived ? fields : new Map() };
    };
    const edit = (s: Naive | undefined, at: number, r: ReturnType<typeof random>) => {
      const remove = r.next() < 0.25;
      const all = () => new Map(['a', 'b', 'c'].map((name) => [name, at]));
      if (!s || s.fields.size === 0) {
        return remove ? s : { deleted: s?.deleted ?? 0, fields: all() };
      }
      if (remove) return { deleted: at, fields: new Map<string, number>() };
      return { deleted: s.deleted, fields: new Map(s.fields).set(r.pick(['a', 'b', 'c']), at) };
    };
    const diverges = (seed: number) => {
      const r = random(seed);
      const states: (Naive | undefined)[] = Array.from({ length: DEVICES });
      for (let step = 1; step < r.below(18) + 5; step++) {
        const d = r.below(DEVICES);
        states[d] =
          r.next() < 0.6
            ? edit(states[d], step * 10 + d, r)
            : merge(states[d], states[r.below(DEVICES)]);
      }
      const outcomes = Array.from({ length: 5 }, () => {
        const order = [...states].sort(() => r.next() - 0.5);
        const result = order.reduce(merge, undefined);
        return JSON.stringify(result && [result.deleted, [...result.fields].sort()]);
      });
      return new Set(outcomes).size > 1;
    };
    const failures = Array.from({ length: 2000 }, (_, seed) => diverges(seed)).filter(Boolean);
    expect(failures.length).toBeGreaterThan(0);
  });
});

describe('merge ties', () => {
  const clock = (time: number) => nextClock(undefined, time, 'device');
  const fields = (entries: Record<string, [number, string]>): State => ({
    merge: 'latest-per-field',
    schema: 1,
    life: clock(1),
    deleted: false,
    fields: Object.fromEntries(
      Object.entries(entries).map(([name, [at, value]]) => [name, { clock: clock(at), value }]),
    ),
  });
  const renamed = (state: State) =>
    migrateOne({ version: 2, merge: 'latest-per-field', schema: {} }, state);

  it('settles a rename made on two devices from different edits, in either order', async () => {
    // Both records have the same highest clock, so the renamed field ties.
    const one = await renamed(fields({ a: [2, 'one'], b: [9, 'same'] }));
    const two = await renamed(fields({ a: [3, 'two'], b: [9, 'same'] }));
    expect(canonical(mergeStates(one, two))).toBe(canonical(mergeStates(two, one)));
  });

  it('never merges across versions or strategies', async () => {
    const old = fields({ a: [1, 'x'] });
    const migrated = await renamed(old);
    const other: State = { merge: 'latest', schema: 1, clock: clock(5), data: { a: 'y' } };
    expect(() => mergeStates(old, migrated)).toThrow();
    expect(() => mergeStates(old, other)).toThrow();
    expect(joinStates(migrated, other, old)).toEqual([other, old, migrated]);
    expect(joinStates(old, migrated, other)).toEqual([other, old, migrated]);
  });
});
