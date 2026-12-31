// The "Merge", "Rules around the merge" and "Schema changes" sections of docs/contracts.md,
// through the store.
import type { Collection, Json } from '@sandook/sdk';
import { describe, expect, it, vi } from 'vitest';
import { migrateStates } from '../src/apply/migrate-state.js';
import { MAX_AHEAD_MS } from '../src/clock.js';
import type { RecordStore, Registration } from '../src/store.js';
import { APP, collection, data, defaults, NOW, openStore, registration, send } from './helpers.js';

const get = async (store: RecordStore, name: string, id = '1') =>
  (await store.records(APP).get(name, id))?.data;

/** Two devices whose clocks the test controls. */
async function pair() {
  const time = { now: NOW };
  const a = await openStore({ time });
  const b = await openStore({ time });
  const tick = () => void (time.now += 10);
  const sync = async () => {
    await send(a, b);
    await send(b, a);
  };
  return { a, b, time, tick, sync };
}

describe('Merge', () => {
  it('latest: the later write wins, and a delete is a write', async () => {
    const { a, b, tick, sync } = await pair();
    await a.records(APP).put('plain', '1', data('first'));
    tick();
    await b.records(APP).put('plain', '1', data('second'));
    await sync();
    expect(await get(a, 'plain')).toEqual(data('second'));
    tick();
    await a.records(APP).delete('plain', '1');
    await sync();
    expect(await get(b, 'plain')).toBeUndefined();
    tick();
    await b.records(APP).put('plain', '1', data('back'));
    await sync();
    expect(await get(a, 'plain')).toEqual(data('back'));
  });

  it('latest-per-field: changes to different fields both survive', async () => {
    const { a, b, tick, sync } = await pair();
    await a.records(APP).put('fields', '1', data('habit', { body: 'red' }));
    await sync();
    tick();
    await a.records(APP).put('fields', '1', data('renamed', { body: 'red' }));
    await b.records(APP).update('fields', '1', { body: 'blue' });
    await sync();
    expect(await get(a, 'fields')).toEqual(data('renamed', { body: 'blue' }));
    expect(await get(b, 'fields')).toEqual(data('renamed', { body: 'blue' }));
  });

  it('latest-per-field: a delete wins over a later edit', async () => {
    const { a, b, tick, sync } = await pair();
    await a.records(APP).put('fields', '1', data('x'));
    await sync();
    await a.records(APP).delete('fields', '1');
    tick();
    await b.records(APP).update('fields', '1', { body: 'later' });
    await sync();
    expect(await get(a, 'fields')).toBeUndefined();
    expect(await get(b, 'fields')).toBeUndefined();

    // Writing to a deleted record starts a new life.
    tick();
    await b.records(APP).put('fields', '1', data('new'));
    await sync();
    expect(await get(a, 'fields')).toEqual(data('new'));
  });

  it('latest-per-field: of two creations the later wins whole, then fields merge', async () => {
    const { a, b, tick, sync } = await pair();
    await a.records(APP).put('fields', 'habit:2026-12-31', data('a', { body: 'only on a' }));
    tick();
    await b.records(APP).put('fields', 'habit:2026-12-31', data('b'));
    await sync();
    expect(await get(a, 'fields', 'habit:2026-12-31')).toEqual(data('b'));
    tick();
    await a.records(APP).update('fields', 'habit:2026-12-31', { rank: 1 });
    await b.records(APP).update('fields', 'habit:2026-12-31', { body: 'x' });
    await sync();
    expect(await get(b, 'fields', 'habit:2026-12-31')).toEqual(data('b', { rank: 1, body: 'x' }));
  });

  it('keep-both: an edit survives a delete on another device', async () => {
    const { a, b, sync } = await pair();
    await a.records(APP).put('both', '1', data('note'));
    await sync();
    const [onA, onB] = [
      await a.records(APP).get('both', '1'),
      await b.records(APP).get('both', '1'),
    ];
    await a.records(APP).delete('both', '1', { base: onA?.base as string });
    await b.records(APP).put('both', '1', data('edited'), { base: onB?.base as string });
    await sync();
    for (const store of [a, b]) {
      expect(await store.records(APP).get('both', '1')).toMatchObject({
        data: { title: 'edited' },
        conflict: true,
      });
    }
    const { base } = await a.records(APP).versions('both', '1');
    await a.records(APP).delete('both', '1', { base });
    await sync();
    expect(await get(b, 'both')).toBeUndefined();
    expect(await b.conflicts()).toEqual([]);
  });
});

