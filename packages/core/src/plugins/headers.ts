// Response headers and served paths. The dev server, the tests and the deployment configuration all
// read them from here. No imports, so any build script can load it.

// The build appends a content hash to the three documents, so they can be cached for good. They have
// no ".html", which static hosts such as Cloudflare redirect away from.
export const FRAME_PATH = '/sandook-frame';
export const PROBE_PATH = '/sandook-probe';
export const PROBE_CONTROL_PATH = '/sandook-probe-control';
/** Served by the app's own origin, even when the frame is on another site. */
export const PROBE_TARGET_PATH = '/sandook-probe-target';

/** The probes are served beside the frame and share its hash. */
export function probeUrls(frameUrl: string): { probe: string; control: string } {
  const beside = (path: string) => {
    const url = new URL(frameUrl);
    url.pathname = url.pathname.replace(/sandook-frame(?=[^/]*$)/, path.slice(1));
    return url.href;
  };
  return { probe: beside(PROBE_PATH), control: beside(PROBE_CONTROL_PATH) };
}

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
  // The HTTP cache is what serves them offline. A service worker never sees a sandboxed frame.
  'Cache-Control': 'public, max-age=31536000, immutable, no-transform',
} as const;

export const FRAME_HEADERS: Record<string, string> = {
  ...DOCUMENT,
  'Content-Security-Policy': FRAME_CSP,
  'Connection-Allowlist': '()',
  // The host reads these headers to check them, also when the frame is on another site.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Content-Security-Policy, Connection-Allowlist',
};

/** No CSP, so only the header under test can stop its request. */
export const PROBE_HEADERS: Record<string, string> = { ...DOCUMENT, 'Connection-Allowlist': '()' };

export const PROBE_CONTROL_HEADERS: Record<string, string> = { ...DOCUMENT };

export const PROBE_TARGET_HEADERS: Record<string, string> = {
  'Content-Type': 'text/plain',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

/**
 * For the host page. A static build does not know its own origin, so without a `frameUrl` on another
 * site the frames are limited to `'self'`.
 */
export function hostHeaders(frameUrl?: string): Record<string, string> {
  const frames = frameUrl ? [frameUrl, ...Object.values(probeUrls(frameUrl))].join(' ') : "'self'";
  return {
    // Cloudflare's default, and `no-transform`: without it Cloudflare can add an analytics script.
    'Cache-Control': 'public, max-age=0, must-revalidate, no-transform',
    'Content-Security-Policy': `frame-src ${frames}`,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  };
}
