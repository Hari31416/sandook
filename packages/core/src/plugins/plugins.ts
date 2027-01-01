// Install, update, move, remove and run external plugins.
import {
  SdkError,
  type ActionResult,
  type Item,
  type Json,
  type Sdk,
  type Stop,
} from '@sandook/sdk';
import type { AppInfo, AppKey, Core, PluginOffer, RunOptions } from '../core.js';
import { hostChanges } from '../net.js';
import { createBridge } from './bridge.js';
import { containmentCheck } from './containment.js';
import { download, pluginUrl, sha256, type Downloaded, type Fetch } from './download.js';
import { allowAttribute, openFrame } from './frame-host.js';
import { createLimiter, type Limiter } from './limiter.js';
import { runAction, runMigration, type Running } from './logic-runner.js';
import { spareFrame } from './spare-frame.js';
import type { InstalledPlugin, PluginFileName, PluginStore } from './store.js';

const OFFER_LIFETIME_MS = 10 * 60_000;

export interface PluginsOptions {
  store: PluginStore;
  /** The `Sdk` bound to an installed plugin. */
  sdk(key: AppKey): Promise<Sdk>;
  /** Carries records and file access to the new key. */
  moveData(from: AppKey, to: AppKey): Promise<void>;
  deleteData(key: AppKey, options: { everywhere: boolean }): Promise<void>;
  /** The list of plugins or the developer setting changed. */
  changed(): void;
  /** Absolute URL of the frame document. Put it on a second site to keep a hung plugin apart. */
  frameUrl: string;
  contained?: () => Promise<boolean>;
  /** How long the containment check and a plugin's screen wait for their frames. */
  frameTimeoutMs?: number;
  fetch?: Fetch;
  now?: () => number;
}

export interface Plugins {
  plugins: Core['plugins'];
  mount(key: AppKey, container: HTMLElement): Promise<Stop>;
  list(): Promise<AppInfo[]>;
  runAction(
    key: AppKey,
    action: string,
    items: Item[],
    options?: RunOptions & { timeoutMs?: number },
  ): Promise<ActionResult>;
  /** One migration step for a list of records. */
  migrate(
    key: AppKey,
    collection: string,
    version: number,
    data: Json[],
    options?: { timeoutMs?: number },
  ): Promise<Json[]>;
}

interface Offer {
  offer: PluginOffer;
  downloaded: Downloaded;
  expiresAt: number;
  /** The installed plugin it replaces, and what that looked like when offered. */
  from?: { key: AppKey; state: string };
}

const state = (plugin: Pick<InstalledPlugin, 'manifest' | 'hashes'>) =>
  JSON.stringify([plugin.manifest, plugin.hashes]);

