import { describe, expect, it } from 'vitest';
import {
  createPlugins,
  memoryPluginStore,
  type Fetch,
  type InstalledPlugin,
  type PluginsOptions,
} from '../../src/plugins/index.js';
import { allowAttribute } from '../../src/plugins/frame-host.js';
import { createFakeCore } from '../../src/testing/index.js';

const URL_A = 'https://a.example/app/manifest.json';
const URL_B = 'https://b.example/app/manifest.json';

const manifest = (over: object = {}) =>
  JSON.stringify({
    manifest: 1,
    id: 'guest',
    name: 'Guest',
    version: '1.0.0',
    sdk: 1,
    entry: { ui: 'ui.js' },
    ...over,
  });

const respond = (body: string, url: string, status = 200) =>
  Object.defineProperty(new Response(body, { status }), 'url', { value: url });

async function setup(over: Partial<PluginsOptions> = {}) {
  const served = new Map<string, string>([
    [URL_A, manifest({ permissions: ['search.all'] })],
    ['https://a.example/app/ui.js', 'var sandookPlugin = 1;'],
  ]);
  const redirects = new Map<string, string>();
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch: Fetch = async (url, init) => {
    requests.push({ url, init });
    const final = redirects.get(url) ?? url;
    const body = served.get(final);
    return body === undefined ? respond('', final, 404) : respond(body, final);
  };
  const store = memoryPluginStore();
  await store.setInstallAllowed(true);
  const core = createFakeCore();
  const moved: string[][] = [];
  const deleted: string[] = [];
  let time = 0;
  const made = createPlugins({
    store,
    sdk: () => core.apps.sdk('journal'),
    moveData: async (from, to) => void moved.push([from, to]),
    deleteData: async (key) => void deleted.push(key),
    changed: () => {},
    frameUrl: 'https://frames.example/frame.html',
    contained: async () => true,
    fetch,
    now: () => time,
    ...over,
  });
  const install = async (url = URL_A) =>
    made.plugins.accept((await made.plugins.offerInstall(url)).id);
  const copy = (to = URL_B, over: object = {}) => {
    served.set(to, manifest({ permissions: ['search.all'], ...over }));
    served.set(new URL('ui.js', to).href, 'var sandookPlugin = 1;');
  };
  return {
    ...made,
    store,
    served,
    redirects,
    requests,
    moved,
    deleted,
    install,
    copy,
    advance: (ms: number) => (time += ms),
  };
}

const code = (code: string) => ({ name: 'SdkError', code });
const nowhere = {} as HTMLElement;

