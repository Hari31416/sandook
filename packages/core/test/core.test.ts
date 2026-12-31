/** The real core as a whole: start-up, tabs, moves and restore. */
import './helpers.js';
import { SdkError, type Json } from '@sandook/sdk';
import { describe, expect, it, vi } from 'vitest';
import { createMoves } from '../src/app/moves.js';
import type { CoreTopic } from '../src/core.js';
import { contentStore } from '../src/files/content.js';
import { createFiles, fileLocks } from '../src/files/files.js';
import { durablePluginStore } from '../src/plugin-store.js';
import { createRecordStore } from '../src/store.js';
import { fakeShellHooks } from '../src/testing/fake-hooks.js';
import {
  device,
  diary,
  install,
  internalApps,
  MOVED,
  PLUGIN,
  pluginManifest,
  present,
  start,
  until,
  type Device,
} from './core-helpers.js';

const rename = (data: Json) => ({ name: (data as { title: string }).title });
const state = async ({ core }: Awaited<ReturnType<typeof start>>, key: string) =>
  (await core.apps.list()).find((app) => app.key === key)?.state.status;

describe('start-up', () => {
  it('opens every other app when one fails, and keeps the old records', async () => {
    const on = device();
    const first = await start(on, { apps: [diary(1), ...internalApps()] });
    await (await first.core.apps.sdk('diary')).records.put('pages', '1', { title: 'kept' });
    first.close();

    const broken = diary(2, () => {
      throw new Error('broken');
    });
    const second = await start(on, { apps: [broken, ...internalApps()] });
    const apps = await second.core.apps.list();
    expect(apps.find((app) => app.key === 'diary')?.state).toMatchObject({
      status: 'failed',
      reason: expect.stringContaining('broken'),
    });
    await expect(second.core.apps.sdk('diary')).rejects.toMatchObject({ code: 'invalid' });
    await (await second.core.apps.sdk('journal')).records.put('entries', 'a', { title: 'a' });
    // Still installed, as far as the storage screen goes.
    expect((await second.core.storage.usage()).apps).toContainEqual(
      expect.objectContaining({ app: 'diary', name: 'Diary', installed: true, records: 1 }),
    );
    second.close();

    const third = await start(on, { apps: [diary(2, rename)] });
    const sdk = await third.core.apps.sdk('diary');
    expect((await sdk.records.get('pages', '1'))?.data).toEqual({ name: 'kept' });
  });

  it('shows a migrating app as migrating, and hands it out once done', async () => {
    const on = device();
    const first = await start(on, { apps: [diary(1)] });
    await (await first.core.apps.sdk('diary')).records.put('pages', '1', { title: 'x' });
    first.close();

    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const app = diary(2, rename);
    const load = app.loadLogic;
    app.loadLogic = async () => {
      await held;
      return (load as NonNullable<typeof load>)();
    };
    const second = await start(on, { apps: [app] });
    expect(await state(second, 'diary')).toBe('migrating');
    const sdk = second.core.apps.sdk('diary');
    release();
    expect((await (await sdk).records.get('pages', '1'))?.data).toEqual({ name: 'x' });
    expect(await state(second, 'diary')).toBe('ready');
  });

  it('loads no logic unless a migration or an action needs it', async () => {
    const loadLogic = vi.fn(async () => ({}));
    const app = { ...diary(1), loadLogic };
    const { core } = await start(device(), { apps: [app] });
    await (await core.apps.sdk('diary')).records.put('pages', '1', { title: 'x' });
    expect(loadLogic).not.toHaveBeenCalled();
  });

  it('refuses to start with an invalid internal app', async () => {
    await expect(start(device(), { apps: [{ manifest: {} }] })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(start(device(), { apps: [diary(1), diary(1)] })).rejects.toMatchObject({
      code: 'invalid',
    });
  });

  it('collects content nothing refers to', async () => {
    const on = device();
    const content = contentStore(on.env.root, navigator.locks, on.env.name);
    const staged = await content.stage(
      (async function* () {
        yield new Uint8Array([1, 2, 3]);
      })(),
    );
    await staged.commit();
    await staged.discard();
    await start(on);
    await until(async () => (await content.list()).length === 0);
  });
});

describe('internal apps and permissions', () => {
  it('lets one search everything only if its manifest says so', async () => {
    const reader = diary(1);
    reader.manifest = { ...(reader.manifest as object), permissions: ['search.all'] };
    const { core } = await start(device(), { apps: [reader, ...internalApps()] });
    await (await core.apps.sdk('journal')).records.put('entries', 'a', { title: 'Zebra' });
    const allowed = await core.apps.sdk('diary');
    expect(await allowed.search.query('zebra', { all: true })).toMatchObject([{ app: 'journal' }]);
    expect(await allowed.search.query('zebra')).toEqual([]);
    const denied = await core.apps.sdk('tally');
    await expect(denied.search.query('zebra', { all: true })).rejects.toMatchObject({
      code: 'denied',
    });
  });

  it('does not let an action hand over files it cannot reach', async () => {
    let secret = '';
    const thief = {
      manifest: {
        ...(diary(1).manifest as object),
        entry: { logic: 'logic.js' },
        actions: [{ id: 'take', title: 'Take', accepts: ['text/plain'] }],
      },
      loadLogic: async () => ({
        actions: {
          take: async () => ({
            items: [{ kind: 'file' as const, mime: 'text/plain', fileId: secret }],
          }),
        },
      }),
    };
    const shell = fakeShellHooks({
      chooseAction: async ({ choices }) => choices[0] && { choice: choices[0] },
    });
    const { core } = await start(device(), { apps: [thief, present(internalApps()[1])], shell });
    secret = (await core.files.add(new File(['s'], 's.txt', { type: 'text/plain' }))).id;
    const tally = await core.apps.sdk('tally');
    await expect(
      tally.actions.send([{ kind: 'text', mime: 'text/plain', text: 'x' }]),
    ).rejects.toMatchObject({ code: 'not-found' });
    expect(await tally.files.info(secret)).toBeUndefined();
  });

  it('gives the sender the files an action returns, and ends one that ignores abort', async () => {
    let started = () => {};
    const running = new Promise<void>((resolve) => (started = resolve));
    const maker = {
      manifest: {
        ...(diary(1).manifest as object),
        entry: { logic: 'logic.js' },
        actions: [
          { id: 'make', title: 'Make', accepts: ['text/plain'] },
          { id: 'hang', title: 'Hang', accepts: ['text/plain'] },
        ],
      },
      loadLogic: async () => ({
        actions: {
          make: async (_items: unknown, { sdk }: { sdk: import('@sandook/sdk').Sdk }) => {
            const made = await sdk.files.create(new Blob(['made']), { name: 'out.txt' });
            return { items: [{ kind: 'file' as const, mime: 'text/plain', fileId: made.id }] };
          },
          hang: () => {
            started();
            return new Promise<never>(() => {});
          },
        },
      }),
    };
    const shell = fakeShellHooks({
      chooseAction: async ({ choices }) => choices[0] && { choice: choices[0] },
    });
    const { core } = await start(device(), { apps: [maker, present(internalApps()[1])], shell });
    const tally = await core.apps.sdk('tally');
    const result = await tally.actions.send([{ kind: 'text', mime: 'text/plain', text: 'x' }]);
    const [item] = result?.items ?? [];
    expect(item?.kind === 'file' && (await tally.files.info(item.fileId))).toBeTruthy();

    const [, hang] = await core.actions.matching(['text/plain']);
    const controller = new AbortController();
    const onSettled = vi.fn();
    const run = core.actions.run(present(hang), [], { signal: controller.signal, onSettled });
    await running;
    controller.abort();
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
    expect(onSettled.mock.calls).toMatchObject([[{ code: 'cancelled' }]]);
  });
});

describe('two tabs', () => {
  it('see each other’s plugins, records and data removal', async () => {
    const on = device();
    const a = await start(on);
    const b = await start(on);
    const topics = new Set<CoreTopic>();
    b.core.watch((topic) => topics.add(topic));

    await install(a.core);
    await until(async () => (await state(b, PLUGIN)) === 'ready');
    expect(topics).toContain('apps');
    const theirs = await b.core.apps.sdk(PLUGIN);
    const changed: string[] = [];
    theirs.records.watch('notes', (ids) => changed.push(...ids));
    await (await a.core.apps.sdk(PLUGIN)).records.put('notes', '1', { title: 'hi' });
    await until(async () => changed.includes('1'));
    expect(topics).toContain('records');

    await a.core.plugins.remove(PLUGIN, { deleteData: true });
    await until(async () => (await state(b, PLUGIN)) === undefined);
    await expect(theirs.records.put('notes', '2', { title: 'late' })).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('can start together and migrate once', async () => {
    const on = device();
    const first = await start(on, { apps: [diary(1)] });
    await (await first.core.apps.sdk('diary')).records.put('pages', '1', { title: 'x' });
    first.close();
    const tabs = await Promise.all([
      start(on, { apps: [diary(2, rename)] }),
      start(on, { apps: [diary(2, rename)] }),
    ]);
    for (const { core } of tabs) {
      const sdk = await core.apps.sdk('diary');
      expect((await sdk.records.get('pages', '1'))?.data).toEqual({ name: 'x' });
    }
  });
});

/** The parts a move is made of, opened beside the core to stop one part way. */
async function parts(on: Device) {
  const store = await createRecordStore({ name: on.env.name });
  const locks = fileLocks(navigator.locks, on.env.name);
  const content = contentStore(on.env.root, navigator.locks, on.env.name);
  const files = createFiles({ store, content, locks, shell: fakeShellHooks() });
  return { store, files, plugins: durablePluginStore(store.db) };
}

async function installedWithData(on: Device) {
  const tab = await start(on);
  await install(tab.core);
  const sdk = await tab.core.apps.sdk(PLUGIN);
  await sdk.records.put('notes', '1', { title: 'mine' });
  const file = await sdk.files.create(new Blob(['f']), { name: 'f.txt' });
  return { tab, file };
}

async function expectData(tab: Awaited<ReturnType<typeof start>>, at: string, file: string) {
  const sdk = await tab.core.apps.sdk(at);
  expect((await sdk.records.get('notes', '1'))?.data).toEqual({ title: 'mine' });
  expect(await sdk.files.info(file)).toBeDefined();
  const other = at === PLUGIN ? MOVED : PLUGIN;
  const usage = (await tab.core.storage.usage()).apps;
  expect(usage.find((app) => app.app === other)).toBeUndefined();
}

describe('moving a plugin', () => {
  it('carries records and files to the new address', async () => {
    const on = device();
    const { tab, file } = await installedWithData(on);
    const offer = await tab.core.plugins.offerMove(PLUGIN, MOVED);
    await tab.core.plugins.accept(offer.id);
    expect(await state(tab, PLUGIN)).toBeUndefined();
    await expectData(tab, MOVED, file.id);
  });

  // In the order a move does them. Each case stops after one more.
  const steps = ['noted', 'records moved', 'files moved', 'old plugin deleted'];

  it.each(steps)('finishes at the next start when stopped after: %s', async (last) => {
    const on = device();
    const { tab, file } = await installedWithData(on);
    tab.close();

    const { store, files, plugins } = await parts(on);
    const old = present(await plugins.get(PLUGIN));
    await plugins.save({ ...old, key: MOVED }, present(await plugins.files(PLUGIN)));
    const run = [
      () => plugins.beginMove({ from: PLUGIN, to: MOVED }),
      () => store.moveApp(PLUGIN, MOVED),
      () => files.moveApp(PLUGIN, MOVED),
      () => plugins.delete(PLUGIN),
    ];
    for (const step of run.slice(0, steps.indexOf(last) + 1)) await step();
    store.close();

    const again = await start(on);
    expect(await state(again, PLUGIN)).toBeUndefined();
    await expectData(again, MOVED, file.id);
  });

  it('leaves both installed, data untouched, when stopped before the move is noted', async () => {
    const on = device();
    const { tab, file } = await installedWithData(on);
    tab.close();
    const { store, plugins } = await parts(on);
    const old = present(await plugins.get(PLUGIN));
    await plugins.save({ ...old, key: MOVED }, present(await plugins.files(PLUGIN)));
    store.close();

    const again = await start(on);
    expect(await state(again, PLUGIN)).toBe('ready');
    expect(await state(again, MOVED)).toBe('ready');
    await again.core.plugins.remove(MOVED, { deleteData: false });
    await expectData(again, PLUGIN, file.id);
  });

  it('puts the data back when a step fails', async () => {
    const on = device();
    const { tab, file } = await installedWithData(on);
    const { store, files, plugins } = await parts(on);
    let failures = 1;
    const moves = createMoves({
      plugins,
      store,
      files: {
        moveApp: async (from, to) => {
          if (failures-- > 0) throw new SdkError('quota');
          await files.moveApp(from, to);
        },
      },
      locks: navigator.locks,
      name: on.env.name,
    });
    await expect(moves.move(PLUGIN, MOVED)).rejects.toMatchObject({ code: 'quota' });
    expect(await plugins.moves()).toEqual([]);
    store.close();
    await expectData(tab, PLUGIN, file.id);
  });

  it('moves the data back if the new plugin is gone at the next start', async () => {
    const on = device();
    const { tab, file } = await installedWithData(on);
    tab.close();
    const { store, plugins } = await parts(on);
    await plugins.beginMove({ from: PLUGIN, to: MOVED });
    await store.moveApp(PLUGIN, MOVED);
    store.close();
    await expectData(await start(on), PLUGIN, file.id);
  });
});

describe('restore', () => {
  it('brings back plugins that work', async () => {
    const source = await start();
    await install(source.core);
    const sdk = await source.core.apps.sdk(PLUGIN);
    await sdk.records.put('notes', '1', { title: 'mine' });
    const backup = await source.core.backup.export('pass');

    const target = await start();
    const preview = await target.core.backup.preview(backup, 'pass', 'replace');
    expect(preview.apps).toContainEqual(
      expect.objectContaining({ app: PLUGIN, name: pluginManifest.name, installed: false }),
    );
    await target.core.backup.restore(preview.id);
    expect(await state(target, PLUGIN)).toBe('ready');
    const restored = await target.core.apps.sdk(PLUGIN);
    expect((await restored.records.get('notes', '1'))?.data).toEqual({ title: 'mine' });
    expect(await restored.search.query('mine', { all: true })).toHaveLength(1);
    await restored.records.put('notes', '2', { title: 'new' });
  });

  it('unregisters a plugin that replacing removed', async () => {
    const source = await start();
    const backup = await source.core.backup.export('pass');
    const target = await start();
    await install(target.core);
    const preview = await target.core.backup.preview(backup, 'pass', 'replace');
    await target.core.backup.restore(preview.id);
    expect(await state(target, PLUGIN)).toBeUndefined();
    await expect(target.core.apps.sdk(PLUGIN)).rejects.toMatchObject({ code: 'not-found' });
    // A setting of the device, not part of the data.
    expect(await target.core.plugins.installAllowed()).toBe(true);
  });
});
