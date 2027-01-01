// "Sync file" in docs/contracts.md.
import { openTab, text } from './files-helpers.js';
import type { Collection } from '@sandook/sdk';
import { describe, expect, it } from 'vitest';
import { durablePluginStore } from '../src/plugin-store.js';
import { createWebsites } from '../src/websites.js';
import { MOVED, PLUGIN } from './core-helpers.js';
import { APP, collection, data, defaults, registration } from './helpers.js';

type Tab = Awaited<ReturnType<typeof openTab>>;

async function carry(from: Tab, to: Tab, content = true) {
  const file = await from.backup.exportFile('pass', { content });
  const preview = await to.backup.preview(file, 'pass', 'merge');
  await to.backup.restore(preview.id);
  return preview;
}
const titles = async ({ store }: Tab, name = 'plain') =>
  (await store.records(APP).list<{ title: string }>(name)).items
    .map(({ data: d }) => d.title)
    .sort();

describe('a sync file', () => {
  it('carried each way makes two devices identical', async () => {
    const a = await openTab();
    const b = await openTab();
    await a.store.records(APP).put('plain', '1', data('a'));
    await b.store.records(APP).put('plain', '2', data('b'));
    await b.store.records(APP).put('both', '1', data('note'));
    await a.files.bound(APP).create(text('hello'), { name: 'a.txt' });
    expect(await carry(a, b)).toMatchObject({ kind: 'sync', files: { added: 1, bytes: 5 } });
    await carry(b, a);
    expect(await a.store.sync.collections()).toEqual(await b.store.sync.collections());
    for (const tab of [a, b]) {
      expect(await titles(tab)).toEqual(['a', 'b']);
      const [file] = await tab.files.bound(APP).list();
      expect(await (await tab.files.bound(APP).read(file?.id ?? '')).text()).toBe('hello');
    }
  });

  it('leaves out local collections, plugins and files no app can reach', async () => {
    const a = await openTab();
    const b = await openTab();
    const local: Record<string, Collection> = {
      ...defaults(),
      view: collection('latest', { sync: false }),
    };
    await a.store.register(APP, registration(local));
    await a.store.records(APP).put('view', '1', data('mine'));
    await a.store.records(APP).put('plain', '1', data('shared'));
    await a.files.core.add(text('unused'));
    const preview = await carry(a, b);
    expect(preview.files.bytes).toBe(0);
    expect((await b.store.exportStates(APP)).map((each) => each.collection)).toEqual(['plain']);
  });

  it('brings websites, and leaves out a bad address', async () => {
    const a = await openTab();
    const b = await openTab();
    const websites = ({ store }: Tab) =>
      createWebsites(store.coreRecords, () => crypto.randomUUID());
    await websites(a).save({ name: 'Atlas', url: 'https://atlas.example.com' });
    await a.store.coreRecords.put('websites', 'bad', { name: 'Bad', url: 'javascript:alert(1)' });
    await carry(a, b);
    expect(await websites(b).list()).toEqual(await websites(a).list());
    expect(await websites(b).list()).toMatchObject([{ name: 'Atlas' }]);
  });

  it('without content lists files that are not here yet', async () => {
    const a = await openTab();
    const b = await openTab();
    await a.files.bound(APP).create(text('hello'), { name: 'a.txt' });
    await carry(a, b, false);
    expect(await b.files.bound(APP).list()).toMatchObject([{ name: 'a.txt', here: false }]);
    await carry(a, b);
    expect(await b.files.bound(APP).list()).toMatchObject([{ name: 'a.txt', here: true }]);
  });

  it('cannot replace, and a backup still says it is one', async () => {
    const a = await openTab();
    const file = await a.backup.exportFile('pass', { content: true });
    await expect(a.backup.preview(file, 'pass', 'replace')).rejects.toMatchObject({
      code: 'unsupported',
    });
    const backup = await a.backup.export('pass');
    expect((await a.backup.preview(backup, 'pass', 'replace')).kind).toBe('backup');
  });

  it('brings a paused app, and files a moved plugin under its new key', async () => {
    const a = await openTab();
    const b = await openTab();
    await a.store.records(APP).put('plain', '1', data('a'));
    await a.store.register(PLUGIN, registration());
    await a.store.records(PLUGIN).put('plain', '1', data('moved'));
    await b.store.sync.setPaused(APP, true);
    await durablePluginStore(b.store.db).rememberMove({ from: PLUGIN, to: MOVED });
    const preview = await carry(a, b);
    expect(preview.apps.map(({ app }) => app).sort()).toEqual([MOVED, APP].sort());
    expect(await titles(b)).toEqual(['a']);
    expect(await b.store.exportStates(MOVED)).toHaveLength(1);
  });
});
