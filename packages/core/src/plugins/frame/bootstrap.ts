// Runs inside the sandboxed frame, inlined into the frame document.
//
// Bundle format of a plugin entry: one classic script that leaves its `UiEntry` or `LogicEntry` in
// the global `sandookPlugin`, directly or as `default`. That is what a Vite or Rollup library build
// with `formats: ['iife']` and `name: 'sandookPlugin'` produces. Module scripts and module workers
// do not load in an opaque origin, so entries cannot import other files.
import type { UiEntry } from '@sandook/sdk';
import { connect } from '@sandook/sdk/client';
import type { FrameInit } from './messages.js';

/** The worker runtime, bundled ahead of this file. */
declare const __WORKER_SOURCE__: string;

addEventListener('message', function init(event: MessageEvent<FrameInit | undefined>) {
  if (event.source !== parent || event.data?.type !== 'sandook:init') return;
  removeEventListener('message', init);
  const { mode, code } = event.data;
  const ports = [...event.ports];

  if (mode === 'logic') {
    const runtime = new Blob([__WORKER_SOURCE__], { type: 'text/javascript' });
    new Worker(URL.createObjectURL(runtime)).postMessage(code, ports);
    return;
  }

  const port = ports[0];
  if (!port) return;
  // Connected before plugin code runs, so the client holds its own reference to the port.
  const sdk = connect(port);
  const root = document.createElement('div');
  const script = document.createElement('script');
  script.textContent = code;
  document.body.append(root, script);
  const loaded = (globalThis as { sandookPlugin?: UiEntry | { default: UiEntry } }).sandookPlugin;
  const entry = loaded && 'default' in loaded ? loaded.default : loaded;
  entry?.mount(root, sdk);
});

parent.postMessage({ type: 'sandook:ready' }, '*');
