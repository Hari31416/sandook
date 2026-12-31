// The "Files" section of docs/contracts.md and `Core['files']`.
import { describe, expect, it, vi } from 'vitest';
import { enforceQuota, PLUGIN_LIMIT } from '../src/quota.js';
import { createStorage } from '../src/storage.js';
import { cleanMime, cleanName } from '../src/files/names.js';
import type { RecordStore } from '../src/store.js';
import { APP, data, random, registration, send } from './helpers.js';
import { device, openTab, text, type Tab } from './files-helpers.js';

const OTHER = 'other';
const PLUGIN = 'https://plugins.example.com/x/manifest.json';
const code = (value: string) => ({ name: 'SdkError', code: value });
const blobs = (tab: Tab) => tab.content.list();
const accessOf = async (tab: Tab, id: string) =>
  (await tab.files.core.list()).find((file) => file.id === id)?.apps.sort();

describe('Files', () => {
  it('creates, reads, lists and exports a file without revealing its hash', async () => {
    const tab = await openTab();
    const files = tab.files.bound(APP);
    const info = await files.create(text('hello'), { name: 'a.txt' });
    expect(info).toEqual({
      id: info.id,
      name: 'a.txt',
      mime: 'text/plain',
      size: 5,
      createdAt: tab.on.time.now,
      here: true,
    });
    expect(await files.info(info.id)).toEqual(info);
    expect(await files.list()).toEqual([info]);
    const read = await files.read(info.id);
    expect(await read.text()).toBe('hello');
    expect(read).not.toBeInstanceOf(File);
    await files.export(info.id);
    expect(tab.on.saved).toMatchObject([{ name: 'a.txt' }]);
    expect(JSON.stringify([info, tab.on.saved[0]?.name])).not.toMatch(/[0-9a-f]{64}/);
  });

  it('stores content once and never reports a duplicate', async () => {
    const tab = await openTab();
    const first = await tab.files.bound(APP).create(text('same'), { name: 'a' });
    const second = await tab.files.bound(OTHER).create(text('same'), { name: 'a' });
    expect(Object.keys(second).sort()).toEqual(Object.keys(first).sort());
    expect(second.id).not.toBe(first.id);
    expect(await blobs(tab)).toHaveLength(1);
    expect(tab.on.disk.directories.get('tmp')?.files.size).toBe(0);
  });

  it('shows a file only to apps with access', async () => {
    const tab = await openTab();
    const { id } = await tab.files.bound(APP).create(text('x'), { name: 'a' });
    const other = tab.files.bound(OTHER);
    expect(await other.info(id)).toBeUndefined();
    expect(await other.list()).toEqual([]);
    for (const call of [other.read(id), other.remove(id), other.export(id)]) {
      await expect(call).rejects.toMatchObject(code('not-found'));
    }
  });

  it('gives access to what the user picks and what an action delivers', async () => {
    const tab = await openTab();
    const dropped = await tab.files.core.add(text('dropped', 'd.txt'));
    expect(await accessOf(tab, dropped.id)).toEqual([]);
    tab.on.picks = [
      { kind: 'stored', fileId: dropped.id },
      { kind: 'upload', file: text('new', 'n.txt') },
    ];
    const picked = await tab.files.bound(APP).pick({ multiple: true });
    expect(picked.map((file) => file.name)).toEqual(['d.txt', 'n.txt']);
    expect(await tab.files.bound(OTHER).pick()).toHaveLength(1);
    expect(await accessOf(tab, dropped.id)).toEqual([OTHER, APP]);

    await tab.files.grant(PLUGIN, [dropped.id]);
    expect(await accessOf(tab, dropped.id)).toContain(PLUGIN);
    await expect(tab.files.grant(APP, ['none'])).rejects.toMatchObject(code('not-found'));
  });

  it('keeps a removed file, and deletes only unused ones', async () => {
    const tab = await openTab();
    const shared = await tab.files.bound(APP).create(text('shared'), { name: 's' });
    await tab.files.grant(OTHER, [shared.id]);
    const lonely = await tab.files.bound(APP).create(text('lonely'), { name: 'l' });
    await tab.files.bound(APP).remove(shared.id);
    await tab.files.bound(APP).remove(lonely.id);
    expect((await tab.files.core.unused()).map((file) => file.id)).toEqual([lonely.id]);
    expect(await (await tab.files.core.read(lonely.id)).text()).toBe('lonely');

    await expect(tab.files.core.deleteUnused([lonely.id, shared.id])).rejects.toMatchObject(
      code('denied'),
    );
    expect(await blobs(tab)).toHaveLength(2);
    await tab.files.core.deleteUnused([lonely.id]);
    expect(await tab.files.core.unused()).toEqual([]);
    expect(await blobs(tab)).toHaveLength(1);
    await expect(tab.files.core.read(lonely.id)).rejects.toMatchObject(code('not-found'));
  });

  it('keeps content another file still refers to', async () => {
    const tab = await openTab();
    const one = await tab.files.core.add(text('same'));
    const two = await tab.files.bound(APP).create(text('same'), { name: 'b' });
    await tab.files.core.deleteUnused([one.id]);
    expect(await (await tab.files.bound(APP).read(two.id)).text()).toBe('same');
  });

  it('says a file is not here when only its record is', async () => {
    const a = await openTab();
    const b = await openTab();
    const { id } = await a.files.bound(APP).create(text('far'), { name: 'f' });
    await send(a.store, b.store);
    expect(await b.files.bound(APP).info(id)).toMatchObject({ here: false, size: 3 });
    await expect(b.files.bound(APP).read(id)).rejects.toMatchObject(code('not-here'));
  });

  it('forgets access on clear data, and carries it to a moved key', async () => {
    const tab = await openTab();
    const { id } = await tab.files.bound(APP).create(text('x'), { name: 'a' });
    const { id: removed } = await tab.files.bound(APP).create(text('y'), { name: 'b' });
    await tab.files.bound(APP).remove(removed);
    await tab.files.moveApp(APP, PLUGIN);
    expect(await accessOf(tab, id)).toEqual([PLUGIN]);
    await tab.files.clearApp(PLUGIN);
    expect(await accessOf(tab, id)).toEqual([]);
    expect((await tab.files.core.unused()).length).toBe(2);
  });

  it('bounds and cleans names and types from outside', () => {
    expect(cleanName('a\u0000b\nc\u202Egpj.exe')).toBe('abcgpj.exe');
    expect(cleanName('  ')).toBe('file');
    expect(cleanName(7)).toBe('file');
    expect(cleanName('<img src=x>')).toBe('<img src=x>');
    expect([...cleanName('😀'.repeat(999))]).toHaveLength(255);
    expect(cleanMime('Text/Plain; charset=utf-8')).toBe('text/plain');
    expect(cleanMime('text/html\r\nx: y')).toBe('application/octet-stream');
    expect(cleanMime('a'.repeat(500) + '/b')).toBe('application/octet-stream');
  });

  it('keeps file records out of app lists, search and usage', async () => {
    const tab = await openTab();
    await tab.files.bound(APP).create(text('x'), { name: 'searchable' });
    expect(() => tab.store.records('@core')).toThrow();
    await expect(tab.store.clearApp('@core')).rejects.toMatchObject(code('invalid'));
    await expect(tab.store.register('@core', registration())).rejects.toMatchObject(
      code('invalid'),
    );
    expect(tab.store.installed().map(({ app }) => app)).toEqual([APP]);
    expect(await tab.store.usage()).toEqual([]);
    expect(await tab.store.search('searchable')).toEqual([]);
  });
});

