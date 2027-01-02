import type { ShellHooks } from '../core.js';

/** Hooks that cancel every dialog. Override the ones a test cares about. */
export function fakeShellHooks(overrides: Partial<ShellHooks> = {}): ShellHooks {
  const paths = new Map<string, string>();
  const listeners = new Map<string, Set<(path: string) => void>>();
  return {
    chooseAction: async () => undefined,
    pickFiles: async () => [],
    saveFile: async () => undefined,
    allowMoreStorage: async () => false,
    needModel: async () => false,
    route: {
      current: (app) => paths.get(app) ?? '/',
      go: (app, path) => {
        paths.set(app, path);
        listeners.get(app)?.forEach((fn) => fn(path));
      },
      watch: (app, fn) => {
        const set = listeners.get(app) ?? new Set();
        listeners.set(app, set.add(fn));
        return () => void set.delete(fn);
      },
    },
    theme: {
      watch: (fn) => {
        fn({});
        return () => undefined;
      },
    },
    ...overrides,
  };
}
