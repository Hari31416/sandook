// `Core.actions`, and the `Sdk` bound to each app, which is how apps send to one another.
import {
  matchesMime,
  SdkError,
  type ActionResult,
  type Ai,
  type Item,
  type LogicEntry,
  type Sdk,
  type Stop,
} from '@sandook/sdk';
import type { AppInfo, AppKey, Core, RunOptions, ShellHooks } from '../core.js';
import type { FilesModule } from '../files/files.js';
import { watchFiles } from '../files/watch-files.js';
import { own } from '../json.js';
import { createNet } from '../net.js';
import type { Fetch } from '../plugins/download.js';
import type { Plugins } from '../plugins/plugins.js';
import type { RecordStore } from '../store.js';
import type { Entry, Registry } from './registry.js';

export interface ActionsOptions {
  apps: Registry;
  list(): Promise<AppInfo[]>;
  store: Pick<RecordStore, 'records' | 'search'>;
  files: Pick<FilesModule, 'bound' | 'grant'>;
  ai(app: AppKey): Ai;
  /** Calls its argument after any change to files. */
  onFiles(fn: () => void): Stop;
  plugins: Pick<Plugins, 'runAction'>;
  shell: ShellHooks;
  fetch?: Fetch | undefined;
}

export interface Actions {
  actions: Core['actions'];
  /** One per app. It does not wait for the app's registration, which a migration is part of. */
  sdk(app: AppKey): Sdk;
}

const fileIds = (items: Item[] = []) =>
  items.flatMap((item) => (item.kind === 'file' ? [item.fileId] : []));

export function createActions(options: ActionsOptions): Actions {
  const { apps, store, files, plugins, shell } = options;
  const sdks = new Map<AppKey, Sdk>();

  /** An app can only pass on files it can reach itself. */
  async function mustReach(app: AppKey, ids: string[]) {
    const bound = files.bound(app);
    for (const id of ids) {
      if (!(await bound.info(id))) throw new SdkError('not-found', 'no such file for this app');
    }
  }

  async function matching(mimes: string[]) {
    return (await options.list()).flatMap(({ key, manifest, state }) => {
      const internal = apps.find(key)?.internal;
      const runs = internal ? internal.loadLogic : manifest.entry.logic;
      if (state.status !== 'ready' || !runs) return [];
      return (manifest.actions ?? [])
        .filter((action) => mimes.every((mime) => matchesMime(action.accepts, mime)))
        .map((action) => ({ app: key, appName: manifest.name, action }));
    });
  }

  async function runInternal(
    handler: NonNullable<LogicEntry['actions']>[string],
    app: AppKey,
    items: Item[],
    { signal = new AbortController().signal, onProgress }: RunOptions,
  ): Promise<ActionResult> {
    let abort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      abort = () => reject(new SdkError('cancelled'));
      signal.addEventListener('abort', abort);
    });
    try {
      // An action that ignores the signal still ends for the caller.
      return await Promise.race([
        handler(items, {
          sdk: sdk(app),
          signal,
          progress: (done, total) => onProgress?.(done, total),
        }),
        aborted,
      ]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  async function perform(
    entry: Entry,
    id: string,
    items: Item[],
    run: RunOptions,
  ): Promise<ActionResult> {
    const checkAbort = () => {
      if (run.signal?.aborted) throw new SdkError('cancelled');
    };
    checkAbort();
    await files.grant(entry.key, fileIds(items));
    if (!entry.internal) {
      return plugins.runAction(entry.key, id, items, run);
    }
    const { actions } = await apps.logic(entry.key);
    const handler = actions && own(actions, id);
    if (!handler) throw new SdkError('not-found', 'this app has no such action');
    checkAbort();
    return runInternal(handler, entry.key, items, run);
  }

  const run: Core['actions']['run'] = async (choice, items, given = {}) => {
    let result: ActionResult;
    try {
      const entry = await apps.ready(choice.app);
      const action = entry.manifest.actions?.find(({ id }) => id === choice.action.id);
      if (!action) throw new SdkError('not-found', 'this app has no such action');
      result = (await perform(entry, action.id, items, given)) ?? {};
      if (given.signal?.aborted) throw new SdkError('cancelled');
      await mustReach(entry.key, fileIds(result.items));
      if (result.open !== undefined) shell.route.go(entry.key, result.open);
    } catch (error) {
      const failure = given.signal?.aborted
        ? new SdkError('cancelled')
        : error instanceof SdkError
          ? error
          : new SdkError('internal', 'The action failed.');
      if (failure.code === 'internal') console.error(error);
      given.onSettled?.(failure);
      throw failure;
    }
    given.onSettled?.();
    return result;
  };

  async function send(from: AppKey, items: Item[]): Promise<ActionResult | undefined> {
    await mustReach(from, fileIds(items));
    const choices = await matching(items.map((item) => item.mime));
    const chosen = await shell.chooseAction({ from, items, choices });
    if (!chosen) return undefined;
    const result = await run(chosen.choice, items, chosen);
    await files.grant(from, fileIds(result.items));
    return result;
  }

  function sdk(app: AppKey): Sdk {
    const found = sdks.get(app);
    if (found) return found;
    const bound = files.bound(app);
    const made: Sdk = {
      records: store.records(app),
      files: { ...bound, watch: (fn) => watchFiles(bound.list, options.onFiles, fn) },
      actions: { send: (items) => send(app, items) },
      search: {
        query: async (text, { limit, all = false } = {}) => {
          if (all && !apps.find(app)?.permissions.includes('search.all')) {
            throw new SdkError('denied', 'searching every app needs the search.all permission');
          }
          return store.search(text, {
            ...(!all && { app }),
            ...(limit !== undefined && { limit }),
          });
        },
      },
      route: {
        current: async () => shell.route.current(app),
        go: async (path) => shell.route.go(app, path),
        watch: (fn) => shell.route.watch(app, fn),
      },
      theme: shell.theme,
      net: createNet({ allowed: () => apps.find(app)?.manifest.network, fetch: options.fetch }),
      ai: options.ai(app),
    };
    sdks.set(app, made);
    return made;
  }

  return { actions: { matching, run }, sdk };
}
