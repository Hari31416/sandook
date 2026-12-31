import { parseManifest, SdkError } from '@sandook/sdk';
import { describe, expect, it } from 'vitest';
import {
  createFakeCore,
  fakeShellHooks,
  FAKE_PASSPHRASE,
  sampleData,
} from '../src/testing/index.js';

describe('fake core', () => {
  it('has sample apps with valid manifests', () => {
    for (const app of sampleData().apps) {
      expect(parseManifest(app.manifest)).toMatchObject({ ok: true });
    }
  });

  it('can be empty and filled again', async () => {
    const core = createFakeCore({ empty: true });
    expect(await core.apps.list()).toEqual([]);
    expect(await core.files.list()).toEqual([]);
    core.set({ empty: false });
    expect(await core.apps.list()).not.toEqual([]);
  });

  it('holds calls while loading', async () => {
    const core = createFakeCore({ loading: true });
    let done = false;
    const list = core.apps.list().then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(false);
    core.set({ loading: false });
    await list;
    expect(done).toBe(true);
  });

  it('fails calls in the error state', async () => {
    const core = createFakeCore({ error: new SdkError('internal') });
    await expect(core.storage.usage()).rejects.toMatchObject({ code: 'internal' });
  });

  it('can report storage as not persisted, then grant it', async () => {
    const core = createFakeCore({ persistence: 'not-persisted' });
    expect(await core.storage.persistence()).toBe('not-persisted');
    expect(await core.storage.requestPersistence()).toBe('persisted');
  });

  it('shows conflicts and held records on request', async () => {
    const core = createFakeCore();
    expect(await core.conflicts()).toEqual([]);
    core.set({ conflicts: true });
    expect(await core.conflicts()).toHaveLength(1);
    expect(await core.held()).toHaveLength(1);
  });

  it('writes through a bound Sdk and finds the record', async () => {
    const core = createFakeCore();
    const sdk = await core.apps.sdk('journal');
    const changed: string[][] = [];
    sdk.records.watch('entries', (ids) => changed.push(ids));
    await sdk.records.put('entries', 'new', { title: 'Roof repair' });
    expect(changed).toEqual([['new']]);
    expect(await core.search('roof')).toMatchObject([{ app: 'journal', route: '/entry/new' }]);
  });

  it('keeps a batch all or nothing', async () => {
    const sdk = await createFakeCore().apps.sdk('journal');
    await expect(
      sdk.records.batch([
        { op: 'put', collection: 'entries', id: 'x', data: { title: 'x' } },
        { op: 'update', collection: 'entries', id: 'missing', fields: {} },
      ]),
    ).rejects.toMatchObject({ code: 'not-found' });
    expect(await sdk.records.get('entries', 'x')).toBeUndefined();
  });

  it('gives an app access to the files the user picks', async () => {
    const shell = fakeShellHooks({ pickFiles: async () => [{ kind: 'stored', fileId: 'f2' }] });
    const core = createFakeCore({}, shell);
    const sdk = await core.apps.sdk('journal');
    await sdk.files.pick();
    expect((await sdk.files.list()).map((file) => file.id)).toContain('f2');
    expect(await core.files.unused()).toEqual([]);
  });

  it('deletes only unused files', async () => {
    const core = createFakeCore();
    await expect(core.files.deleteUnused(['f1', 'f2'])).rejects.toMatchObject({ code: 'denied' });
    await core.files.deleteUnused(['f2']);
    expect(await core.files.unused()).toEqual([]);
  });

  it('installs a plugin only when the offer is accepted', async () => {
    const core = createFakeCore();
    const offer = await core.plugins.offerInstall('https://example.com/manifest.json');
    expect(offer.addedPermissions).toEqual(['search.all']);
    expect(await core.apps.list()).toHaveLength(3);
    await core.plugins.accept(offer.id);
    expect(await core.apps.list()).toHaveLength(4);
    await core.plugins.remove(offer.key, { deleteData: true });
    expect(await core.apps.list()).toHaveLength(3);
  });

  it('offers no plugin while installing is turned off', async () => {
    const core = createFakeCore();
    await core.plugins.setInstallAllowed(false);
    await expect(
      core.plugins.offerInstall('https://example.com/manifest.json'),
    ).rejects.toMatchObject({ code: 'denied' });
  });

  it('previews a restore only with the right passphrase', async () => {
    const core = createFakeCore();
    const file = await core.backup.export(FAKE_PASSPHRASE);
    await expect(core.backup.preview(file, 'wrong', 'merge')).rejects.toMatchObject({
      code: 'denied',
    });
    const preview = await core.backup.preview(file, FAKE_PASSPHRASE, 'replace');
    await core.backup.restore(preview.id);
  });
});
