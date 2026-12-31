// The host page of the browser tests: the real installer, frame and bridge over the fake core.
import { parseManifest } from '../../packages/sdk/src/index.js';
import {
  createBridge,
  createPlugins,
  memoryPluginStore,
  probeContainment,
  type Plugins,
} from '../../packages/core/src/plugins/index.js';
import { createFakeCore, fakeShellHooks } from '../../packages/core/src/testing/index.js';

const store = memoryPluginStore();
const picks: boolean[] = [];
/** While holding, a file dialog never closes, until the test releases them. */
const held: (() => void)[] = [];
let holding = false;
let released = false;
const core = createFakeCore(
  {},
  fakeShellHooks({
    pickFiles: async () => {
      if (released) return [];
      if (holding) return new Promise((resolve) => held.push(() => resolve([])));
      picks.push(navigator.userActivation.isActive);
      const input = document.createElement('input');
      input.type = 'file';
      document.body.append(input);
      const chosen = new Promise<File[]>((resolve) => {
        input.onchange = () => resolve([...(input.files ?? [])]);
      });
      input.click();
      return (await chosen).map((file) => ({ kind: 'upload', file }));
    },
  }),
);
let plugins: Plugins;
const stops = new Map<string, () => void>();
const controllers = new Map<string, AbortController>();

const outcome = async (run: Promise<unknown>) =>
  run.then(
    (value) => ({ value }),
    (error: { code?: string; message?: string }) => ({
      code: error.code ?? 'none',
      message: error.message ?? '',
    }),
  );

/** The fake core only hands out an Sdk for apps it lists. */
async function register(key: string) {
  const offer = await core.plugins.offerInstall(key);
  await core.plugins.accept(offer.id);
}

const harness = {
  picks,
  held: () => held.length,
  hold: () => void (holding = true),
  release() {
    released = true;
    held.splice(0).forEach((resolve) => resolve());
  },
  parseManifest,

  async setup(frameUrl: string) {
    await store.setInstallAllowed(true);
    plugins = createPlugins({
      store,
      sdk: (key) => core.apps.sdk(key),
      moveData: async () => {},
      deleteData: async () => {},
      changed: () => {},
      frameUrl,
    });
  },

  async install(url: string) {
    const key = await plugins.plugins.accept((await plugins.plugins.offerInstall(url)).id);
    await register(key);
    return key;
  },

  mount(key: string, id = key) {
    const container = document.createElement('div');
    container.id = id === key ? '' : id;
    document.body.append(container);
    return outcome(plugins.mount(key, container).then((stop) => void stops.set(id, stop)));
  },

  unmount: (id: string) => stops.get(id)?.(),

  remove: (key: string) => plugins.plugins.remove(key, { deleteData: true }),

  run(key: string, action: string, timeoutMs?: number, job = 'job') {
    const controller = new AbortController();
    controllers.set(job, controller);
    const progress: [number, number?][] = [];
    const run = plugins.runAction(key, action, [{ kind: 'text', mime: 'text/plain', text: 'in' }], {
      signal: controller.signal,
      onProgress: (done, total) => progress.push(total === undefined ? [done] : [done, total]),
      ...(timeoutMs && { timeoutMs }),
    });
    return outcome(run).then((result) => ({ ...result, progress }));
  },

  abort: (job = 'job') => controllers.get(job)?.abort(),

  migrate: (key: string, version: number, data: never[], timeoutMs?: number) =>
    outcome(plugins.migrate(key, 'things', version, data, timeoutMs ? { timeoutMs } : {})),

  report: async (key: string, name: string) => {
    const sdk = await core.apps.sdk(key);
    return (await sdk.records.get<{ value: unknown }>('report', name))?.data.value;
  },

  records: async (key: string, collection: string) => {
    const sdk = await core.apps.sdk(key);
    return (await sdk.records.list(collection)).items.map((item) => item.data);
  },

  probe: (frameUrl: string, timeoutMs: number) => probeContainment({ frameUrl, timeoutMs }),

  /**
   * The positive control: the same frame bootstrap and plugin code in an iframe with no sandbox, from
   * a document with none of the headers. Never something production code can do.
   */
  async bare(key: string, mode: 'ui' | 'logic', code: string) {
    await register(key);
    const iframe = document.createElement('iframe');
    iframe.src = '/bare/frame.html';
    const ready = new Promise<void>((resolve) => {
      addEventListener('message', function receive(event) {
        if (event.source !== iframe.contentWindow || event.data?.type !== 'sandook:ready') return;
        removeEventListener('message', receive);
        resolve();
      });
    });
    document.body.append(iframe);
    await ready;
    const channel = new MessageChannel();
    createBridge({ sdk: await core.apps.sdk(key), port: channel.port1, permissions: [] });
    const control = new MessageChannel();
    const ports = mode === 'ui' ? [channel.port2] : [control.port2, channel.port2];
    iframe.contentWindow?.postMessage({ type: 'sandook:init', mode, code }, '*', ports);
    if (mode === 'logic') control.port1.postMessage({ type: 'run', action: 'go', items: [] });
  },

  /** The longest the host's thread went without running a timer. */
  gap: 0,
};

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  harness.gap = Math.max(harness.gap, now - last);
  last = now;
}, 10);

export type Harness = typeof harness;
declare global {
  interface Window {
    harness: Harness;
  }
}
window.harness = harness;