describe('Rules around the merge', () => {
  it('holds a change from a clock more than 5 minutes ahead until its time passes', async () => {
    const time = { now: NOW };
    const right = await openStore({ time });
    const wrong = await openStore({ time: { now: NOW + 3 * MAX_AHEAD_MS } });
    await wrong.records(APP).put('plain', '1', data('future'));

    expect((await send(wrong, right)).apps).toMatchObject([{ app: APP, held: 1, added: 0 }]);
    await send(wrong, right);
    expect(await get(right, 'plain')).toBeUndefined();
    expect(await right.held()).toEqual([
      {
        app: APP,
        appName: 'Sample',
        collection: 'plain',
        id: '1',
        reason: {
          kind: 'clock-ahead',
          deviceId: await wrong.deviceId(),
          appliesAt: NOW + 2 * MAX_AHEAD_MS,
        },
      },
    ]);
    // It is kept, so a backup carries it.
    expect(await right.exportStates()).toHaveLength(1);

    time.now = NOW + 2 * MAX_AHEAD_MS;
    await right.retryHeld();
    expect(await get(right, 'plain')).toEqual(data('future'));
    expect(await right.held()).toEqual([]);
    // The clock moved past what it applied, so a local write now wins.
    await right.records(APP).put('plain', '1', data('after'));
    await send(right, wrong);
    expect(await get(wrong, 'plain')).toEqual(data('after'));
  });

  it('accepts a clock up to 5 minutes ahead', async () => {
    const right = await openStore();
    const near = await openStore({ time: { now: NOW + MAX_AHEAD_MS } });
    await near.records(APP).put('plain', '1', data('near'));
    await send(near, right);
    expect(await get(right, 'plain')).toEqual(data('near'));
  });

  it('makes a new device ID whenever storage is new', async () => {
    const name = crypto.randomUUID();
    const store = await openStore({ name });
    const first = await store.deviceId();
    store.close();
    const reopened = await openStore({ name });
    expect(await reopened.deviceId()).toBe(first);
    await reopened.wipe();
    expect(await reopened.deviceId()).not.toBe(first);
  });

  it('does not reuse version numbers after an app is cleared', async () => {
    const { a, b, sync } = await pair();
    const first = await a.records(APP).put('both', '1', data('old'));
    await a.records(APP).put('both', '1', data('older'), { base: first.base });
    await sync();
    await a.clearApp(APP);
    await a.register(APP, registration());
    await a.records(APP).put('both', '1', data('fresh'));
    await send(a, b);
    // The new version must not look already seen.
    expect(await get(b, 'both')).toEqual(data('fresh'));
  });

  it('restores by merging, and replace starts from empty', async () => {
    const { a, b, tick } = await pair();
    await a.records(APP).put('plain', 'kept', data('local'));
    await b.records(APP).put('plain', '1', data('backed up'));
    const backup = await b.exportStates();

    const preview = await a.apply(backup, { dryRun: true });
    expect(preview.apps).toEqual([
      { app: APP, added: 1, changed: 0, removed: 0, conflicts: 0, held: 0 },
    ]);
    expect(await get(a, 'plain')).toBeUndefined();
    await a.apply(backup);
    expect(await get(a, 'plain', 'kept')).toEqual(data('local'));
    expect((await a.apply(backup)).apps).toEqual([]);

    tick();
    await a.wipe();
    await a.apply(backup);
    expect(await get(a, 'plain', 'kept')).toBeUndefined();
    expect(await get(a, 'plain')).toEqual(data('backed up'));
  });

  it('keeps deletion markers, so a device that was away cannot bring a record back', async () => {
    const { a, b, tick, sync } = await pair();
    for (const name of ['plain', 'fields']) await a.records(APP).put(name, '1', data('x'));
    await sync();
    tick();
    for (const name of ['plain', 'fields']) await a.records(APP).delete(name, '1');
    await send(b, a);
    expect(await get(a, 'plain')).toBeUndefined();
    expect(await get(a, 'fields')).toBeUndefined();
  });

  it('stores, merges and passes on records of apps that are not installed', async () => {
    const { a, b, tick } = await pair();
    const relay = await openStore({ register: false });
    await a.records(APP).put('fields', '1', data('x'));
    await send(a, b);
    tick();
    await a.records(APP).update('fields', '1', { rank: 1 });
    await b.records(APP).update('fields', '1', { body: 'y' });
    await send(a, relay);
    await send(b, relay);
    expect(await relay.usage()).toMatchObject([{ app: APP, records: 1 }]);
    await send(relay, a);
    expect(await get(a, 'fields')).toEqual(data('x', { rank: 1, body: 'y' }));

    await relay.register(APP, registration());
    expect(await get(relay, 'fields')).toEqual(data('x', { rank: 1, body: 'y' }));
    expect((await relay.records(APP).list('fields', { index: 'rank' })).items).toHaveLength(1);
  });

  it('validates a collection that only a later version of the app declares', async () => {
    const source = await openStore({ register: false });
    const loose = collection('latest', { schema: { type: 'object' } });
    await source.register(APP, { name: 'Loose', collections: { later: loose } });
    await source.records(APP).put('later', '1', { title: 7 });
    const target = await openStore({ register: false });
    await send(source, target);
    await target.register(APP, registration());
    await target.register(APP, registration({ ...defaults(), later: collection('latest') }));
    expect(await target.held()).toMatchObject([{ reason: { kind: 'invalid' } }]);
  });

  it('holds and shows a record that fails validation', async () => {
    const source = await openStore({ register: false });
    await source.register(APP, {
      name: 'Loose',
      collections: { plain: collection('latest', { schema: { type: 'object' } }) },
    });
    await source.records(APP).put('plain', '1', { title: 7 });

    const installed = await openStore();
    await send(source, installed);
    const invalid = { kind: 'invalid', problems: ['title: must be string'] };
    expect(await installed.held()).toMatchObject([{ reason: invalid }]);
    expect(await get(installed, 'plain')).toBeUndefined();

    // The same, when it arrives before the app is installed.
    const later = await openStore({ register: false });
    await send(source, later);
    expect(await later.held()).toEqual([]);
    await later.register(APP, registration());
    expect(await later.held()).toMatchObject([{ reason: invalid }]);
    expect(await get(later, 'plain')).toBeUndefined();
  });

  it('refuses input that is not a record state, changing nothing', async () => {
    const source = await openStore();
    await source.records(APP).put('plain', '1', data('x'));
    const [good] = await source.exportStates();
    const target = await openStore();
    const bad = { ...good, state: { merge: 'latest', schema: 1, clock: 'soon', data: {} } };
    await expect(target.apply([good as never, bad as never])).rejects.toMatchObject({
      code: 'invalid',
    });
    expect(await target.exportStates()).toEqual([]);
  });
});

