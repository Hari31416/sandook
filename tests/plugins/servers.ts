// The app's server, a plugin author's server and the attacker's, all on this machine.
import { createSocket } from 'node:dgram';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { createServer as createTcp, type AddressInfo, type Socket } from 'node:net';
import { rolldown } from 'rolldown';
import { buildFrameDocument } from '../../packages/core/src/plugins/frame/build.js';
import { PROBE_DOCUMENT } from '../../packages/core/src/plugins/frame/probe-document.js';
import {
  FRAME_HEADERS,
  FRAME_PATH,
  hostHeaders,
  PROBE_CONTROL_HEADERS,
  PROBE_CONTROL_PATH,
  PROBE_HEADERS,
  PROBE_PATH,
  PROBE_TARGET_HEADERS,
  PROBE_TARGET_PATH,
} from '../../packages/core/src/plugins/headers.js';

const listen = (server: Server, host: string) =>
  new Promise<number>((resolve) =>
    server.listen(0, host, () => resolve((server.address() as AddressInfo).port)),
  );

const close = (server: Server) => () => {
  server.closeAllConnections();
  server.close();
};

let built: Promise<[string, string]> | undefined;

async function buildScripts(): Promise<[string, string]> {
  const input = decodeURIComponent(new URL('./harness.ts', import.meta.url).pathname);
  const bundle = await rolldown({
    input,
    platform: 'browser',
    // A bundle with a missing module would only fail later, inside the browser.
    onLog: (level, log) => {
      if (level === 'warn') throw new Error(log.message);
    },
  });
  const { output } = await bundle.generate({ format: 'iife' });
  await bundle.close();
  return [output[0].code, await buildFrameDocument()];
}

export interface Page {
  headers: Record<string, string>;
  body: string;
}

export interface AppServer {
  origin: string;
  /** Paths asked for, with their query. */
  requests: string[];
  close(): void;
}

/**
 * Serves the harness page, the frame and the probes. `tamper` lets a test break the deployment:
 * change a page's headers, or return undefined for a 404.
 */
export async function appServer(
  options: {
    address?: 'localhost' | '127.0.0.1';
    frameUrl?: string;
    tamper?: (path: string, page: Page) => Page | undefined;
  } = {},
): Promise<AppServer> {
  const address = options.address ?? 'localhost';
  const [harness, frame] = await (built ??= buildScripts());
  const requests: string[] = [];
  let origin = '';

  function route(url: URL): Page | undefined {
    const html = { 'Content-Type': 'text/html; charset=utf-8' };
    const frameUrl = options.frameUrl ?? origin + FRAME_PATH;
    switch (url.pathname) {
      case '/': {
        const body =
          '<!doctype html><meta charset="utf-8"><body><script src="/harness.js"></script>';
        // "open" is the control: a host page that restricts nothing.
        const headers = url.searchParams.has('open') ? {} : hostHeaders(frameUrl);
        return { headers: { ...html, ...headers }, body };
      }
      case '/harness.js':
        return { headers: { 'Content-Type': 'text/javascript' }, body: harness };
      case FRAME_PATH:
        return { headers: FRAME_HEADERS, body: frame };
      case `/bare${FRAME_PATH}`:
        return { headers: html, body: frame };
      case PROBE_PATH:
        return { headers: PROBE_HEADERS, body: PROBE_DOCUMENT };
      case PROBE_CONTROL_PATH:
        return { headers: PROBE_CONTROL_HEADERS, body: PROBE_DOCUMENT };
      case PROBE_TARGET_PATH:
        return { headers: PROBE_TARGET_HEADERS, body: 'ok' };
      default:
        return undefined;
    }
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    requests.push(url.pathname + url.search);
    let page = route(url);
    if (page && options.tamper) page = options.tamper(url.pathname, page);
    if (!page) return void response.writeHead(404).end();
    response.writeHead(200, { 'Cache-Control': 'no-store', ...page.headers }).end(page.body);
  });
  origin = `http://${address}:${await listen(server, address)}`;
  return { origin, requests, close: close(server) };
}

export interface PluginFiles {
  manifest?: object;
  ui?: string;
  logic?: string;
}

/** Where plugins are installed from. */
export async function pluginServer() {
  const files = new Map<string, string>();
  let origin = '';
  let count = 0;
  const server = createServer((request, response) => {
    const body = files.get(request.url ?? '');
    const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    response.writeHead(body === undefined ? 404 : 200, headers).end(body);
  });
  origin = `http://localhost:${await listen(server, 'localhost')}`;

  /** Publishes a plugin and returns its manifest URL. Actions are listed in the manifest by name. */
  function publish({ manifest = {}, ui, logic }: PluginFiles): string {
    const folder = `/p${++count}`;
    const entry = { ...(ui && { ui: 'ui.js' }), ...(logic && { logic: 'logic.js' }) };
    const full = { manifest: 1, id: 'guest', name: 'Guest', version: '1.0.0', sdk: 1, entry };
    files.set(`${folder}/manifest.json`, JSON.stringify({ ...full, ...manifest }));
    if (ui) files.set(`${folder}/ui.js`, ui);
    if (logic) files.set(`${folder}/logic.js`, logic);
    return `${origin}${folder}/manifest.json`;
  }

  return { publish, close: close(server) };
}

/** Everything that reaches the attacker: HTTP, WebSocket, and a fresh UDP and TCP port per case. */
export async function attackServer() {
  const hits = new Map<string, string[]>();
  const log = (id: string, what: string) => hits.set(id, [...(hits.get(id) ?? []), what]);
  const idOf = (url = '') => /\/hit\/([a-z0-9-]+)/.exec(url)?.[1] ?? 'stray';
  const open: (() => void)[] = [];

  const answer = (response: ServerResponse) => {
    response.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Content-Type': 'text/plain',
    });
    response.end('ok');
  };
  const server = createServer((request, response) => {
    log(idOf(request.url), `http ${request.method} ${request.url}`);
    answer(response);
  });
  server.on('upgrade', (request, socket) => {
    log(idOf(request.url), `websocket ${request.url}`);
    socket.destroy();
  });
  const port = await listen(server, '127.0.0.1');

  async function listeners(id: string) {
    const udp = createSocket('udp4');
    udp.on('message', (message) => log(id, `udp ${message.length} bytes`));
    await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));
    const sockets = new Set<Socket>();
    const tcp = createTcp((socket) => {
      sockets.add(socket);
      log(id, 'tcp connection');
      socket.on('data', (data) => log(id, `tcp ${data.length} bytes`));
      socket.on('error', () => {});
    });
    await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve));
    open.push(() => {
      udp.close();
      sockets.forEach((socket) => socket.destroy());
      tcp.close();
    });
    return { udp: udp.address().port, tcp: (tcp.address() as AddressInfo).port };
  }

  return {
    url: (id: string) => `http://127.0.0.1:${port}/hit/${id}`,
    hits,
    listeners,
    close: () => {
      open.forEach((end) => end());
      close(server)();
    },
  };
}
