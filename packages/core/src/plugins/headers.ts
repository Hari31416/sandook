// Response headers and served paths. The dev server, the tests and the deployment configuration all
// read them from here. No imports, so any build script can load it.

/** Served next to each other. `probe` and `control` are resolved against the frame's URL. */
export const FRAME_PATH = '/frame.html';
export const PROBE_PATH = '/sandook-probe.html';
export const PROBE_CONTROL_PATH = '/sandook-probe-control.html';
/** Served by the app's own origin, even when the frame is on another site. */
export const PROBE_TARGET_PATH = '/sandook-probe-target';

export const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'",
  'worker-src blob:',
  'connect-src blob: data:',
  'img-src blob: data:',
  'media-src blob:',
  'font-src blob: data:',
  "style-src 'unsafe-inline'",
  "form-action 'none'",
  "base-uri 'none'",
  // Keeps the origin opaque even if someone opens the document outside the iframe.
  'sandbox allow-scripts',
].join('; ');

const DOCUMENT = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff',
} as const;

export const FRAME_HEADERS: Record<string, string> = {
  ...DOCUMENT,
  'Content-Security-Policy': FRAME_CSP,
  'Connection-Allowlist': '()',
};

/** No CSP, so only the header under test can stop its request. */
export const PROBE_HEADERS: Record<string, string> = { ...DOCUMENT, 'Connection-Allowlist': '()' };

export const PROBE_CONTROL_HEADERS: Record<string, string> = { ...DOCUMENT };

export const PROBE_TARGET_HEADERS: Record<string, string> = {
  'Content-Type': 'text/plain',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

/** For the host page. `frameUrl` is the absolute URL of the frame document. */
export function hostHeaders(frameUrl: string): Record<string, string> {
  const probes = [PROBE_PATH, PROBE_CONTROL_PATH].map(
    (path) => new URL(path.slice(1), frameUrl).href,
  );
  const frames = [frameUrl, ...probes];
  return {
    'Content-Security-Policy': `frame-src ${frames.join(' ')}`,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  };
}