describe('access across devices', () => {
  const sync = async (a: RecordStore, b: RecordStore) => {
    await send(a, b);
    await send(b, a);
  };

  it('keeps both grants, and a removal does not cancel another app', async () => {
    const a = await openTab();
    const b = await openTab();
    const { id } = await a.files.bound(APP).create(text('x'), { name: 'a' });
    await sync(a.store, b.store);
    await a.files.grant('one', [id]);
    await b.files.grant('two', [id]);
    await sync(a.store, b.store);
    expect(await accessOf(b, id)).toEqual(['one', APP, 'two']);
    a.on.time.now += 10;
    await a.files.bound(APP).remove(id);
    await b.files.grant('three', [id]);
    await sync(a.store, b.store);
    for (const tab of [a, b]) expect(await accessOf(tab, id)).toEqual(['one', 'three', 'two']);
  });

  it('does not lose a file erased on one device while another granted it', async () => {
    const a = await openTab();
    const b = await openTab();
    const { id } = await a.files.core.add(text('x'));
    await sync(a.store, b.store);
    // The other device has the content too, as after restoring the same backup.
    await b.files.core.add(text('x'));
    await b.files.grant(APP, [id]);
    await a.files.core.deleteUnused([id]);
    await sync(a.store, b.store);
    expect(await accessOf(a, id)).toEqual([APP]);
    expect(await a.files.bound(APP).info(id)).toMatchObject({ here: false });
    await b.files.collectGarbage();
    expect(await (await b.files.bound(APP).read(id)).text()).toBe('x');
  });

  it('converges under random concurrent grants and removals', async () => {
    const apps = ['one', 'two', 'three'];
    for (let seed = 1; seed <= 15; seed++) {
      const r = random(seed);
      const tabs = [await openTab(), await openTab(), await openTab()];
      const [first] = tabs as [Tab, Tab, Tab];
      const { id } = await first.files.core.add(text('x'));
      for (const tab of tabs) await send(first.store, tab.store);
      let now = first.on.time.now;
      /** The last write per app wins, as each takes a later time. */
      const expected = new Map<string, boolean>();
      for (let step = 0; step < 20; step++) {
        const tab = r.pick(tabs);
        const app = r.pick(apps);
        tab.on.time.now = now += 1000;
        const has = (await accessOf(tab, id))?.includes(app);
        if (r.next() < 0.3) await send(tab.store, r.pick(tabs).store);
        else if (has && r.next() < 0.6) {
          await tab.files.bound(app).remove(id);
          expected.set(app, false);
        } else {
          await tab.files.grant(app, [id]);
          expected.set(app, true);
        }
      }
      for (let round = 0; round < 2; round++) {
        for (const to of tabs) for (const from of tabs) await send(from.store, to.store);
      }
      const want = [...expected].flatMap(([app, has]) => (has ? [app] : [])).sort();
      for (const tab of tabs) expect(await accessOf(tab, id), `seed ${seed}`).toEqual(want);
      tabs.forEach((tab) => tab.store.close());
    }
  });
});