/** Version 2 of the collections renames `title` to `name`. */
function version2(merge: Collection['merge'] = 'latest-per-field'): Registration {
  const upgraded = collection(merge, {
    version: 2,
    schema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        body: { type: 'string' },
        rank: { type: 'integer' },
      },
    },
  });
  return {
    name: 'Sample',
    collections: { ...defaults(), fields: upgraded },
    migrate: async (_collection, _version, list) =>
      list.map((old) => {
        const { title, ...rest } = old as Record<string, Json>;
        return { ...rest, name: title as string };
      }),
  };
}

describe('Schema changes', () => {
  it('needs no new version for an optional field', async () => {
    const newer = defaults();
    (newer.plain?.schema.properties as Record<string, unknown>).extra = { type: 'string' };
    const { a, b, tick } = await pair();
    await b.register(APP, { name: 'Sample', collections: newer });
    await b.records(APP).put('plain', '1', data('x', { extra: 'new' }));
    await send(b, a);
    tick();
    await a.records(APP).put('plain', '1', data('y'));
    await send(a, b);
    expect(await get(b, 'plain')).toEqual(data('y', { extra: 'new' }));
  });

  it('migrates without changing clocks', async () => {
    const store = await openStore();
    await store.records(APP).put('fields', '1', data('x', { rank: 1 }));
    const [before] = await store.exportStates();
    await store.register(APP, version2());
    const [after] = await store.exportStates();
    expect(await get(store, 'fields')).toEqual({ name: 'x', rank: 1 });
    expect(after?.state).toMatchObject({ schema: 2 });
    expect(
      JSON.stringify(after)
        .match(/\d{15}-\d{6}-[\w-]+/g)
        ?.sort()[0],
    ).toBe(
      JSON.stringify(before)
        .match(/\d{15}-\d{6}-[\w-]+/g)
        ?.sort()[0],
    );
    expect((await store.records(APP).list('fields', { index: 'rank' })).items).toHaveLength(1);
  });

  it('carries an edit from an old device into the renamed field', async () => {
    const { a, b, tick } = await pair();
    await a.records(APP).put('fields', '1', data('x', { body: 'b' }));
    await send(a, b);
    await a.register(APP, version2());
    tick();
    await b.records(APP).update('fields', '1', { title: 'edited' });
    await send(b, a);
    expect(await get(a, 'fields')).toEqual({ name: 'edited', body: 'b' });
  });

  it('holds records from a newer version until the app is updated', async () => {
    const { a, b } = await pair();
    await b.register(APP, version2());
    await b.records(APP).put('fields', '1', { name: 'newer' });
    await send(b, a);
    expect(await a.held()).toMatchObject([{ reason: { kind: 'newer-version', version: 2 } }]);
    expect(await get(a, 'fields')).toBeUndefined();
    await a.register(APP, version2());
    expect(await a.held()).toEqual([]);
    expect(await get(a, 'fields')).toEqual({ name: 'newer' });
  });

  it('holds records stored before an older app was installed', async () => {
    const source = await openStore();
    await source.register(APP, version2());
    await source.records(APP).put('fields', '1', { name: 'newer' });
    const target = await openStore({ register: false });
    await send(source, target);
    await target.register(APP, registration());
    expect(await target.held()).toMatchObject([{ reason: { kind: 'newer-version' } }]);
  });

  it('keeps the old records until the whole migration succeeds', async () => {
    const store = await openStore();
    await store.records(APP).put('fields', '1', data('one'));
    await store.records(APP).put('fields', '2', data('two'));
    const before = await store.exportStates();
    const failing: Registration = {
      ...version2(),
      migrate: (_c, _v, list) =>
        list.map((old) => {
          const { title } = old as { title: string };
          if (title === 'two') throw new Error('broken');
          return { name: title };
        }),
    };
    await expect(store.register(APP, failing)).rejects.toMatchObject({ code: 'invalid' });
    expect(await store.exportStates()).toEqual(before);
    expect(await store.held()).toEqual([]);
    await store.register(APP, registration());
    expect(await get(store, 'fields', '1')).toEqual(data('one'));
  });

  it('gives up on a migration that fails for every record without trying each one', async () => {
    const spec = collection('latest', { version: 2 });
    const migrate = vi.fn(() => {
      throw new Error('broken');
    });
    const items = Array.from({ length: 2000 }, (_, i) => ({
      collection: 'plain',
      state: { schema: 1, merge: 'latest' as const, clock: `${i}`, data: { title: 'a' } },
    }));
    const results = await migrateStates(
      { name: 'x', collections: { plain: spec }, migrate },
      items,
    );
    expect(results.size).toBe(2000);
    expect([...results.values()].every((result) => result instanceof Error)).toBe(true);
    expect(migrate.mock.calls.length).toBeLessThan(200);
  });

  it('migrates in one call, and narrows a failing list down to the record at fault', async () => {
    const source = await openStore();
    for (const id of ['1', '2', '3', '4']) await source.records(APP).put('fields', id, data(id));
    // Never validated on this device, so the bad one is held and does not stop the others.
    const target = await openStore({ register: false });
    await send(source, target);
    const sizes: number[] = [];
    await target.register(APP, {
      ...version2(),
      migrate: (_c, _v, list) => {
        sizes.push(list.length);
        return list.map((old) => {
          const { title } = old as { title: string };
          if (title === '3') throw new Error('broken');
          return { name: title };
        });
      },
    });
    expect(sizes[0]).toBe(4);
    expect((await target.records(APP).list('fields')).items.map((each) => each.id)).toEqual([
      '1',
      '2',
      '4',
    ]);
    expect(await target.held()).toMatchObject([{ id: '3', reason: { kind: 'invalid' } }]);
  });

  it('treats a change of merge strategy as a breaking change', async () => {
    for (const merge of ['latest', 'keep-both'] as const) {
      const { a, b } = await pair();
      await a.records(APP).put('fields', '1', data('x'));
      await send(a, b);
      await a.register(APP, version2(merge));
      await b.register(APP, version2(merge));
      expect(await get(a, 'fields')).toEqual({ name: 'x' });
      // Both converted the same write, so it stays one version.
      await send(b, a);
      expect(await a.records(APP).get('fields', '1')).toMatchObject({ conflict: false });
    }
  });

  it('rewrites indexes when only the manifest changes them', async () => {
    const store = await openStore();
    await store.records(APP).put('plain', '1', data('x', { body: 'b' }));
    const before = await store.records(APP).get('plain', '1');
    const changed = defaults();
    changed.plain = collection('latest', { indexes: ['body'] });
    await store.register(APP, { name: 'Sample', collections: changed });
    const found = await store.records(APP).list('plain', { index: 'body', equals: 'b' });
    // The data did not change, so what an app has read is not stale.
    expect(found.items).toEqual([before]);
  });
});

