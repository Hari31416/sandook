// Runs inside the sandboxed frame, inlined into the frame document.
//
// Bundle format of a plugin entry: one classic script that leaves its `UiEntry` or `LogicEntry` in
// the global `sandookPlugin`, directly or as `default`. That is what a Vite or Rollup library build
// with `formats: ['iife']` and `name: 'sandookPlugin'` produces. Module scripts and module workers
// do not load in an opaque origin, so entries cannot import other files.
import type { UiEntry } from '@sandook/sdk';
import { connect } from '@sandook/sdk/client';
import type { FrameInit, FrameReady } from './messages.js';

/** An unprotected document shows a candidate within a few milliseconds. */
const WEBRTC_WAIT_MS = 300;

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

// The host's own checks cannot see which headers this very document arrived with, which may be from
// the cache. So it tries itself out, before any plugin code is here.

function policy(): Promise<string | null> {
  return new Promise((resolve) => {
    addEventListener('securitypolicyviolation', (event) => resolve(event.originalPolicy), {
      once: true,
    });
    setTimeout(() => resolve(null), WEBRTC_WAIT_MS);
    // Refused by `connect-src`, which names the policy.
    fetch('https://sandook.invalid/').catch(() => {});
  });
}

/** CSP does not cover WebRTC. With the header, no candidate is found and gathering never ends. */
async function webrtcSealed(): Promise<boolean> {
  // Connects to nothing: this checks that a plugin could not.
  // eslint-disable-next-line no-restricted-globals
  const connection = new RTCPeerConnection();
  try {
    let candidate = false;
    const gathered = new Promise<void>((resolve) => {
      connection.onicecandidate = () => {
        candidate = true;
        resolve();
      };
      setTimeout(resolve, WEBRTC_WAIT_MS);
    });
    connection.createDataChannel('');
    await connection.setLocalDescription(await connection.createOffer());
    await gathered;
    return !candidate && connection.iceGatheringState !== 'complete';
  } finally {
    connection.close();
  }
}

void Promise.all([policy(), webrtcSealed().catch(() => false)]).then(([csp, sealed]) =>
  parent.postMessage({ type: 'sandook:ready', csp, sealed } satisfies FrameReady, '*'),
);
