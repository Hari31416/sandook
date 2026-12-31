// The app's server, a plugin author's server and the attacker's, all on this machine.
import { createSocket } from 'node:dgram';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { createServer as createTcp, type AddressInfo, type Socket } from 'node:net';
import {
  buildFrameFiles,
  bundle,
  type FrameFiles,
} from '../../packages/core/src/plugins/frame/build.js';
import { hostHeaders } from '../../packages/core/src/plugins/headers.js';

const listen = (server: Server, host: string) =>
  new Promise<number>((resolve) =>
    server.listen(0, host, () => resolve((server.address() as AddressInfo).port)),
  );

const close = (server: Server) => () => {
  server.closeAllConnections();
  server.close();
};

let built: Promise<[string, FrameFiles]> | undefined;

const buildAll = () =>
  Promise.all([
    bundle(decodeURIComponent(new URL('./harness.ts', import.meta.url).pathname)),
    buildFrameFiles(),
  ]);

/** Enough of a shell's service worker to start the host page with no server. */
const SERVICE_WORKER = `
const SHELL = ["/?keep", "/harness.js"];
addEventListener("install", (event) => event.waitUntil(caches.open("shell").then((c) => c.addAll(SHELL))));
addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("fetch", (event) => {
  event.respondWith(caches.match(event.request).then((kept) => kept ?? fetch(event.request)));
});
`;

export interface Page {
  headers: Record<string, string>;
  body: string;
}

export type Role = 'host' | 'frame' | 'probe' | 'control' | 'target' | 'other';

export interface AppServer {
  origin: string;
  /** The hashed URL of the frame document on this server. */
  frameUrl: string;
  /** Paths asked for, with their query. */
  requests: string[];
  /** Paths asked for by an iframe's own navigation. */
  framed: string[];
  close(): void;
}

/**
 * Serves the harness page, the frame and the probes. `tamper` lets a test break the deployment:
 * change a page's headers, or return undefined for a 404. `framed` is true when an iframe is asking,
 * false for the host's own `fetch`.
 */
export async function appServer(
  options: {
    address?: 'localhost' | '127.0.0.1';
    /** The frame is on another server, so the host page has to name it. */
    frameUrl?: string;
    tamper?: (role: Role, page: Page, framed: boolean) => Page | undefined;
  } = {},
): Promise<AppServer> {
  const address = options.address ?? 'localhost';
  const [harness, frame] = await (built ??= buildAll());
  const requests: string[] = [];
  const framed: string[] = [];
  let origin = '';
  const roles = ['frame', 'probe', 'control', 'target'] as const;
  // `buildFrameFiles` lists them in this order, the frame first.
  const served = new Map<string, [Role, Page]>(
    frame.files.map((file, i) => [file.path, [roles[i] ?? 'other', file]]),
  );
  const document = served.get(frame.framePath)?.[1];

  function route(url: URL): [Role, Page] | undefined {
    const html = { 'Content-Type': 'text/html; charset=utf-8' };
    switch (url.pathname) {
      case '/': {
        const body =
          '<!doctype html><meta charset="utf-8"><body><script src="/harness.js"></script>';
        // "open" is the control: a host page that restricts nothing.
        const headers = url.searchParams.has('open') ? {} : hostHeaders(options.frameUrl);
        return ['host', { headers: { ...html, ...headers }, body }];
      }
      case '/harness.js':
        return ['other', { headers: { 'Content-Type': 'text/javascript' }, body: harness }];
      case '/sw.js':
        return ['other', { headers: { 'Content-Type': 'text/javascript' }, body: SERVICE_WORKER }];
      case `/bare${frame.framePath}`:
        return ['other', { headers: html, body: document?.body ?? '' }];
      default:
        return served.get(url.pathname);
    }
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    const fromFrame = request.headers['sec-fetch-dest'] === 'iframe';
    requests.push(url.pathname + url.search);
    if (fromFrame) framed.push(url.pathname);
    const found = route(url);
    let page = found?.[1];
    if (found && options.tamper) page = options.tamper(found[0], found[1], fromFrame);
    if (!page) return void response.writeHead(404).end();
    response.writeHead(200, { 'Cache-Control': 'no-store', ...page.headers }).end(page.body);
  });
  origin = `http://${address}:${await listen(server, address)}`;
  return { origin, frameUrl: origin + frame.framePath, requests, framed, close: close(server) };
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
