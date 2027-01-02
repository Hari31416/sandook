// The real core: wiring only. The logic is in the modules this puts together.
import { createRuntime, MODELS, type ModelSpec, type ModelWorker } from '@sandook/ai';
import { SdkError } from '@sandook/sdk';
import { trysteroNetwork, type Network } from '@sandook/sync';
import { createAi } from './ai/ai.js';
import { createModelStore } from './ai/model-store.js';
import { createTurn } from './ai/turn.js';
import { createActions } from './app/actions.js';
import { createMoves } from './app/moves.js';
import { createRegistry } from './app/registry.js';
import { createTopics } from './app/topics.js';
import { createBackup } from './backup/backup.js';
import type { Kdf } from './backup/format.js';
import { CORE_APP, DEVICES, WEBSITES } from './core-data.js';
import type { AppInfo, Core, CoreOptions, CreateCore } from './core.js';
import { contentStore, opfsRoot } from './files/content.js';
import { createFiles, fileLocks } from './files/files.js';
import { partialStore } from './files/partial.js';
import { durablePluginStore } from './plugin-store.js';
import type { Fetch } from './plugins/download.js';
import { FRAME_PATH } from './plugins/headers.js';
import { createPlugins } from './plugins/plugins.js';
import { enforceQuota } from './quota.js';
import { createStorage, type Manager } from './storage.js';
import { createRecordStore } from './store.js';
import { guessDeviceName } from './sync/device-name.js';
import { createSyncManager } from './sync/manager.js';
import { createSyncFiles } from './sync/sync-files.js';
import { createWebsites } from './websites.js';

/** What the browser provides, so tests can provide it instead. */
export interface Environment {
  /** Names the database, the locks and the tab channels. */
  name: string;
  root: () => Promise<FileSystemDirectoryHandle>;
  locks: LockManager;
  frameUrl: string;
  storage?: Manager;
  contained?: () => Promise<boolean>;
  fetch?: Fetch;
  kdf?: Kdf;
  network?: () => Promise<Network>;
  models?: readonly ModelSpec[];
  /** Starts the worker that holds a model. */
  spawn?: () => Promise<ModelWorker>;
}

