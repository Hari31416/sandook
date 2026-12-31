// One test per rule in the "Records" section of docs/contracts.md.
import { describe, expect, it, vi } from 'vitest';
import type { RecordStore } from '../src/store.js';
import { APP, data, NOW, openStore, send } from './helpers.js';

const setup = async () => {
  const store = await openStore();
  return { store, records: store.records(APP) };
};
const code = (value: string) => ({ name: 'SdkError', code: value });

describe('Records', () => {
  it('writes, reads and deletes', async () => {
    const { records } = await setup();
    const written = await records.put('plain', '1', data('a'));
    expect(await records.get('plain', '1')).toEqual(written);
    expect(written).toMatchObject({ id: '1', data: { title: 'a' }, conflict: false });
    await records.delete('plain', '1');
    expect(await records.get('plain', '1')).toBeUndefined();
    await records.delete('plain', 'never-there');
  });

  it('fails with stale when the record changed since base was read', async () => {
    const { records } = await setup();
    const first = await records.put('plain', '1', data('a'));
    const second = await records.put('plain', '1', data('b'), { base: first.base });
    await expect(records.put('plain', '1', data('c'), { base: first.base })).rejects.toMatchObject(
      code('stale'),
    );
    await expect(records.delete('plain', '1', { base: first.base })).rejects.toMatchObject(
      code('stale'),
    );
    await records.delete('plain', '1', { base: second.base });
    await expect(records.put('plain', '1', data('d'), { base: second.base })).rejects.toMatchObject(
      code('stale'),
    );
  });

  it('requires base for an existing keep-both record', async () => {
    const { records } = await setup();
    const first = await records.put('both', '1', data('a'));
    await expect(records.put('both', '1', data('b'))).rejects.toMatchObject(code('stale'));
    await expect(records.delete('both', '1')).rejects.toMatchObject(code('stale'));
    const second = await records.put('both', '1', data('b'), { base: first.base });
    await records.delete('both', '1', { base: second.base });
    await records.put('both', '1', data('again'));
    expect(await records.get('both', '1')).toMatchObject({ conflict: false });
  });

  it('changes only the given top-level fields on update', async () => {
    const { records } = await setup();
    await records.put('fields', '1', data('a', { body: 'text' }));
    const updated = await records.update('fields', '1', { rank: 2 });
    expect(updated.data).toEqual({ title: 'a', body: 'text', rank: 2 });
    await expect(records.update('fields', 'none', {})).rejects.toMatchObject(code('not-found'));
    await records.delete('fields', '1');
    await expect(records.update('fields', '1', {})).rejects.toMatchObject(code('not-found'));
  });

  it('refuses update on keep-both', async () => {
    const { records } = await setup();
    await records.put('both', '1', data('a'));
    await expect(records.update('both', '1', { body: 'x' })).rejects.toMatchObject(code('invalid'));
  });

  it('keeps fields an old app does not know', async () => {
    const { records } = await setup();
    for (const collection of ['plain', 'fields', 'both']) {
      const newer = await records.put(collection, '1', data('a', { added: { by: 'newer' } }));
      // An old app reads the record, keeps what it knows and writes it back.
      const written = await records.put(collection, '1', data('b'), { base: newer.base });
      expect(written.data).toEqual({ title: 'b', added: { by: 'newer' } });
    }
    const patched = await records.update('fields', '1', { body: 'more' });
    expect(patched.data).toHaveProperty('added');
  });

  it('removes a known field that put leaves out', async () => {
    const { records } = await setup();
    for (const collection of ['plain', 'fields']) {
      await records.put(collection, '1', data('a', { body: 'x' }));
      expect((await records.put(collection, '1', data('a'))).data).toEqual({ title: 'a' });
      expect((await records.get(collection, '1'))?.data).toEqual({ title: 'a' });
    }
  });

  it('keeps a batch all or nothing', async () => {
    const { records } = await setup();
    const seen = vi.fn();
    records.watch('plain', seen);
    await expect(
      records.batch([
        { op: 'put', collection: 'plain', id: '1', data: data('a') },
        { op: 'put', collection: 'fields', id: '2', data: data('b') },
        { op: 'put', collection: 'plain', id: '3', data: {} },
      ]),
    ).rejects.toMatchObject(code('invalid'));
    expect(await records.list('plain')).toEqual({ items: [] });
    expect(await records.get('fields', '2')).toBeUndefined();
    expect(seen).not.toHaveBeenCalled();

    await records.batch([
      { op: 'put', collection: 'plain', id: '1', data: data('a') },
      { op: 'update', collection: 'plain', id: '1', fields: { body: 'x' } },
      { op: 'delete', collection: 'fields', id: 'none' },
    ]);
    expect((await records.get('plain', '1'))?.data).toEqual({ title: 'a', body: 'x' });
    expect(seen).toHaveBeenCalledExactlyOnceWith(['1']);
  });

  it('enforces the limits on batch size, record size and page size', async () => {
    const { records } = await setup();
    const writes = Array.from({ length: 1001 }, (_, i) => ({
      op: 'put' as const,
      collection: 'plain',
      id: String(i).padStart(4, '0'),
      data: data('x'),
    }));
    await expect(records.batch(writes)).rejects.toMatchObject(code('invalid'));
    await records.batch(writes.slice(0, 1000));
    await records.put('plain', 'last', data('x'));

    const page = await records.list('plain', { limit: 5000 });
    expect(page.items).toHaveLength(1000);
    const rest = await records.list('plain', { cursor: page.next as string });
    expect(rest.items.map((item) => item.id)).toEqual(['last']);
    expect(rest.next).toBeUndefined();

    const big = data('a', { body: 'é'.repeat(600_000) });
    await expect(records.put('plain', 'big', big)).rejects.toMatchObject(code('invalid'));
  });

  it('rejects data that does not fit the schema, and unknown collections', async () => {
    const { records } = await setup();
    await expect(records.put('plain', '1', { title: 5 })).rejects.toMatchObject(code('invalid'));
    await expect(records.put('plain', '1', ['a'])).rejects.toMatchObject(code('invalid'));
    await expect(records.put('plain', '', data('a'))).rejects.toMatchObject(code('invalid'));
    await expect(records.put('nothing', '1', data('a'))).rejects.toMatchObject(code('invalid'));
    await expect(records.get('constructor', '1')).rejects.toMatchObject(code('invalid'));
  });

  it('refuses an app that is not installed', async () => {
    const { store } = await setup();
    await expect(store.records('other').get('plain', '1')).rejects.toMatchObject(code('not-found'));
  });

  it('keeps apps apart', async () => {
    const { store, records } = await setup();
    await store.register('other', { name: 'Other', collections: { plain: collectionOf() } });
    await records.put('plain', '1', data('mine'));
    expect(await store.records('other').get('plain', '1')).toBeUndefined();
    expect(await store.records('other').list('plain')).toEqual({ items: [] });
  });

  it('lists by index with equals, from, to, order, limit and cursor', async () => {
    const { records } = await setup();
    const ranks = [3, 1, 2, 2, 'b', 'a', true, null];
    for (const [i, rank] of ranks.entries()) {
      await records.put('plain', `r${i}`, data(String(rank), { rank }));
    }
    await records.put('plain', 'unranked', data('none'));
    const titles = async (query: Parameters<typeof records.list>[1]) => {
      const found: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await records.list<{ title: string }>('plain', {
          ...query,
          ...(cursor && { cursor }),
        });
        found.push(...page.items.map((item) => item.data.title));
        cursor = page.next;
      } while (cursor);
      return found;
    };

    // A record without the field is not in the index. Types sort apart.
    const all = ['null', 'true', '1', '2', '2', '3', 'a', 'b'];
    expect(await titles({ index: 'rank' })).toEqual(all);
    expect(await titles({ index: 'rank', limit: 3 })).toEqual(all);
    expect(await titles({ index: 'rank', order: 'desc', limit: 3 })).toEqual([...all].reverse());
    expect(await titles({ index: 'rank', equals: 2, limit: 1 })).toEqual(['2', '2']);
    expect(await titles({ index: 'rank', from: 2, to: 3 })).toEqual(['2', '2', '3']);
    expect(await titles({ index: 'rank', from: 2 })).toEqual(['2', '2', '3']);
    expect(await titles({ index: 'rank', to: 'a' })).toEqual(['a']);
    expect(await titles({ index: 'rank', from: 3, to: 1 })).toEqual([]);
    expect(await titles({ limit: 4 })).toHaveLength(9);
    expect((await titles({ order: 'desc', limit: 4 }))[0]).toBe('none');
  });

  it('refuses a query it cannot answer', async () => {
    const { records } = await setup();
    await records.put('plain', '1', data('a', { rank: 1 }));
    await records.put('plain', '2', data('a', { rank: 2 }));
    const { next } = await records.list('plain', { limit: 1 });
    for (const query of [
      { index: 'body' },
      { equals: 1 },
      { index: 'rank', equals: 1, from: 0 },
      { index: 'rank', equals: {} },
      { limit: 0 },
      { index: 'rank', cursor: next as string },
      { cursor: 'junk' },
    ]) {
      await expect(records.list('plain', query)).rejects.toMatchObject(code('invalid'));
    }
  });

  it('returns every version and settles the conflict with their base', async () => {
    const { store, records } = await setup();
    const other = await openStore();
    await records.put('both', '1', data('mine'));
    await other.records(APP).put('both', '1', data('theirs'));
    await store.apply(await other.exportStates());

    const shown = await records.get('both', '1');
    expect(shown).toMatchObject({ conflict: true });
    const { base, items } = await records.versions<{ title: string }>('both', '1');
    expect(items.map((item) => item.data.title).sort()).toEqual(['mine', 'theirs']);

    // The base from get() covers only the version it showed.
    await records.put('both', '1', data('edited'), { base: shown?.base as string });
    expect(await records.get('both', '1')).toMatchObject({ conflict: true });
    await expect(records.put('both', '1', data('x'), { base })).rejects.toMatchObject(
      code('stale'),
    );

    const latest = await records.versions('both', '1');
    await records.put('both', '1', data('settled'), { base: latest.base });
    expect(await records.get('both', '1')).toMatchObject({
      data: { title: 'settled' },
      conflict: false,
    });
    await expect(records.versions('both', 'none')).rejects.toMatchObject(code('not-found'));
  });

  it('watches its own collection until stopped', async () => {
    const { records } = await setup();
    const seen = vi.fn();
    const stop = records.watch('plain', seen);
    await records.put('fields', '1', data('a'));
    await records.put('plain', '2', data('a'));
    stop();
    await records.put('plain', '3', data('a'));
    expect(seen.mock.calls).toEqual([[['2']]]);
  });

  it('watches changes that arrive from outside', async () => {
    const { store, records } = await setup();
    const other = await openStore();
    await other.records(APP).put('plain', '1', data('a'));
    const seen = vi.fn();
    records.watch('plain', seen);
    await store.apply(await other.exportStates());
    expect(seen).toHaveBeenCalledExactlyOnceWith(['1']);
  });
});

