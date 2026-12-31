// The installed apps and their state: internal ones from the build, plugins from their store.
import {
  parseManifest,
  SdkError,
  type LogicEntry,
  type Manifest,
  type Permission,
} from '@sandook/sdk';
import type { Migrator } from '../context.js';
import type { AppInfo, AppKey, AppState, InternalApp } from '../core.js';
import { own } from '../json.js';
import type { Plugins } from '../plugins/plugins.js';
import type { InstalledPlugin, PluginStore } from '../plugins/store.js';
import type { RecordStore } from '../store.js';

export interface Entry {
  key: AppKey;
  manifest: Manifest;
  /** What the app may do beyond its own data. */
  permissions: readonly Permission[];
  /** Absent for a plugin. */
  internal?: InternalApp;
  state: AppState;
  error?: SdkError;
  /** What it was registered from, to notice an update. */
  signature: string;
  /** Resolves when registration ends, well or not. */
  done: Promise<void>;
  /** Resolves when registration ends or starts a migration, which the UI can show. */
  settled: Promise<unknown>;
}

export interface RegistryOptions {
  apps: InternalApp[];
  store: Pick<RecordStore, 'register' | 'unregister'>;
  plugins: Pick<PluginStore, 'list'>;
  migratePlugin: Plugins['migrate'];
  changed(): void;
}

export interface Registry {
  /** Brings the registrations in line with the installed plugins. */
  sync(options?: { retryFailed?: boolean }): Promise<void>;
  get(key: AppKey): Promise<Entry>;
  /** Once the app's records are usable. Rejects if its registration failed. */
  ready(key: AppKey): Promise<Entry>;
  find(key: AppKey): Entry | undefined;
  internal(): AppInfo[];
  installed(): { app: AppKey; name: string }[];
  logic(key: AppKey): Promise<LogicEntry>;
}

/** Throws if an internal app's manifest is wrong, which only its author can fix. */
function internalManifests(apps: InternalApp[]) {
  const manifests = new Map<AppKey, { manifest: Manifest; internal: InternalApp }>();
  for (const internal of apps) {
    const parsed = parseManifest(internal.manifest);
    if (!parsed.ok) {
      throw new SdkError('invalid', `an internal app's manifest: ${parsed.problems.join('; ')}`);
    }
    const { id } = parsed.manifest;
    if (manifests.has(id)) throw new SdkError('invalid', `two internal apps have the ID "${id}"`);
    manifests.set(id, { manifest: parsed.manifest, internal });
  }
  return manifests;
}

export function createRegistry(options: RegistryOptions): Registry {
  const { store, plugins } = options;
  const builtIn = internalManifests(options.apps);
  const entries = new Map<AppKey, Entry>();
  const logics = new Map<AppKey, Promise<LogicEntry>>();
  let queue: Promise<unknown> = Promise.resolve();

  function logic(key: AppKey): Promise<LogicEntry> {
    const load = entries.get(key)?.internal?.loadLogic;
    if (!load) return Promise.reject(new SdkError('not-found', 'this app has no logic'));
    let loading = logics.get(key);
    if (!loading) {
      loading = load();
      logics.set(key, loading);
      // A failed download is tried again next time.
      loading.catch(() => logics.delete(key));
    }
    return loading;
  }

  const internalMigrator =
    (key: AppKey): Migrator =>
    async (collection, version, data) => {
      const { migrations } = await logic(key);
      const steps = migrations && own(migrations, collection);
      const step = steps?.[version];
      if (!step) throw new Error(`no migration to version ${version}`);
      return data.map((each) => step(each));
    };

  function add(
    key: AppKey,
    manifest: Manifest,
    permissions: readonly Permission[],
    signature: string,
    internal?: InternalApp,
  ) {
    let began = () => {};
    const migrating = new Promise<void>((resolve) => (began = resolve));
    const run: Migrator = internal
      ? internalMigrator(key)
      : (collection, version, data) => options.migratePlugin(key, collection, version, data);
    const migrate: Migrator = (...step) => {
      began();
      return run(...step);
    };
    const before = entries.get(key)?.done ?? Promise.resolve();
    const entry: Entry = {
      key,
      manifest,
      permissions,
      ...(internal && { internal }),
      state: { status: 'migrating' },
      signature,
      done: Promise.resolve(),
      settled: Promise.resolve(),
    };
    entries.set(key, entry);
    entry.done = before
      .then(() =>
        store.register(key, {
          name: manifest.name,
          collections: manifest.collections ?? {},
          migrate,
        }),
      )
      .then(
        () => {
          entry.state = { status: 'ready' };
          // Removed while it was registering.
          if (!entries.has(key)) store.unregister(key);
        },
        (error: unknown) => {
          entry.error = error instanceof SdkError ? error : new SdkError('internal');
          entry.state = { status: 'failed', reason: entry.error.message };
        },
      )
      .then(() => options.changed());
    entry.settled = Promise.race([entry.done, migrating]);
  }

  const signatureOf = ({ manifest, hashes, grants }: InstalledPlugin) =>
    JSON.stringify([manifest, hashes, grants]);

  function sync({ retryFailed = false } = {}): Promise<void> {
    const run = queue.then(async () => {
      const wanted = (entry: Entry | undefined, signature: string) =>
        !entry || entry.signature !== signature || (retryFailed && entry.state.status === 'failed');

      for (const [key, { manifest, internal }] of builtIn) {
        if (wanted(entries.get(key), '')) {
          add(key, manifest, manifest.permissions ?? [], '', internal);
        }
      }
      const installed = await plugins.list();
      const keys = new Set(installed.map(({ key }) => key));
      for (const [key, entry] of entries) {
        if (entry.internal || keys.has(key)) continue;
        entries.delete(key);
        store.unregister(key);
      }
      for (const plugin of installed) {
        const signature = signatureOf(plugin);
        if (!wanted(entries.get(plugin.key), signature)) continue;
        const asked = plugin.manifest.permissions ?? [];
        const granted = plugin.grants.filter((permission) => asked.includes(permission));
        add(plugin.key, plugin.manifest, granted, signature);
      }
      await Promise.all([...entries.values()].map((entry) => entry.settled));
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function get(key: AppKey): Promise<Entry> {
    if (!entries.has(key)) await sync();
    const entry = entries.get(key);
    if (!entry) throw new SdkError('not-found', 'this app is not installed');
    return entry;
  }

  return {
    sync,
    get,
    async ready(key) {
      const entry = await get(key);
      await entry.done;
      if (entry.error) throw entry.error;
      return entry;
    },
    find: (key) => entries.get(key),
    internal: () =>
      [...builtIn].map(([key, { manifest, internal }]) => ({
        key,
        source: 'internal',
        manifest,
        ...(internal.iconUrl && { iconUrl: internal.iconUrl }),
        state: entries.get(key)?.state ?? { status: 'migrating' },
      })),
    installed: () =>
      [...entries.values()].map(({ key, manifest }) => ({ app: key, name: manifest.name })),
    logic,
  };
}