describe('two tabs and leftovers', () => {
  it('never deletes content another tab is adding', async () => {
    const on = device();
    const one = await openTab(on);
    const two = await openTab(on);
    for (let i = 0; i < 10; i++) {
      const { id } = await one.files.core.add(text(`same ${i}`));
      const [, added] = await Promise.all([
        one.files.core.deleteUnused([id]),
        two.files.bound(APP).create(text(`same ${i}`), { name: 'again' }),
      ]);
      expect(await (await two.files.bound(APP).read(added.id)).text()).toBe(`same ${i}`);
    }
  });

  it('cleans up what a crashed tab left, but not a write in progress', async () => {
    const tab = await openTab();
    const tmp = await tab.on.disk.getDirectoryHandle('tmp');
    await tmp.getFileHandle('crashed', { create: true });
    const writing = await tab.content.temp();
    await tab.files.collectGarbage();
    expect(tmp.files.size).toBe(1);
    await writing.discard();
    expect(tmp.files.size).toBe(0);
  });

  it('removes content no record refers to', async () => {
    const tab = await openTab();
    const staged = await tab.content.stage(
      (async function* () {
        yield new Uint8Array([1]);
      })(),
    );
    await staged.commit();
    await tab.files.collectGarbage();
    expect(await blobs(tab)).toEqual([]);
  });

  it('leaves nothing behind when a write fails part way', async () => {
    const tab = await openTab();
    const failing = (async function* () {
      yield new Uint8Array([1]);
      throw new Error('read failed');
    })();
    await expect(tab.content.stage(failing)).rejects.toThrow('read failed');
    expect(tab.on.disk.directories.get('tmp')?.files.size).toBe(0);
    expect(await blobs(tab)).toEqual([]);
  });
});

