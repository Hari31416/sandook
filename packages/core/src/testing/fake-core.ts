import { matchesMime, SdkError, type UiEntry } from '@sandook/sdk';
import { createAi } from '../ai/ai.js';
import type { ActionChoice, AppInfo, AppKey, Core, CoreTopic, ShellHooks } from '../core.js';
import { fakeBackup } from './fake-backup.js';
import type { FakeContext, FakeState } from './fake-context.js';
import { fakeFiles } from './fake-files.js';
import { fakeShellHooks } from './fake-hooks.js';
import { fakeModels } from './fake-models.js';
import { fakePlugins } from './fake-plugins.js';
import { fakeSdk, type FakeStore } from './fake-sdk.js';
import { fakeStorage } from './fake-storage.js';
import { fakeSync } from './fake-sync.js';
import { fakeWebsites } from './fake-websites.js';
import { manyApps, sampleData, samplePages } from './samples.js';

export interface FakeCore extends Core {
  /** Changes the state and tells watchers to reload. */
  set(state: Partial<FakeState>): void;
}

export function createFakeCore(
  initial: Partial<FakeState> = {},
  shell: ShellHooks = fakeShellHooks(),
): FakeCore {
  const state: FakeState = {
    empty: false,
    loading: false,
    error: undefined,
    persistence: 'persisted',
    installAllowed: true,
    conflicts: false,
    many: false,
    sync: {
      enabled: false,
      device: { id: 'this-device', name: 'Chrome on macOS' },
      paused: [],
      links: [],
      files: { waiting: 0, bytes: 0, broken: 0 },
    },
    models: { downloaded: {} },
    downloadMs: 0,
    pages: samplePages(),
    pageMs: 0,
    ...initial,
  };
  const sample = sampleData();
  const watchers = new Set<(topic: CoreTopic) => void>();
  const changed = (...topics: CoreTopic[]) =>
    topics.forEach((topic) => watchers.forEach((fn) => fn(topic)));
  const store: FakeStore = {
    records: sample.records,
    deleted: new Map(),
    files: sample.files,
    content: new Map(),
    changed: (topic) => changed(topic, 'storage'),
  };
  const apps: AppInfo[] = sample.apps;
  let waiting: (() => void)[] = [];
  let lastId = 0;

  function empty() {
    apps.length = 0;
    store.records.length = 0;
    store.files.length = 0;
  }
  if (state.empty) empty();
  if (state.many) apps.push(...manyApps());

  async function gate(): Promise<void> {
    while (state.loading) await new Promise<void>((resolve) => waiting.push(resolve));
    if (state.error) throw state.error;
  }

  function app(key: AppKey): AppInfo {
    const found = apps.find((a) => a.key === key);
    if (!found) throw new SdkError('not-found');
    return found;
  }

  function deleteData(key: AppKey) {
    store.records.splice(0, Infinity, ...store.records.filter((r) => r.app !== key));
    for (const id of store.deleted.keys()) {
      if ((JSON.parse(id) as string[])[0] === key) store.deleted.delete(id);
    }
    for (const file of store.files) file.apps = file.apps.filter((owner) => owner !== key);
  }

  function clearData(key: AppKey, everywhere = false) {
    const { paused, links } = state.sync;
    if (everywhere && paused.includes(key)) throw new SdkError('denied');
    if (!everywhere && links.length > 0 && !paused.includes(key)) paused.push(key);
    deleteData(key);
  }

  const context: FakeContext = {
    state,
    sample,
    store,
    apps,
    gate,
    app,
    nextId: (prefix) => `${prefix}-${++lastId}`,
    clearData,
    changed,
  };

  const ai = createAi({
    allowed: (key) => app(key).manifest.permissions?.includes('ai.ocr') ?? false,
    files: (key) => fakeSdk(app(key), store, core, shell, ai).files,
    models: {
      chosen: async () => {
        const found = (await core.models.list()).find(({ chosen }) => chosen);
        return found && { ...found, key: found.id, files: async () => new Map<string, Blob>() };
      },
    },
    runtime: {
      ocr: async ({ signal, onProgress }) => {
        const { pages, pageMs } = state;
        for (let done = 0; done <= pages.length; done++) {
          if (signal?.aborted) throw new SdkError('cancelled');
          onProgress?.(done, pages.length);
          if (pageMs) await new Promise((resolve) => setTimeout(resolve, pageMs));
        }
        return structuredClone(pages);
      },
    },
    shell,
  });
  const { exportFile, ...backup } = fakeBackup(context);
  const core: FakeCore = {
    set(next) {
      Object.assign(state, next);
      if (next.empty) empty();
      if (next.empty === false && apps.length === 0) {
        const fresh = sampleData();
        apps.push(...fresh.apps);
        store.records.push(...fresh.records);
        store.files.push(...fresh.files);
      }
      if (next.many !== undefined) {
        const extra = manyApps();
        const rest = apps.filter((a) => !extra.some((e) => e.key === a.key));
        apps.splice(0, Infinity, ...rest, ...(next.many ? extra : []));
      }
      if (!state.loading) {
        waiting.forEach((resolve) => resolve());
        waiting = [];
      }
      changed('apps', 'files', 'storage', 'records', 'sync', 'websites', 'models');
    },
    apps: {
      list: async () => {
        await gate();
        return structuredClone(apps);
      },
      sdk: async (key) => {
        await gate();
        return fakeSdk(app(key), store, core, shell, ai);
      },
      loadUi: async (key) => {
        await gate();
        const found = app(key);
        if (found.source !== 'internal' || !found.manifest.entry.ui) {
          throw new SdkError('not-found');
        }
        const ui: UiEntry = {
          mount: (root) => {
            root.textContent = `${found.manifest.name} (sample app)`;
            return () => void (root.textContent = '');
          },
        };
        return ui;
      },
      mountPlugin: async (key, container) => {
        await gate();
        const found = app(key);
        if (found.source !== 'plugin') throw new SdkError('not-found');
        if (found.state.status === 'unsupported') throw new SdkError('unsupported');
        container.textContent = `${found.manifest.name} (sample plugin)`;
        return () => void (container.textContent = '');
      },
      clearData: async (key, options) => {
        await gate();
        clearData(key, options?.everywhere);
        changed('files', 'storage', 'records', 'sync');
      },
    },
    plugins: fakePlugins(context),
    actions: {
      matching: async (mimes) => {
        await gate();
        return apps.flatMap((a): ActionChoice[] =>
          (a.manifest.actions ?? [])
            .filter((action) => mimes.every((mime) => matchesMime(action.accepts, mime)))
            .map((action) => ({ app: a.key, appName: a.manifest.name, action })),
        );
      },
      run: async (choice, items, options) => {
        try {
          await gate();
          if (options?.signal?.aborted) throw new SdkError('cancelled');
          const { key: target, manifest } = app(choice.app);
          if (!manifest.actions?.some((action) => action.id === choice.action.id)) {
            throw new SdkError('not-found');
          }
          for (const item of items) {
            if (item.kind !== 'file') continue;
            const found = store.files.find((f) => f.id === item.fileId);
            if (!found) throw new SdkError('not-found');
            if (!found.apps.includes(target)) found.apps.push(target);
          }
          options?.onProgress?.(1, 1);
          options?.onSettled?.();
          shell.route.go(target, '/');
          return { open: '/' };
        } catch (error) {
          options?.onSettled?.(error instanceof SdkError ? error : new SdkError('internal'));
          throw error;
        }
      },
    },
    files: fakeFiles(context),
    storage: fakeStorage(context),
    backup,
    sync: { ...fakeSync(context), exportFile },
    websites: fakeWebsites(context),
    models: fakeModels(context),
    conflicts: async () => {
      await gate();
      return state.conflicts && !state.empty ? structuredClone(sample.conflicts) : [];
    },
    held: async () => {
      await gate();
      return state.conflicts && !state.empty ? structuredClone(sample.held) : [];
    },
    search: async (text, options) => {
      await gate();
      const wanted = text.trim().toLowerCase();
      if (!wanted) return [];
      return apps
        .flatMap((a) =>
          store.records.flatMap((r) => {
            const search = a.manifest.collections?.[r.collection]?.search;
            if (r.app !== a.key || !search) return [];
            const title = String(r.data[search.title] ?? '');
            const body = (search.text ?? []).map((field) => String(r.data[field] ?? '')).join(' ');
            const inTitle = title.toLowerCase().includes(wanted);
            if (!inTitle && !body.toLowerCase().includes(wanted)) return [];
            const route = search.route.replace('{id}', encodeURIComponent(r.id));
            const score = inTitle ? 2 : 1;
            return [{ title, snippet: body.slice(0, 120), app: a.key, route, score }];
          }),
        )
        .sort((a, b) => b.score - a.score)
        .slice(0, options?.limit);
    },
    watch: (fn) => {
      watchers.add(fn);
      return () => void watchers.delete(fn);
    },
  };
  return core;
}