describe('two tabs', () => {
  it('share a device, never share a clock, and see each other', async () => {
    const name = crypto.randomUUID();
    const one = await openStore({ name });
    const two = await openStore({ name });
    expect(await one.deviceId()).toBe(await two.deviceId());
    const seen = vi.fn();
    two.records(APP).watch('plain', seen);

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? one : two).records(APP).put('plain', `r${i}`, data('a')),
      ),
    );
    const clocks = (await one.exportStates()).map(
      ({ state }) => state.merge === 'latest' && state.clock,
    );
    expect(new Set(clocks).size).toBe(20);
    await vi.waitFor(() => expect(seen.mock.calls.flat(2)).toContain('r1'));
  });

  it('cannot silently replace each other', async () => {
    const name = crypto.randomUUID();
    const one = await openStore({ name });
    const two = await openStore({ name });
    const created = await Promise.allSettled(
      [one, two].map((tab) => tab.records(APP).put('both', '1', data('a'))),
    );
    expect(created.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const read = await two.records(APP).get('both', '1');
    await one.records(APP).put('both', '1', data('b'), { base: read?.base as string });
    await expect(
      two.records(APP).put('both', '1', data('c'), { base: read?.base as string }),
    ).rejects.toMatchObject(code('stale'));
  });
});

function collectionOf() {
  return { version: 1, merge: 'latest' as const, schema: { type: 'object' } };
}

