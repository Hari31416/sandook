import { SdkError, type Manifest } from '@sandook/sdk';
import type { AppInfo, AppKey, Core, PluginOffer } from '../core.js';
import { hostChanges } from '../net.js';
import type { FakeContext } from './fake-context.js';

export function fakePlugins({
  state,
  apps,
  store,
  gate,
  app,
  nextId,
  clearData,
  changed,
}: FakeContext): Core['plugins'] {
  const offers = new Map<string, PluginOffer>();

  async function installGate() {
    await gate();
    if (!state.installAllowed) throw new SdkError('denied', 'Installing plugins is turned off.');
  }

  function offer(
    kind: PluginOffer['kind'],
    key: AppKey,
    manifest: Manifest,
    added: PluginOffer['addedPermissions'],
  ): PluginOffer {
    const before = apps.find(
      (a) => a.key === key || (kind === 'move' && a.manifest.id === manifest.id),
    );
    const made = {
      id: nextId('offer'),
      kind,
      key,
      manifest,
      addedPermissions: added,
      hostChanges: hostChanges(before?.manifest.network, manifest.network),
    };
    offers.set(made.id, made);
    return structuredClone(made);
  }

  return {
    installAllowed: async () => {
      await gate();
      return state.installAllowed;
    },
    setInstallAllowed: async (allowed) => {
      await gate();
      state.installAllowed = allowed;
      changed('apps');
    },
    offerInstall: async (url) => {
      await installGate();
      if (!URL.canParse(url)) throw new SdkError('invalid', 'Enter the URL of a manifest.');
      const { protocol, hostname } = new URL(url);
      if (protocol !== 'https:' && !(protocol === 'http:' && hostname === 'localhost')) {
        throw new SdkError('invalid', 'A plugin is installed from an https address.');
      }
      if (apps.some((a) => a.key === url)) throw new SdkError('invalid', 'Already installed.');
      const manifest: Manifest = {
        manifest: 1,
        id: 'sample-plugin',
        name: 'Sample plugin',
        version: '1.0.0',
        sdk: 1,
        entry: { ui: 'ui.js' },
        permissions: ['search.all'],
        network: [{ host: 'api.example.com', why: 'Gets the exchange rates of the day' }],
      };
      return offer('install', url, manifest, ['search.all']);
    },
    offerUpdate: async (key) => {
      await installGate();
      const { manifest, source } = app(key);
      if (source !== 'plugin') throw new SdkError('invalid');
      if (manifest.permissions?.includes('ai.generate')) return undefined;
      const permissions = [...(manifest.permissions ?? []), 'ai.generate' as const];
      return offer('update', key, { ...manifest, version: '0.2.0', permissions }, ['ai.generate']);
    },
    offerMove: async (key, url) => {
      await installGate();
      if (!URL.canParse(url)) throw new SdkError('invalid', 'Enter the URL of a manifest.');
      return offer('move', url, { ...app(key).manifest }, []);
    },
    accept: async (offerId) => {
      await gate();
      const made = offers.get(offerId);
      if (!made) throw new SdkError('not-found');
      offers.delete(offerId);
      const info: AppInfo = {
        key: made.key,
        source: 'plugin',
        manifest: made.manifest,
        state: { status: 'ready' },
      };
      // A move keeps the plugin's id, so that is how the old entry is found.
      const at = apps.findIndex(
        (a) => a.key === made.key || (made.kind === 'move' && a.manifest.id === made.manifest.id),
      );
      const old = apps[at];
      if (old && old.key !== made.key) {
        store.records.forEach((r) => r.app === old.key && (r.app = made.key));
        store.files.forEach((f) => (f.apps = f.apps.map((o) => (o === old.key ? made.key : o))));
      }
      if (at < 0) apps.push(info);
      else apps[at] = info;
      changed('apps', 'storage');
      return made.key;
    },
    decline: async (offerId) => {
      await gate();
      offers.delete(offerId);
    },
    remove: async (key, options) => {
      await gate();
      const found = app(key);
      if (found.source !== 'plugin') throw new SdkError('denied');
      if (options.deleteData) clearData(key, options.everywhere);
      apps.splice(apps.indexOf(found), 1);
      changed('apps', 'files', 'storage', 'records', 'sync');
    },
  };
}