export function createPlugins(options: PluginsOptions): Plugins {
  const { store, frameUrl } = options;
  const fetcher: Fetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? Date.now;
  const wait = options.frameTimeoutMs !== undefined && { timeoutMs: options.frameTimeoutMs };
  const contained = options.contained ?? containmentCheck({ frameUrl, ...wait });
  const spare = spareFrame(frameUrl, options.frameTimeoutMs);
  const offers = new Map<string, Offer>();
  const running = new Map<AppKey, Set<Stop>>();
  const limiters = new Map<AppKey, Limiter>();
  /** How many times each plugin was stopped. */
  const generations = new Map<AppKey, number>();
  let queue: Promise<unknown> = Promise.resolve();

  /** Changes run one at a time, so two cannot both pass the same checks. */
  function exclusive<T>(change: () => Promise<T>): Promise<T> {
    const result = queue.then(change, change);
    queue = result.catch(() => {});
    return result;
  }

  function track(key: AppKey, stop: Stop): Stop {
    const stops = running.get(key) ?? new Set<Stop>();
    running.set(key, stops.add(stop));
    return () => void stops.delete(stop);
  }

  function stopAll(key: AppKey) {
    generations.set(key, (generations.get(key) ?? 0) + 1);
    running.get(key)?.forEach((stop) => stop());
    running.delete(key);
  }

  function limiter(key: AppKey): Limiter {
    const found = limiters.get(key) ?? createLimiter();
    limiters.set(key, found);
    return found;
  }

  async function installed(key: AppKey): Promise<InstalledPlugin> {
    const plugin = await store.get(key);
    if (!plugin) throw new SdkError('not-found');
    return plugin;
  }

  async function assertAllowed() {
    if (!(await store.installAllowed())) {
      throw new SdkError('denied', 'Installing plugins is turned off.');
    }
  }

  function makeOffer(
    kind: PluginOffer['kind'],
    key: AppKey,
    downloaded: Downloaded,
    from?: InstalledPlugin,
  ): PluginOffer {
    for (const [id, held] of offers) if (held.expiresAt <= now()) offers.delete(id);
    const granted = from?.grants ?? [];
    const offer: PluginOffer = {
      id: crypto.randomUUID(),
      kind,
      key,
      manifest: downloaded.manifest,
      addedPermissions: (downloaded.manifest.permissions ?? []).filter((p) => !granted.includes(p)),
      hostChanges: hostChanges(from?.manifest.network, downloaded.manifest.network),
      ...(downloaded.ignored.length > 0 && { ignored: downloaded.ignored }),
    };
    offers.set(offer.id, {
      offer: structuredClone(offer),
      downloaded,
      expiresAt: now() + OFFER_LIFETIME_MS,
      ...(from && { from: { key: from.key, state: state(from) } }),
    });
    return offer;
  }

  async function accept(offerId: string): Promise<AppKey> {
    await assertAllowed();
    const held = offers.get(offerId);
    offers.delete(offerId);
    if (!held || held.expiresAt <= now()) throw new SdkError('not-found', 'The offer has expired.');
    const { offer, downloaded, from } = held;
    const changed = () => new SdkError('stale', 'The plugin changed after this was offered.');
    const current = from && (await store.get(from.key));
    if (from && (!current || state(current) !== from.state)) throw changed();
    if (offer.kind !== 'update' && (await store.get(offer.key))) throw changed();

    const plugin: InstalledPlugin = {
      key: offer.key,
      manifest: downloaded.manifest,
      grants: [...(downloaded.manifest.permissions ?? [])],
      hashes: downloaded.hashes,
    };
    if (from) stopAll(from.key);
    const movedFrom = offer.kind === 'move' ? from?.key : undefined;
    await store.save(plugin, downloaded.files, movedFrom);
    if (offer.kind === 'move' && from) {
      try {
        await options.moveData(from.key, offer.key);
      } catch (error) {
        await store.delete(offer.key);
        throw error;
      }
      await store.delete(from.key);
    }
    if (from) stopAll(from.key);
    options.changed();
    return offer.key;
  }

  const api: Core['plugins'] = {
    installAllowed: () => store.installAllowed(),
    setInstallAllowed: async (allowed) => {
      await store.setInstallAllowed(allowed);
      options.changed();
    },
    offerInstall: async (input) => {
      await assertAllowed();
      const key = pluginUrl(input);
      if (await store.get(key)) throw new SdkError('invalid', 'Already installed.');
      return makeOffer('install', key, await download(key, fetcher));
    },
    offerUpdate: async (key) => {
      await assertAllowed();
      const plugin = await installed(key);
      const downloaded = await download(key, fetcher);
      if (state(downloaded) === state(plugin)) return undefined;
      return makeOffer('update', key, downloaded, plugin);
    },
    offerMove: async (from, input) => {
      await assertAllowed();
      const plugin = await installed(from);
      const key = pluginUrl(input);
      if (await store.get(key)) throw new SdkError('invalid', 'Already installed.');
      const downloaded = await download(key, fetcher);
      if (downloaded.manifest.id !== plugin.manifest.id) {
        throw new SdkError('invalid', 'That address holds a different plugin.');
      }
      return makeOffer('move', key, downloaded, plugin);
    },
    accept: (offerId) => exclusive(() => accept(offerId)),
    decline: async (offerId) => void offers.delete(offerId),
    remove: (key, { deleteData, everywhere = false }) =>
      exclusive(async () => {
        await installed(key);
        await store.delete(key);
        stopAll(key);
        limiters.delete(key);
        if (deleteData) await options.deleteData(key, { everywhere });
        options.changed();
      }),
  };

  /**
   * The stored code, after checking it still is what was installed, in a browser that holds it.
   * Call `current` right before starting it: it throws if the plugin was stopped meanwhile.
   */
  async function load(key: AppKey, name: Exclude<PluginFileName, 'icon'>) {
    const generation = generations.get(key);
    const plugin = await installed(key);
    const files = await store.files(key);
    for (const [file, hash] of Object.entries(plugin.hashes)) {
      const bytes = files?.[file as PluginFileName];
      if (!bytes || (await sha256(bytes)) !== hash) {
        throw new SdkError('invalid', 'The stored plugin is damaged. Install it again.');
      }
    }
    const bytes = files?.[name];
    if (!bytes) throw new SdkError('not-found', `The plugin has no ${name} entry.`);
    if (!(await contained())) {
      throw new SdkError(
        'unsupported',
        'This plugin cannot run safely here. If you are offline, connect and try again.',
      );
    }
    const sdk = await options.sdk(key);
    return {
      manifest: plugin.manifest,
      sdk,
      permissions: plugin.grants.filter((p) => plugin.manifest.permissions?.includes(p)),
      code: new TextDecoder().decode(bytes),
      allow: allowAttribute(plugin.manifest.frame),
      current: () => {
        if (generations.get(key) !== generation) throw new SdkError('cancelled');
      },
    };
  }

  /** Removing or replacing the plugin kills the job. */
  async function tracked<T>(key: AppKey, job: Running<T>): Promise<T> {
    const done = track(key, job.kill);
    try {
      return await job.result;
    } finally {
      done();
    }
  }

  async function screen(
    parent: HTMLElement,
    allow: string,
    shown: { title: string; onReload: Stop },
  ) {
    // What a frame may use is fixed when it loads, and the spare was given nothing.
    const ready = allow ? undefined : await spare.take();
    if (ready?.moveTo(parent, shown)) return ready;
    ready?.remove();
    return openFrame({ url: frameUrl, parent, allow, verify: true, ...wait, ...shown });
  }

  return {
    plugins: api,

    async mount(key, container) {
      const { manifest, sdk, permissions, code, allow, current } = await load(key, 'ui');
      current();
      let close: Stop = () => {};
      let stopped = false;
      const stop = () => {
        stopped = true;
        close();
        untrack();
      };
      const untrack = track(key, stop);
      try {
        const frame = await screen(container, allow, { title: manifest.name, onReload: stop });
        spare.prepare();
        const channel = new MessageChannel();
        const bridge = createBridge({
          sdk,
          port: channel.port1,
          permissions,
          limiter: limiter(key),
        });
        close = () => {
          bridge.close();
          frame.remove();
        };
        if (stopped) close();
        else frame.post({ type: 'sandook:init', mode: 'ui', code }, [channel.port2]);
      } catch (error) {
        stop();
        throw error;
      }
      return stop;
    },

    async list() {
      const plugins = await store.list();
      if (plugins.length === 0) return [];
      const supported = await contained();
      const screens = plugins.some(
        ({ manifest }) => manifest.entry.ui && !allowAttribute(manifest.frame),
      );
      if (supported && screens) spare.prepare();
      return Promise.all(
        plugins.map(async ({ key, manifest }): Promise<AppInfo> => {
          const icon = manifest.icon && (await store.files(key))?.icon;
          return {
            key,
            source: 'plugin',
            manifest,
            // A data: URL, because an SVG behind a blob: URL would run as the app if opened.
            ...(icon && { iconUrl: iconUrl(manifest.icon as string, icon) }),
            state: { status: supported ? 'ready' : 'unsupported' },
          };
        }),
      );
    },

    async runAction(key, action, items, run = {}) {
      const { manifest, sdk, permissions, code, allow, current } = await load(key, 'logic');
      if (!manifest.actions?.some((known) => known.id === action)) {
        throw new SdkError('not-found', 'The plugin has no such action.');
      }
      current();
      return tracked(
        key,
        runAction({
          ...run,
          frameUrl,
          code,
          allow,
          action,
          items,
          sdk,
          permissions,
          limiter: limiter(key),
        }),
      );
    },

    async migrate(key, collection, version, data, run = {}) {
      const { code, allow, current } = await load(key, 'logic');
      current();
      return tracked(
        key,
        runMigration({ ...run, frameUrl, code, allow, collection, version, data }),
      );
    },
  };
}

function iconUrl(path: string, bytes: Uint8Array): string {
  const type = path.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : 'image/png';
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  return `data:${type};base64,${btoa(binary)}`;
}