describe('install', () => {
  it('is off by default and refused while off', async () => {
    expect(await memoryPluginStore().installAllowed()).toBe(false);
    const { plugins, requests } = await setup();
    const offer = await plugins.offerInstall(URL_A);
    await plugins.setInstallAllowed(false);
    requests.length = 0;
    await expect(plugins.offerInstall(URL_B)).rejects.toMatchObject(code('denied'));
    await expect(plugins.offerUpdate(URL_A)).rejects.toMatchObject(code('denied'));
    await expect(plugins.offerMove(URL_A, URL_B)).rejects.toMatchObject(code('denied'));
    await expect(plugins.accept(offer.id)).rejects.toMatchObject(code('denied'));
    expect(requests).toEqual([]);
  });

  it('installs a manifest from the future without the parts it does not know', async () => {
    const { plugins, store, served } = await setup();
    const known = manifest();
    served.set(URL_A, JSON.stringify({ ...JSON.parse(known as string), widgets: ['clock'] }));
    const offer = await plugins.offerInstall(URL_A);
    expect(offer.ignored).toEqual(['widgets']);
    await plugins.accept(offer.id);
    expect((await store.get(URL_A))?.manifest).not.toHaveProperty('widgets');
    expect(await plugins.offerUpdate(URL_A)).toBeUndefined();
  });

  it('offers without changing anything, then installs exactly what was offered', async () => {
    const { plugins, store, served, requests } = await setup();
    const offer = await plugins.offerInstall(URL_A);
    expect(offer).toMatchObject({ kind: 'install', key: URL_A, addedPermissions: ['search.all'] });
    expect(await store.list()).toEqual([]);
    expect(requests.every(({ init }) => init.credentials === 'omit' && init.signal)).toBe(true);

    served.set('https://a.example/app/ui.js', 'changed after the offer');
    requests.length = 0;
    await expect(plugins.accept(offer.id)).resolves.toBe(URL_A);
    expect(requests).toEqual([]);
    expect(new TextDecoder().decode((await store.files(URL_A))?.ui)).toBe('var sandookPlugin = 1;');
    await expect(plugins.accept(offer.id)).rejects.toMatchObject(code('not-found'));
    await expect(plugins.offerInstall(URL_A)).rejects.toMatchObject(code('invalid'));
  });

  it('expires and can be declined', async () => {
    const { plugins, advance, store } = await setup();
    const late = await plugins.offerInstall(URL_A);
    advance(10 * 60_000);
    await expect(plugins.accept(late.id)).rejects.toMatchObject(code('not-found'));
    const declined = await plugins.offerInstall(URL_A);
    await plugins.decline(declined.id);
    await expect(plugins.accept(declined.id)).rejects.toMatchObject(code('not-found'));
    expect(await store.list()).toEqual([]);
  });

  it.each([
    'http://a.example/manifest.json',
    'http://127.0.0.1/manifest.json',
    'ftp://a.example/manifest.json',
    'data:application/json,{}',
    'https://user:pass@a.example/manifest.json',
    'manifest.json',
  ])('refuses %s', async (url) => {
    const { plugins, requests } = await setup();
    await expect(plugins.offerInstall(url)).rejects.toMatchObject(code('invalid'));
    expect(requests).toEqual([]);
  });

  it('allows http on localhost', async () => {
    const { plugins, copy } = await setup();
    copy('http://localhost:5000/manifest.json');
    await expect(
      plugins.offerInstall('http://localhost:5000/manifest.json'),
    ).resolves.toMatchObject({ kind: 'install' });
  });

  it('refuses bad manifests, missing or large files and redirects to another site', async () => {
    const { plugins, served, redirects, copy } = await setup();
    const offer = () => plugins.offerInstall(URL_A);
    const ui = 'https://a.example/app/ui.js';

    served.set(URL_A, 'not json');
    await expect(offer()).rejects.toMatchObject(code('invalid'));
    served.set(URL_A, manifest({ entry: { ui: '../ui.js' } }));
    await expect(offer()).rejects.toMatchObject(code('invalid'));
    served.set(URL_A, manifest({ entry: { ui: 'https://b.example/ui.js' } }));
    await expect(offer()).rejects.toMatchObject(code('invalid'));
    served.set(URL_A, manifest({ description: 'x'.repeat(70_000) }));
    await expect(offer()).rejects.toMatchObject(code('invalid'));
    served.set(URL_A, manifest());
    served.delete(ui);
    await expect(offer()).rejects.toMatchObject(code('not-found'));
    served.set(ui, 'x'.repeat(10 * 1024 * 1024 + 1));
    await expect(offer()).rejects.toMatchObject(code('invalid'));
    served.set(ui, 'ok');

    copy();
    redirects.set(ui, 'https://b.example/app/ui.js');
    await expect(offer()).rejects.toMatchObject(code('invalid'));
    redirects.clear();
    redirects.set(URL_A, URL_B);
    await expect(offer()).rejects.toMatchObject(code('invalid'));
  });
});

