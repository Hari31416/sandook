import type {
  ActionChoice,
  AppKey,
  ModelState,
  PickedFile,
  RunOptions,
  ShellHooks,
} from '@sandook/core';
import type { Item, SdkError, Stop } from '@sandook/sdk';
import { errorMessage } from './format';
import type { Router } from './routing';
import type { ThemeController } from './theme';
import type { ActionProgressState } from './types';

type PendingEntry<K extends string, P, R> = {
  kind: K;
  id: string;
  cancelValue: R;
  resolve: (value: R) => void;
} & P;

export type PendingHookDialog =
  | PendingEntry<
      'chooseAction',
      { from: AppKey; items: Item[]; choices: ActionChoice[] },
      ({ choice: ActionChoice } & RunOptions) | undefined
    >
  | PendingEntry<
      'pickFiles',
      { app: AppKey; accept: string[] | undefined; multiple: boolean },
      PickedFile[]
    >
  | PendingEntry<'saveFile', { name: string; data: Blob }, void>
  | PendingEntry<'allowMoreStorage', { app: AppKey; usedBytes: number }, boolean>
  | PendingEntry<'needModel', { app: AppKey; task: ModelState['task'] }, boolean>;

export interface ShellHooksController {
  hooks: ShellHooks;
  getQueue(): PendingHookDialog[];
  getProgress(): ActionProgressState[];
  subscribe(fn: () => void): Stop;
  resolvePending(id: string, value: unknown): void;
  startActionRun(appName: string, actionTitle: string): Required<RunOptions>;
  dismissProgress(id: string): void;
  dispose(): void;
}

export function createShellHooksController(
  router: Router,
  theme: ThemeController,
): ShellHooksController {
  let seq = 0;
  let queue: PendingHookDialog[] = [];
  let progressList: ActionProgressState[] = [];
  const listeners = new Set<() => void>();

  const nextId = (prefix: string) => `${prefix}-${++seq}`;
  const notify = () => listeners.forEach((fn) => fn());

  function enqueue<R>(
    entry:
      | Omit<Extract<PendingHookDialog, { kind: 'chooseAction' }>, 'id' | 'resolve'>
      | Omit<Extract<PendingHookDialog, { kind: 'pickFiles' }>, 'id' | 'resolve'>
      | Omit<Extract<PendingHookDialog, { kind: 'saveFile' }>, 'id' | 'resolve'>
      | Omit<Extract<PendingHookDialog, { kind: 'allowMoreStorage' }>, 'id' | 'resolve'>
      | Omit<Extract<PendingHookDialog, { kind: 'needModel' }>, 'id' | 'resolve'>,
    signal?: AbortSignal,
  ): Promise<R> {
    return new Promise<R>((resolve) => {
      const pending = {
        ...entry,
        id: nextId(entry.kind),
        resolve: resolve as (value: never) => void,
      } as PendingHookDialog;
      queue = [...queue, pending];
      notify();
      signal?.addEventListener('abort', () => resolvePending(pending.id, pending.cancelValue));
    });
  }

  function createProgressTracker(appName: string, actionTitle: string): Required<RunOptions> {
    const id = nextId('progress');
    const controller = new AbortController();
    let settled = false;

    const update = (patch: Partial<ActionProgressState>) => {
      const idx = progressList.findIndex((entry) => entry.id === id);
      if (idx === -1) return;
      const current = progressList[idx];
      if (!current) return;
      progressList = [
        ...progressList.slice(0, idx),
        { ...current, ...patch },
        ...progressList.slice(idx + 1),
      ];
      notify();
    };

    const entry: ActionProgressState = {
      id,
      appName,
      actionTitle,
      done: 0,
      total: undefined,
      status: 'running',
      errorMessage: undefined,
      cancel: () => {
        if (controller.signal.aborted || settled) return;
        controller.abort();
        update({ status: 'cancelled' });
      },
    };
    progressList = [...progressList, entry];
    notify();

    const onProgress = (done: number, total?: number) => {
      if (settled || controller.signal.aborted) return;
      update({ done, total });
    };

    const onSettled = (error?: SdkError) => {
      if (settled) return;
      settled = true;
      if (error?.code === 'cancelled' || controller.signal.aborted) {
        update({ status: 'cancelled' });
      } else if (error) {
        update({ status: 'error', errorMessage: errorMessage(error, 'Action failed.') });
      } else {
        update({ status: 'done' });
      }
    };

    return { signal: controller.signal, onProgress, onSettled };
  }

  function resolvePending(id: string, value: unknown) {
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    queue = queue.filter((q) => q.id !== id);
    notify();
    (item.resolve as (v: unknown) => void)(value);
  }

  const hooks: ShellHooks = {
    chooseAction: (request) =>
      enqueue({
        kind: 'chooseAction',
        from: request.from,
        items: request.items,
        choices: request.choices,
        cancelValue: undefined,
      }),
    pickFiles: (request) =>
      enqueue({
        kind: 'pickFiles',
        app: request.app,
        accept: request.accept,
        multiple: request.multiple,
        cancelValue: [],
      }),
    saveFile: (file) =>
      enqueue({
        kind: 'saveFile',
        name: file.name,
        data: file.data,
        cancelValue: undefined,
      }),
    allowMoreStorage: (request) =>
      enqueue({
        kind: 'allowMoreStorage',
        app: request.app,
        usedBytes: request.usedBytes,
        cancelValue: false,
      }),
    needModel: ({ app, task, signal }) =>
      enqueue({ kind: 'needModel', app, task, cancelValue: false }, signal),
    route: {
      current: (app) => router.appCurrent(app),
      go: (app, path) => router.appGo(app, path),
      watch: (app, fn) => router.appWatch(app, fn),
    },
    theme: {
      watch: (fn) => theme.watchTokens(fn),
    },
  };

  return {
    hooks,
    getQueue: () => queue,
    getProgress: () => progressList,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    resolvePending,
    startActionRun: createProgressTracker,
    dismissProgress(id) {
      progressList = progressList.filter((entry) => entry.id !== id);
      notify();
    },
    dispose() {
      for (const item of queue) {
        (item.resolve as (v: unknown) => void)(item.cancelValue);
      }
      queue = [];
      progressList = [];
      listeners.clear();
    },
  };
}

export function triggerBrowserDownload(name: string, data: Blob): void {
  const safeName = name.trim() || 'download';
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
