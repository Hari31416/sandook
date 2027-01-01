/** What `Core` promises, asked of the real core and of the fake the UI is tested with. */
import { SdkError, type Sdk } from '@sandook/sdk';
import { describe, expect, it, vi } from 'vitest';
import type { Core, CoreTopic, ShellHooks } from '../src/core.js';
import { createFakeCore, fakeShellHooks, FAKE_PASSPHRASE } from '../src/testing/index.js';
import { PLUGIN, start } from './core-helpers.js';

const cores: [string, (shell: ShellHooks) => Promise<Core>][] = [
  ['the real core', async (shell) => (await start(undefined, { shell })).core],
  ['the fake core', async (shell) => createFakeCore({ installAllowed: false }, shell)],
];

const textFile = (name = 'note.txt') => new File(['hello'], name, { type: 'text/plain' });
const code = (value: SdkError['code']) => ({ code: value });

describe.each(cores)('%s', (_name, make) => {
  const open = async (overrides: Partial<ShellHooks> = {}) => {
    const shell = fakeShellHooks(overrides);
    return { core: await make(shell), shell };
  };
  const create = async (core: Core) => {
    const [choice] = (await core.actions.matching(['text/plain'])).filter(
      ({ app }) => app === 'journal',
    );
    if (!choice) throw new Error('no action');
    return choice;
  };

  it('lists the apps, ready', async () => {
    const { core } = await open();
    const apps = await core.apps.list();
    expect(apps).toContainEqual(
      expect.objectContaining({ key: 'journal', source: 'internal', state: { status: 'ready' } }),
    );
  });

  it('refuses an app that is not installed', async () => {
    const { core } = await open();
    await expect(core.apps.sdk('nothing')).rejects.toMatchObject(code('not-found'));
  });

  it('stores records, tells watchers and finds them', async () => {
    const { core } = await open();
    const sdk = await core.apps.sdk('journal');
    const changed: string[][] = [];
    const topics = new Set<CoreTopic>();
    core.watch((topic) => topics.add(topic));
    sdk.records.watch('entries', (ids) => changed.push(ids));
    await sdk.records.put('entries', 'new', { title: 'Zebra crossing' });
    expect((await sdk.records.get('entries', 'new'))?.data).toEqual({ title: 'Zebra crossing' });
    expect(changed).toEqual([['new']]);
    expect(topics).toContain('records');
    expect(await core.search('zebra')).toMatchObject([{ app: 'journal', route: '/entry/new' }]);
  });

  it('keeps a batch all or nothing', async () => {
    const { core } = await open();
    const sdk = await core.apps.sdk('tally');
    await expect(
      sdk.records.batch([
        { op: 'put', collection: 'counters', id: 'x', data: { title: 'x' } },
        { op: 'update', collection: 'counters', id: 'missing', fields: {} },
      ]),
    ).rejects.toMatchObject(code('not-found'));
    expect(await sdk.records.get('counters', 'x')).toBeUndefined();
  });

  it('will not replace a keep-both record unseen', async () => {
    const { core } = await open();
    const sdk = await core.apps.sdk('journal');
    const first = await sdk.records.put('drafts', 'a', { title: 'one' });
    await expect(sdk.records.put('drafts', 'a', { title: 'two' })).rejects.toMatchObject(
      code('stale'),
    );
    await expect(sdk.records.update('drafts', 'a', { title: 'two' })).rejects.toMatchObject(
      code('invalid'),
    );
    await sdk.records.put('drafts', 'a', { title: 'two' }, { base: first.base });
    expect((await sdk.records.get('drafts', 'a'))?.data).toEqual({ title: 'two' });
  });

  describe('a stale put kept beside the others', () => {
    const texts = async (sdk: Sdk) =>
      (await sdk.records.versions<{ title: string }>('drafts', 'a')).items
        .map((item) => item.data.title)
        .sort();
    /** Two tabs that both read the first text. */
    const tabs = async () => {
      const { core } = await open();
      const sdk = await core.apps.sdk('journal');
      const read = await sdk.records.put('drafts', 'a', { title: 'start' });
      const save = (title: string, base: string) =>
        sdk.records.put('drafts', 'a', { title }, { base, stale: 'keep-both' });
      return { sdk, read, save };
    };

    it('keeps both, and two tabs that keep saving stay at two', async () => {
      const { sdk, read, save } = await tabs();
      let one = await save('one 0', read.base);
      expect(one.conflict).toBe(false);
      await expect(
        sdk.records.put('drafts', 'a', { title: 'x' }, { base: read.base }),
      ).rejects.toMatchObject(code('stale'));
      let two = await save('two 0', read.base);
      expect(two).toMatchObject({ data: { title: 'two 0' }, conflict: true });
      for (let round = 1; round <= 3; round++) {
        one = await save(`one ${round}`, one.base);
        expect(one.data).toEqual({ title: `one ${round}` });
        two = await save(`two ${round}`, two.base);
        expect(await texts(sdk)).toEqual([`one ${round}`, `two ${round}`]);
      }
    });

    it('adds the edit when what it covered was settled or deleted', async () => {
      const { sdk, read, save } = await tabs();
      const all = await sdk.records.versions('drafts', 'a');
      await sdk.records.put('drafts', 'a', { title: 'settled' }, { base: all.base });
      await save('late', read.base);
      expect(await texts(sdk)).toEqual(['late', 'settled']);

      const both = await sdk.records.versions('drafts', 'a');
      await sdk.records.delete('drafts', 'a', { base: both.base });
      expect(await sdk.records.get('drafts', 'a')).toBeUndefined();
      const after = await save('after the delete', read.base);
      expect(after).toMatchObject({ data: { title: 'after the delete' }, conflict: true });
      expect(await texts(sdk)).toEqual(['after the delete']);
    });

    it('settles with the base from versions, and works in a batch', async () => {
      const { sdk, read, save } = await tabs();
      await save('one', read.base);
      await sdk.records.batch([
        {
          op: 'put',
          collection: 'drafts',
          id: 'a',
          data: { title: 'two' },
          base: read.base,
          stale: 'keep-both',
        },
      ]);
      const all = await sdk.records.versions('drafts', 'a');
      const settled = await sdk.records.put('drafts', 'a', { title: 'done' }, { base: all.base });
      expect(settled.conflict).toBe(false);
      expect(await texts(sdk)).toEqual(['done']);
    });

    it('is refused on other collections', async () => {
      const { core } = await open();
      const sdk = await core.apps.sdk('journal');
      await expect(
        sdk.records.put('entries', 'a', { title: 'a' }, { stale: 'keep-both' }),
      ).rejects.toMatchObject(code('invalid'));
      await sdk.records.put('entries', 'a', { title: 'a' }, { stale: 'fail' });
    });
  });

  it('keeps search to the app unless it has the permission', async () => {
    const { core } = await open();
    const journal = await core.apps.sdk('journal');
    const tally = await core.apps.sdk('tally');
    await journal.records.put('entries', 'a', { title: 'Zebra' });
    await tally.records.put('counters', 'b', { title: 'Zebra' });
    expect((await journal.search.query('zebra')).map((hit) => hit.app)).toEqual(['journal']);
    expect(await journal.search.query('zebra', { all: true })).toHaveLength(2);
    expect((await tally.search.query('zebra')).map((hit) => hit.app)).toEqual(['tally']);
    await expect(tally.search.query('zebra', { all: true })).rejects.toMatchObject(code('denied'));
  });

  it('shows an app only the files it was given', async () => {
    const stored: string[] = [];
    const { core } = await open({
      pickFiles: async () => stored.map((fileId) => ({ kind: 'stored', fileId })),
    });
    const journal = await core.apps.sdk('journal');
    const tally = await core.apps.sdk('tally');
    const made = await journal.files.create(textFile(), { name: 'note.txt' });
    expect(await tally.files.info(made.id)).toBeUndefined();
    await expect(tally.files.read(made.id)).rejects.toMatchObject(code('not-found'));
    await expect(core.files.deleteUnused([made.id])).rejects.toMatchObject(code('denied'));

    stored.push(made.id);
    await tally.files.pick();
    expect(await (await tally.files.read(made.id)).text()).toBe('hello');

    await tally.files.remove(made.id);
    await journal.files.remove(made.id);
    expect((await core.files.unused()).map((file) => file.id)).toContain(made.id);
    await core.files.deleteUnused([made.id]);
    expect((await core.files.list()).map((file) => file.id)).not.toContain(made.id);
    await expect(core.files.deleteUnused([made.id])).rejects.toMatchObject(code('not-found'));
  });

  it('runs an action, delivering its files and following its route', async () => {
    const { core, shell } = await open();
    const go = vi.spyOn(shell.route, 'go');
    const file = await core.files.add(textFile());
    const onProgress = vi.fn();
    const onSettled = vi.fn();
    const result = await core.actions.run(
      await create(core),
      [{ kind: 'file', mime: 'text/plain', fileId: file.id }],
      { onProgress, onSettled },
    );
    expect(result.open).toBe('/');
    expect(go).toHaveBeenCalledWith('journal', '/');
    expect(onProgress).toHaveBeenCalledWith(1, 1);
    expect(onSettled.mock.calls).toEqual([[]]);
    const journal = await core.apps.sdk('journal');
    expect(await journal.files.info(file.id)).toMatchObject({ name: 'note.txt' });
  });

  it('settles an aborted or unknown action with its error', async () => {
    const { core } = await open();
    const choice = await create(core);
    const onSettled = vi.fn();
    await expect(
      core.actions.run(choice, [], { signal: AbortSignal.abort(), onSettled }),
    ).rejects.toMatchObject(code('cancelled'));
    expect(onSettled.mock.calls).toMatchObject([[code('cancelled')]]);
    const unknown = { ...choice, action: { ...choice.action, id: 'no-such' } };
    await expect(core.actions.run(unknown, [])).rejects.toMatchObject(code('not-found'));
  });

  it('sends only files the sender can reach', async () => {
    let asked = 0;
    const { core } = await open({
      chooseAction: async ({ choices }) => {
        asked++;
        const choice = choices.find(({ app }) => app === 'journal');
        return choice && { choice };
      },
    });
    const tally = await core.apps.sdk('tally');
    const secret = await core.files.add(textFile('secret.txt'));
    await expect(
      tally.actions.send([{ kind: 'file', mime: 'text/plain', fileId: secret.id }]),
    ).rejects.toMatchObject(code('not-found'));
    expect(asked).toBe(0);
    await tally.actions.send([{ kind: 'text', mime: 'text/plain', text: 'hi' }]);
    expect(asked).toBe(1);
  });

  it('clears an app’s records and file access, and keeps the app', async () => {
    const { core } = await open();
    const journal = await core.apps.sdk('journal');
    await journal.records.put('entries', 'a', { title: 'a' });
    const file = await journal.files.create(textFile(), { name: 'a.txt' });
    await core.apps.clearData('journal');
    expect(await journal.records.get('entries', 'a')).toBeUndefined();
    expect(await journal.files.info(file.id)).toBeUndefined();
    expect((await core.apps.list()).map((app) => app.key)).toContain('journal');
    // Data can outlast its app, so clearing does not need it installed.
    await core.apps.clearData('gone');
  });

  it('installs a plugin only after the offer is accepted, and only while allowed', async () => {
    const { core } = await open();
    const keys = async () => (await core.apps.list()).map((app) => app.key);
    await expect(core.plugins.offerInstall(PLUGIN)).rejects.toMatchObject(code('denied'));
    await core.plugins.setInstallAllowed(true);
    expect(await core.plugins.installAllowed()).toBe(true);
    await expect(core.plugins.offerInstall('http://example.com/m.json')).rejects.toMatchObject(
      code('invalid'),
    );

    const declined = await core.plugins.offerInstall(PLUGIN);
    expect(declined.addedPermissions).toEqual(['search.all']);
    await core.plugins.decline(declined.id);
    await expect(core.plugins.accept(declined.id)).rejects.toMatchObject(code('not-found'));
    expect(await keys()).not.toContain(PLUGIN);

    const offer = await core.plugins.offerInstall(PLUGIN);
    expect(await core.plugins.accept(offer.id)).toBe(PLUGIN);
    expect(await keys()).toContain(PLUGIN);
    await expect(core.apps.loadUi(PLUGIN)).rejects.toMatchObject(code('not-found'));
    await core.plugins.remove(PLUGIN, { deleteData: true });
    expect(await keys()).not.toContain(PLUGIN);
  });

  it('keeps websites by name, and refuses what is not one', async () => {
    const { core } = await open();
    const topics = new Set<CoreTopic>();
    core.watch((topic) => topics.add(topic));
    const icon = 'data:image/png;base64,AA==';
    const id = await core.websites.save({ name: ' Zoo ', url: 'https://zoo.example.com', icon });
    await core.websites.save({ name: 'Atlas', url: 'http://localhost:8080/a', category: 'media' });
    expect(topics).toEqual(new Set(['websites']));
    expect(await core.websites.list()).toMatchObject([
      { name: 'Atlas', url: 'http://localhost:8080/a', category: 'media' },
      { id, name: 'Zoo', url: 'https://zoo.example.com/', icon },
    ]);

    await core.websites.save({ id, name: 'Aquarium', url: 'https://zoo.example.com' });
    expect((await core.websites.list())[0]).toEqual({
      id,
      name: 'Aquarium',
      url: 'https://zoo.example.com/',
    });
    await core.websites.remove(id);
    expect(await core.websites.list()).toHaveLength(1);

    const good = { name: 'Site', url: 'https://example.com' };
    for (const bad of [
      { name: ' ' },
      { url: 'javascript:alert(1)' },
      { url: 'example.com' },
      { icon: 'https://example.com/icon.png' },
      { icon: `data:image/png;base64,${'A'.repeat(70_000)}` },
    ]) {
      await expect(core.websites.save({ ...good, ...bad })).rejects.toMatchObject(code('invalid'));
    }
  });

  it('does not restore with the wrong passphrase', async () => {
    const { core } = await open();
    const file = await core.backup.export(FAKE_PASSPHRASE);
    await expect(core.backup.preview(file, 'wrong', 'merge')).rejects.toMatchObject(code('denied'));
    const preview = await core.backup.preview(file, FAKE_PASSPHRASE, 'merge');
    await core.backup.restore(preview.id);
    await expect(core.backup.restore(preview.id)).rejects.toMatchObject(code('not-found'));
  });
});