export async function composeCore(
  { apps: internal, shell }: Omit<CoreOptions, 'frameUrl'>,
  env: Environment,
): Promise<{ core: Core; close(): void }> {
  const { name, locks, frameUrl } = env;
  const store = await createRecordStore({ name });
  const content = contentStore(env.root, locks, name);
  const contentLocks = fileLocks(locks, name);
  const partial = partialStore(env.root);
  const files = createFiles({ store, content, partial, locks: contentLocks, shell });
  enforceQuota(store, files, shell);
  const pluginStore = durablePluginStore(store.db);
  const moves = createMoves({ plugins: pluginStore, store, files, locks, name });
  const topics = createTopics(name);

  /** What was cleared only here has no record left to mark as deleted. */
  async function refuseIfPaused(app: string) {
    if ((await store.sync.paused()).includes(app)) {
      throw new SdkError('denied', 'This app does not sync on this device. Turn that on first.');
    }
  }

  async function clearData(app: string, { everywhere = false } = {}) {
    if (everywhere) {
      await refuseIfPaused(app);
      await store.deleteApp(app);
      await files.removeApp(app);
    } else {
      // First, or a linked device could bring it back at once.
      await manager.pauseIfLinked(app);
      await store.clearApp(app);
      await files.clearApp(app);
    }
    topics.emit('records', 'files', 'storage');
  }

  /** After the set of plugins may have changed. */
  async function reload(options?: { retryFailed: boolean }) {
    await registry.sync(options);
    topics.emit('apps', 'storage');
  }
  const changed = () => {
    topics.tellOtherTabs();
    void reload().catch((error: unknown) => console.error(error));
  };

  const plugins = createPlugins({
    store: pluginStore,
    sdk: async (key) => actions.sdk(key),
    moveData: moves.move,
    deleteData: clearData,
    changed,
    frameUrl,
    ...(env.contained && { contained: env.contained }),
    ...(env.fetch && { fetch: env.fetch }),
  });
  const registry = createRegistry({
    apps: internal,
    store,
    plugins: pluginStore,
    migratePlugin: plugins.migrate,
    changed: () => topics.emit('apps'),
  });

  async function list(): Promise<AppInfo[]> {
    const installed = (await plugins.list()).map((app): AppInfo => {
      const state = registry.find(app.key)?.state ?? { status: 'migrating' };
      return app.state.status === 'unsupported' ? app : { ...app, state };
    });
    return [...registry.internal(), ...installed];
  }

  const actions = createActions({
    apps: registry,
    list,
    store,
    files,
    ai: (app) => ai(app),
    onFiles: (fn) => topics.watch((topic) => topic === 'files' && fn()),
    plugins,
    shell,
    fetch: env.fetch,
  });

  // Apps whose registration failed are installed too.
  const named = { ...store, installed: registry.installed };
  const { exportFile, ...backup } = createBackup({
    store: named,
    content,
    locks: contentLocks,
    files,
    plugins: pluginStore,
    ...(env.kdf && { kdf: env.kdf }),
  });
  const requestPersistence = async () => {
    const result = await storage.requestPersistence();
    topics.emit('storage');
    return result;
  };
  const manager = createSyncManager({
    store: named,
    files: createSyncFiles({
      store,
      content,
      partial,
      locks: contentLocks,
      onStored: () => manager.emitInAllTabs('files', 'storage'),
    }),
    locks,
    name,
    network: env.network ?? trysteroNetwork,
    deviceName: guessDeviceName(globalThis.navigator?.userAgent ?? ''),
    emit: topics.emit,
    persist: requestPersistence,
  });
  const turn = createTurn(locks, name);
  const runtime = createRuntime({
    // Here, so that opening the shell loads no model code.
    spawn: env.spawn ?? (async () => (await import('@sandook/ai/worker')).spawn()),
    turn,
    onLoaded: () => topics.emit('models'),
  });
  const models = createModelStore({
    specs: env.models ?? MODELS,
    db: store.db,
    content: contentStore(
      async () => (await env.root()).getDirectoryHandle('models', { create: true }),
      locks,
      `${name}:models`,
    ),
    locks,
    name,
    fetch: env.fetch,
    changed: manager.emitInAllTabs,
    loaded: runtime.loaded,
    unload: runtime.unload,
    prepare: async () => env.spawn ?? (await import('@sandook/ai/worker')).prepare(),
  });
  const ai = createAi({
    allowed: (app) => registry.find(app)?.permissions.includes('ai.ocr') ?? false,
    files: files.bound,
    models,
    runtime,
    shell,
  });
  /** Another tab may have deleted the model that is in memory here. */
  const stopModels = topics.watch((topic) => {
    const id = topic === 'models' && runtime.loaded();
    if (!id) return;
    models.core.list().then(
      (list) => {
        if (list.find((model) => model.id === id)?.status === 'none') runtime.unload(id);
      },
      (error: unknown) => console.error(error),
    );
  });
  const storage = createStorage(named, files, env.storage, manager.appNames, models.bytes);

  await moves.recover();
  await registry.sync();
  topics.onOtherTab(() => void reload().catch((error: unknown) => console.error(error)));
  const unsubscribe = store.subscribe(({ app, collection }) => {
    // A new name shows in the list of held records.
    if (app === CORE_APP && collection === DEVICES) topics.emit('sync', 'records');
    else if (app === CORE_APP && collection === WEBSITES) topics.emit('websites');
    else topics.emit(app === CORE_APP ? 'files' : 'records', 'storage');
  });
  // Not awaited: another tab's export can hold it back.
  void files.collectGarbage().catch((error: unknown) => console.error(error));
  void models.collectGarbage().catch((error: unknown) => console.error(error));

  const core: Core = {
    apps: {
      list,
      sdk: async (key) => {
        await registry.ready(key);
        return actions.sdk(key);
      },
      loadUi: async (key) => {
        const { internal: app } = await registry.ready(key);
        if (!app?.loadUi) throw new SdkError('not-found', 'this app has no screen to load');
        return app.loadUi();
      },
      mountPlugin: async (key, container) => {
        if ((await registry.ready(key)).internal) {
          throw new SdkError('not-found', 'this is not a plugin');
        }
        return plugins.mount(key, container);
      },
      // Any key: data can outlast its app.
      clearData,
    },
    plugins: {
      ...plugins.plugins,
      // These resolve once the change can be used.
      accept: async (offer) => {
        const key = await plugins.plugins.accept(offer);
        await registry.sync();
        return key;
      },
      remove: async (key, options) => {
        if (options.deleteData && options.everywhere) await refuseIfPaused(key);
        await plugins.plugins.remove(key, options);
        await registry.sync();
      },
    },
    actions: actions.actions,
    files: {
      ...files.core,
      deleteUnused: async (ids) => {
        await files.core.deleteUnused(ids);
        topics.emit('files', 'storage');
      },
    },
    storage: {
      ...storage,
      requestPersistence,
    },
    backup: {
      ...backup,
      restore: async (preview) => {
        try {
          await backup.restore(preview);
        } finally {
          // Also after a failure, which may have restored part of it.
          topics.tellOtherTabs();
          await reload({ retryFailed: true });
          topics.emit('records', 'files', 'websites');
        }
      },
    },
    sync: { ...manager.core, exportFile },
    websites: createWebsites(store.coreRecords, () => crypto.randomUUID()),
    models: models.core,
    conflicts: () => store.conflicts(),
    held: () => store.held(),
    search: (text, options) => store.search(text, options),
    watch: topics.watch,
  };

  return {
    core,
    close: () => {
      unsubscribe();
      stopModels();
      runtime.close();
      turn.close();
      manager.close();
      topics.close();
      store.close();
    },
  };
}

export const createCore: CreateCore = async (options) => {
  const { core } = await composeCore(options, {
    name: 'sandook',
    root: opfsRoot,
    locks: navigator.locks,
    frameUrl: new URL(options.frameUrl ?? FRAME_PATH, location.href).href,
  });
  return core;
};