describe('update, move and remove', () => {
  it('lists new permissions and never applies an update by itself', async () => {
    const { plugins, served, install, store } = await setup();
    served.set(URL_A, manifest());
    await install();
    expect(await plugins.offerUpdate(URL_A)).toBeUndefined();

    served.set(URL_A, manifest({ version: '1.1.0', permissions: ['search.all', 'ai.ocr'] }));
    const offer = await plugins.offerUpdate(URL_A);
    expect(offer?.addedPermissions).toEqual(['search.all', 'ai.ocr']);
    expect((await store.get(URL_A))?.manifest.version).toBe('1.0.0');
    expect((await store.get(URL_A))?.grants).toEqual([]);
    await plugins.accept(offer?.id ?? '');
    expect((await store.get(URL_A))?.grants).toEqual(['search.all', 'ai.ocr']);
  });

  it('names the hosts that are new or have another reason', async () => {
    const { plugins, served, install, store } = await setup();
    const access = (host: string, why: string) => ({ host, why });
    const rates = access('rates.example', 'Gets rates');
    served.set(URL_A, manifest({ network: [rates, access('maps.example', 'Shows a map')] }));
    expect((await plugins.offerInstall(URL_A)).hostChanges).toEqual({
      'rates.example': 'added',
      'maps.example': 'added',
    });
    await install();

    const network = [rates, access('maps.example', 'Saves places'), access('new.example', 'News')];
    served.set(URL_A, manifest({ network }));
    const offer = await plugins.offerUpdate(URL_A);
    expect(offer?.hostChanges).toEqual({ 'maps.example': 'changed', 'new.example': 'added' });
    expect((await store.get(URL_A))?.manifest.network).toHaveLength(2);
    await plugins.accept(offer?.id ?? '');
    expect((await store.get(URL_A))?.manifest.network).toEqual(network);
  });

  it('notices changed code under the same version', async () => {
    const { plugins, served, install } = await setup();
    await install();
    served.set('https://a.example/app/ui.js', 'something else');
    await expect(plugins.offerUpdate(URL_A)).resolves.toMatchObject({
      kind: 'update',
      addedPermissions: [],
    });
  });

  it('refuses an offer the plugin has moved past', async () => {
    const { plugins, served, install } = await setup();
    await install();
    served.set('https://a.example/app/ui.js', 'two');
    const first = await plugins.offerUpdate(URL_A);
    served.set('https://a.example/app/ui.js', 'three');
    const second = await plugins.offerUpdate(URL_A);
    await plugins.accept(second?.id ?? '');
    await expect(plugins.accept(first?.id ?? '')).rejects.toMatchObject(code('stale'));
  });

  it('moves data only when the user accepts', async () => {
    const { plugins, install, copy, store, moved } = await setup();
    await install();
    copy();
    const offer = await plugins.offerMove(URL_A, URL_B);
    expect(offer).toMatchObject({ kind: 'move', key: URL_B, addedPermissions: [] });
    expect(moved).toEqual([]);
    await expect(plugins.accept(offer.id)).resolves.toBe(URL_B);
    expect(moved).toEqual([[URL_A, URL_B]]);
    expect((await store.list()).map((p) => p.key)).toEqual([URL_B]);
  });

  it('does not move onto a different plugin, and undoes a failed move', async () => {
    const failing = await setup({
      moveData: async () => {
        throw new Error('disk');
      },
    });
    await failing.install();
    failing.copy(URL_B, { id: 'other' });
    await expect(failing.plugins.offerMove(URL_A, URL_B)).rejects.toMatchObject(code('invalid'));
    failing.copy();
    const offer = await failing.plugins.offerMove(URL_A, URL_B);
    await expect(failing.plugins.accept(offer.id)).rejects.toThrow('disk');
    expect((await failing.store.list()).map((p) => p.key)).toEqual([URL_A]);
  });

  it('removes the code, and the data only when asked', async () => {
    const { plugins, install, store, deleted } = await setup();
    await install();
    await plugins.remove(URL_A, { deleteData: false });
    expect([await store.list(), deleted]).toEqual([[], []]);
    await install();
    await plugins.remove(URL_A, { deleteData: true });
    expect(deleted).toEqual([URL_A]);
    await expect(plugins.remove(URL_A, { deleteData: true })).rejects.toMatchObject(
      code('not-found'),
    );
  });
});

describe('before running', () => {
  it('checks every stored hash again', async () => {
    const { mount, runAction, install, store } = await setup();
    await install();
    const plugin = (await store.get(URL_A)) as InstalledPlugin;
    await store.save(plugin, { ui: new TextEncoder().encode('tampered') });
    await expect(mount(URL_A, nowhere)).rejects.toMatchObject(code('invalid'));
    await expect(runAction(URL_A, 'x', [])).rejects.toMatchObject(code('invalid'));
    await store.save(plugin, {});
    await expect(mount(URL_A, nowhere)).rejects.toMatchObject(code('invalid'));
  });

  it('does not start a job for a plugin removed while it was loading', async () => {
    let answer: (contained: boolean) => void = () => {};
    const made = await setup({ contained: () => new Promise((resolve) => (answer = resolve)) });
    made.served.set(URL_A, manifest());
    await made.install();
    const mounting = made.mount(URL_A, nowhere);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await made.plugins.remove(URL_A, { deleteData: false });
    answer(true);
    await expect(mounting).rejects.toMatchObject(code('cancelled'));
  });

  it('runs nothing in a browser that cannot contain it', async () => {
    const { mount, list, install } = await setup({ contained: async () => false });
    await install();
    await expect(mount(URL_A, nowhere)).rejects.toMatchObject(code('unsupported'));
    expect((await list())[0]?.state).toEqual({ status: 'unsupported' });
  });

  it('gives the iframe only what the manifest asks for', () => {
    expect(allowAttribute(undefined)).toBe('');
    expect(allowAttribute({ isolated: false })).toBe('');
    expect(allowAttribute({ isolated: true })).toBe('cross-origin-isolated');
    expect(allowAttribute({ clipboardWrite: true })).toBe('clipboard-write');
    expect(allowAttribute({ isolated: true, clipboardWrite: true })).toBe(
      'cross-origin-isolated; clipboard-write',
    );
  });
});