describe('States of different versions', () => {
  const clockAhead = () => openStore({ time: { now: NOW + 3 * MAX_AHEAD_MS } });
  const versions = async (store: RecordStore) =>
    (await store.exportStates()).map(({ state }) => `${state.schema} ${state.merge}`).sort();

  /** An old and a new device edit one record. */
  async function diverged() {
    const { a: old, b: updated, tick } = await pair();
    await old.records(APP).put('fields', '1', data('x', { body: 'b' }));
    await send(old, updated);
    await updated.register(APP, version2());
    tick();
    await updated.records(APP).update('fields', '1', { body: 'from the new one' });
    tick();
    await old.records(APP).update('fields', '1', { rank: 1 });
    return { old, updated };
  }

  it('are kept apart without the app, and passed on in any order', async () => {
    const { old, updated } = await diverged();
    const relay = await openStore({ register: false });
    const other = await openStore({ register: false });
    for (const source of [old, updated]) await send(source, relay);
    for (const source of [updated, old]) await send(source, other);
    expect(await versions(relay)).toEqual(['1 latest-per-field', '2 latest-per-field']);
    expect(await other.exportStates()).toEqual(await relay.exportStates());

    // Installing folds them: the old state is migrated first, so both edits survive.
    await relay.register(APP, version2());
    expect(await versions(relay)).toEqual(['2 latest-per-field']);
    expect(await get(relay, 'fields')).toEqual({ name: 'x', body: 'from the new one', rank: 1 });
    expect(await relay.held()).toEqual([]);
  });

  it('newer than the installed app are held on install, and apply after an update', async () => {
    const { old, updated } = await diverged();
    const relay = await openStore({ register: false });
    for (const source of [old, updated]) await send(source, relay);
    await relay.register(APP, registration());
    expect(await get(relay, 'fields')).toEqual(data('x', { body: 'b', rank: 1 }));
    expect(await relay.held()).toMatchObject([{ reason: { kind: 'newer-version', version: 2 } }]);
    await relay.register(APP, version2());
    expect(await get(relay, 'fields')).toEqual({ name: 'x', body: 'from the new one', rank: 1 });
  });

  it('lose nothing when the app is removed and installed again', async () => {
    const { old, updated } = await diverged();
    old.unregister(APP);
    await send(updated, old);
    expect(await versions(old)).toEqual(['1 latest-per-field', '2 latest-per-field']);
    await old.register(APP, version2());
    expect(await get(old, 'fields')).toEqual({ name: 'x', body: 'from the new one', rank: 1 });

    // Installing an older version again holds the record rather than dropping it.
    old.unregister(APP);
    await old.register(APP, registration());
    expect(await get(old, 'fields')).toBeUndefined();
    expect(await versions(old)).toEqual(['2 latest-per-field']);
    await old.register(APP, version2());
    expect(await get(old, 'fields')).toEqual({ name: 'x', body: 'from the new one', rank: 1 });
  });

  it('of two strategies at one version are never mixed', async () => {
    const source = async (merge: 'latest' | 'latest-per-field', title: string) => {
      const store = await openStore({ register: false });
      await store.register(APP, { name: 'Sample', collections: { plain: collection(merge) } });
      await store.records(APP).put('plain', '1', data(title));
      return store;
    };
    const right = await source('latest', 'right');
    const wrong = await source('latest-per-field', 'wrong');
    for (const order of [
      [right, wrong],
      [wrong, right],
    ]) {
      const relay = await openStore({ register: false });
      for (const from of order) await send(from, relay);
      expect(await versions(relay)).toEqual(['1 latest', '1 latest-per-field']);
      await relay.register(APP, registration());
      expect(await get(relay, 'plain')).toEqual(data('right'));
      expect(await relay.held()).toMatchObject([{ reason: { kind: 'invalid' } }]);
      expect(await versions(relay)).toEqual(['1 latest', '1 latest-per-field']);
    }
  });

  it('that are held are exported and passed on', async () => {
    const ahead = await clockAhead();
    await ahead.records(APP).put('plain', 'ahead', data('future'));
    const newer = await openStore();
    await newer.register(APP, version2());
    await newer.records(APP).put('fields', 'newer', { name: 'newer' });
    const loose = await openStore({ register: false });
    await loose.register(APP, {
      name: 'Loose',
      collections: { plain: collection('latest', { schema: { type: 'object' } }) },
    });
    await loose.records(APP).put('plain', 'invalid', { title: 7 });

    const middle = await openStore();
    for (const source of [ahead, newer, loose]) await send(source, middle);
    expect(await middle.held()).toHaveLength(3);
    const last = await openStore();
    await send(middle, last);
    expect((await last.held()).map((held) => held.reason.kind).sort()).toEqual([
      'clock-ahead',
      'invalid',
      'newer-version',
    ]);
  });

  it('left by a tab without the app are folded by a tab that has it', async () => {
    const name = crypto.randomUUID();
    const installed = await openStore({ name, register: false });
    await installed.register(APP, version2());
    await installed.records(APP).put('fields', '1', { name: 'here', body: 'b' });
    const without = await openStore({ name, register: false });
    const older = await openStore({ time: { now: NOW + 1000 } });
    await older.records(APP).put('fields', '2', data('arrived'));
    await older.records(APP).put('fields', '1', data('later life'));

    await send(older, without);
    await vi.waitFor(async () => {
      expect(await get(installed, 'fields', '2')).toEqual({ name: 'arrived' });
      expect(await get(installed, 'fields', '1')).toEqual({ name: 'later life' });
      expect(await versions(installed)).toEqual(['2 latest-per-field', '2 latest-per-field']);
    });
  });
});