describe('storage', () => {
  it('limits a plugin to 100 MB of records and files, then asks', async () => {
    const tab = await openTab();
    const allow = vi.fn(async () => false);
    enforceQuota(tab.store, tab.files, { allowMoreStorage: allow });
    await tab.store.register(PLUGIN, registration());
    const sized = (size: number) =>
      Object.defineProperty(text('x'), 'size', { value: size }) as File;
    const create = () => tab.files.bound(PLUGIN).create(sized(PLUGIN_LIMIT + 1), { name: 'a' });

    await expect(create()).rejects.toMatchObject(code('quota'));
    expect(allow).toHaveBeenCalledExactlyOnceWith({ app: PLUGIN, usedBytes: 0 });
    await tab.store.db.meta.put({ key: `limit:${PLUGIN}`, value: '10' });
    const records = tab.store.records(PLUGIN);
    await expect(records.put('plain', '1', data('a'))).rejects.toMatchObject(code('quota'));

    allow.mockImplementation(async () => true);
    await Promise.all([records.put('plain', '1', data('a')), records.put('plain', '2', data('b'))]);
    expect(allow).toHaveBeenCalledTimes(3);
    await records.delete('plain', '1');
    // Internal apps have no limit.
    await tab.files.bound(APP).create(sized(PLUGIN_LIMIT + 1), { name: 'a' });
    expect(allow).toHaveBeenCalledTimes(3);
  });

  it('refuses a plugin file over 200 MB', async () => {
    const tab = await openTab();
    const huge = Object.defineProperty(text('x'), 'size', { value: 200 * 1024 * 1024 + 1 });
    await expect(tab.files.bound(PLUGIN).create(huge, { name: 'a' })).rejects.toMatchObject(
      code('quota'),
    );
  });

  it('measures a plugin once for many small writes, and again later', async () => {
    const tab = await openTab();
    let now = 0;
    const measure = vi.spyOn(tab.store, 'appBytes');
    const allow = vi.fn(async () => false);
    enforceQuota(tab.store, tab.files, { allowMoreStorage: allow }, () => now);
    await tab.store.register(PLUGIN, registration());
    const records = tab.store.records(PLUGIN);
    for (let i = 0; i < 20; i++) await records.put('plain', `${i}`, data('a'));
    expect(measure).toHaveBeenCalledTimes(1);
    // What was added since the measurement counts, so a burst cannot pass the limit.
    await tab.store.checkGrowth(PLUGIN, PLUGIN_LIMIT / 2);
    await expect(tab.store.checkGrowth(PLUGIN, PLUGIN_LIMIT + 1)).rejects.toMatchObject(
      code('quota'),
    );
    expect(allow).toHaveBeenCalledOnce();
    now = 60_000;
    await records.put('plain', 'later', data('a'));
    expect(measure).toHaveBeenCalledTimes(3);
  });

  it('flushes the database before deleting content', async () => {
    const tab = await openTab();
    const { id } = await tab.files.core.add(text('gone'));
    const order: string[] = [];
    const { flush } = tab.store;
    vi.spyOn(tab.store, 'flush').mockImplementation(async () => {
      await flush();
      order.push(`flushed with ${(await blobs(tab)).length}`);
    });
    await tab.files.core.deleteUnused([id]);
    expect(order).toEqual(['flushed with 1']);
    expect(await blobs(tab)).toHaveLength(0);
    await tab.files.collectGarbage();
    expect(order).toHaveLength(1);
  });

  it('reports usage per app and what is unused', async () => {
    const tab = await openTab();
    await tab.store.records(APP).put('plain', '1', data('a'));
    await tab.files.bound(APP).create(text('12345'), { name: 'a' });
    await tab.files.bound(OTHER).create(text('12345'), { name: 'b' });
    await tab.files.core.add(text('12345'));
    await tab.files.core.add(text('123'));
    const storage = createStorage(tab.store, tab.files, {
      estimate: async () => ({ usage: 1000, quota: 5000 }),
    });
    const usage = await storage.usage();
    expect(usage).toMatchObject({ usedBytes: 1000, quotaBytes: 5000, unusedFileBytes: 3 });
    expect(usage.apps).toEqual([
      expect.objectContaining({ app: APP, installed: true, records: 1, fileBytes: 5 }),
      expect.objectContaining({ app: OTHER, installed: false, records: 0, fileBytes: 5 }),
    ]);
  });

  it('reports and requests persistence', async () => {
    const tab = await openTab();
    let persisted = false;
    const storage = createStorage(tab.store, tab.files, {
      persisted: async () => persisted,
      persist: async () => (persisted = true),
    });
    expect(await storage.persistence()).toBe('not-persisted');
    expect(await storage.requestPersistence()).toBe('persisted');
    expect(await storage.persistence()).toBe('persisted');
    const none = createStorage(tab.store, tab.files, {});
    expect(await none.persistence()).toBe('unsupported');
    expect(await none.requestPersistence()).toBe('unsupported');
  });
});