describe('a stale put kept beside the others', () => {
  const save = (store: RecordStore, title: string, base?: string) =>
    store.records(APP).put('both', '1', data(title), { stale: 'keep-both', ...(base && { base }) });
  const titles = async (store: RecordStore) =>
    (await store.records(APP).versions<{ title: string }>('both', '1')).items
      .map((item) => item.data.title)
      .sort();

  it('travels to another device as two versions of one, and settles there', async () => {
    const name = crypto.randomUUID();
    const one = await openStore({ name });
    const two = await openStore({ name });
    const other = await openStore();
    const read = await save(one, 'start');
    await send(one, other);
    await save(one, 'tab one', read.base);
    await save(two, 'tab two', read.base);
    await send(two, other);
    expect(await titles(other)).toEqual(['tab one', 'tab two']);

    const all = await other.records(APP).versions('both', '1');
    await other.records(APP).put('both', '1', data('settled'), { base: all.base });
    await send(other, one);
    expect(await titles(one)).toEqual(['settled']);
  });

  it('stores a put without a base beside what is there', async () => {
    const store = await openStore();
    await save(store, 'first');
    await save(store, 'second');
    expect(await titles(store)).toEqual(['first', 'second']);
  });

  it('returns what it wrote, even when another version has a later clock', async () => {
    const time = { now: NOW };
    const ahead = await openStore({ time: { now: NOW + 60_000 } });
    const store = await openStore({ time });
    await save(ahead, 'from a fast clock');
    await send(ahead, store);
    const written = await save(store, 'mine');
    expect(written).toMatchObject({ data: { title: 'mine' }, conflict: true });
    const next = await save(store, 'mine again', written.base);
    expect(next.data).toEqual(data('mine again'));
    expect(await titles(store)).toEqual(['from a fast clock', 'mine again']);
  });

  it('takes unknown fields from the version it covered, not from the other one', async () => {
    const store = await openStore();
    const read = await save(store, 'start');
    const records = store.records(APP);
    const extra = (value: string) => ({ ...data(value), extra: value });
    const one = await records.put('both', '1', extra('one'), { base: read.base });
    await records.put('both', '1', extra('two'), { base: read.base, stale: 'keep-both' });
    const next = await records.put('both', '1', data('one again'), {
      base: one.base,
      stale: 'keep-both',
    });
    expect(next.data).toEqual({ ...data('one again'), extra: 'one' });
  });
});
