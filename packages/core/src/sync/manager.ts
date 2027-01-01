// `Core['sync']`. Every tab can make and remove links. One of them, which holds a Web Lock, is
// connected to the other devices and tells the rest how that goes.
import { SdkError } from '@sandook/sdk';
import {
  acceptPairing,
  CODE_LIFETIME_MS,
  createConnector,
  newCode,
  offerPairing,
  PairingError,
  readCode,
  realTimers,
  type ConnectionStatus,
  type Connector,
  type FileStatus,
  type FileStore,
  type Link,
  type Network,
  type PairingProblem,
  type Timers,
} from '@sandook/sync';
import type { Core, CoreTopic, LinkInfo } from '../core.js';
import { guard } from '../errors.js';
import type { RecordStore } from '../store.js';
import { createLinks, type StoredLink } from './links.js';
import { readNetwork } from './network-options.js';

/** Progress comes in bursts. */
const REPORT_MS = 100;
const MAX_NAME = 100;

export interface SyncManagerOptions {
  store: RecordStore;
  files: FileStore;
  locks: LockManager;
  /** Names the lock and the tab channel. */
  name: string;
  /** Called when the first link is made or used. */
  network(): Promise<Network>;
  /** Until the user gives a name. */
  deviceName: string;
  /** In this tab. */
  emit(...topics: CoreTopic[]): void;
  persist(): Promise<unknown>;
  timers?: Timers;
  now?: () => number;
}

export interface SyncManager {
  core: Omit<Core['sync'], 'exportFile'>;
  /** Keeps data that was cleared on this device from coming back. */
  pauseIfLinked(app: string): Promise<void>;
  /** Names of apps that other devices have. */
  appNames(): Promise<Map<string, string>>;
  /** For changes that other tabs do not hear about otherwise. */
  emitInAllTabs(...topics: CoreTopic[]): void;
  close(): void;
}

interface Live {
  links: Record<string, ConnectionStatus>;
  files: FileStatus;
}

type TabMessage =
  | { t: 'live'; live: Live }
  | { t: 'topics'; topics: CoreTopic[] }
  /** For the tab that is connected. */
  | { t: 'ask' | 'refresh' | 'compare' }
  | { t: 'unlink'; id: string };

const NOTHING: Live = { links: {}, files: { waiting: 0, bytes: 0, broken: 0 } };
const OFFLINE: ConnectionStatus = { state: 'offline', waiting: 0, skipped: 0 };

const messages: Record<Exclude<PairingProblem, 'cancelled'>, string> = {
  refused: 'The other device refused the link.',
  expired:
    'Could not find a device with this code. A code works only once and expires after 10 minutes.',
  'second-device':
    'Another device used the same code, so nothing was linked. Please create a new code.',
  'same-device':
    'These two browsers cannot sync, since one profile is a copy of the other and both have the same device ID.',
  'update-here': 'The other device has a newer version of Sandook. Reload this page to update.',
  'update-there':
    'The other device has an older version of Sandook. Reload Sandook there to update it.',
  relays: 'Could not reach any relay. Check your network and the relay addresses.',
  blocked:
    'The devices found each other but could not connect. Try putting both on the same Wi-Fi, or use a TURN server or a sync file.',
  lost: 'The connection was lost before the devices were linked. Please try again.',
};

function pairingError(error: unknown): unknown {
  if (!(error instanceof PairingError)) return error;
  if (error.problem === 'cancelled') return new SdkError('cancelled');
  return new SdkError('denied', messages[error.problem]);
}

export function createSyncManager(options: SyncManagerOptions): SyncManager {
  const { store, name, emit, timers = realTimers, now = Date.now } = options;
  const links = createLinks(store.db);
  const tabs = new BroadcastChannel(`${name}:sync`);
  const closing = new AbortController();

  let live = NOTHING;
  /** Only in the tab that holds the lock. */
  let leading = false;
  let connector: Connector | undefined;
  /** Links connected again, over which nothing has arrived since. */
  const fresh = new Set<string>();
  let refreshing = Promise.resolve();
  let stopReport: (() => void) | undefined;

  const post = (message: TabMessage) => {
    if (!closing.signal.aborted) tabs.postMessage(message);
  };
  const emitInAllTabs = (...topics: CoreTopic[]) => {
    emit(...topics);
    post({ t: 'topics', topics });
  };
  const logged = (work: Promise<unknown>) => {
    work.catch((error: unknown) => {
      if (!closing.signal.aborted) console.error(error);
    });
  };

  function report() {
    stopReport ??= timers.after(REPORT_MS, () => {
      stopReport = undefined;
      emit('sync');
      post({ t: 'live', live });
    });
  }

  const ownName = async () =>
    (await store.deviceName(await store.deviceId())) ?? options.deviceName;
  const self = async () => ({ device: await store.deviceId(), name: await ownName() });
  /** So that other devices can show it. */
  async function saveOwnName(): Promise<void> {
    if ((await store.deviceName(await store.deviceId())) === undefined) {
      await store.setDeviceName(options.deviceName);
    }
  }

  async function forget(id: string): Promise<void> {
    await links.remove(id);
    await store.sync.forgetPairs(id);
  }

  function connect(): Connector {
    return createConnector({
      store: store.sync,
      files: options.files,
      network: options.network,
      timers,
      hello: async () => ({
        ...(await self()),
        apps: Object.fromEntries(store.installed().map((app) => [app.app, app.name])),
      }),
      onStatus(id, status) {
        const before = live.links[id]?.state;
        live = { ...live, links: { ...live.links, [id]: status } };
        report();
        if (status.state === 'up-to-date' && before !== 'up-to-date') {
          logged(links.update(id, { lastSynced: now() }).then(report));
        }
      },
      onFiles(files) {
        live = { ...live, files };
        report();
      },
      onChanges(id, changes) {
        // While up to date, a batch does not change the state, so it says when the sync was.
        const synced = live.links[id]?.state === 'up-to-date';
        const at = now();
        logged(
          links
            .receive(id, changes, at, fresh.delete(id))
            .then(() => (synced ? links.update(id, { lastSynced: at }) : undefined))
            .then(report),
        );
      },
      onHello(id, hello) {
        fresh.add(id);
        logged(
          Promise.all([
            links.update(id, { device: hello.device, name: hello.name }),
            links.saveNames(hello.apps),
          ]).then(() => emitInAllTabs('sync', 'storage')),
        );
      },
      onUnlinked(id) {
        logged(forget(id).then(changed));
      },
    });
  }

  /** In the tab that is connected: follows what is stored. */
  function refresh(): void {
    if (!leading) return;
    refreshing = refreshing
      .then(async () => {
        const wanted = (await links.enabled()) ? await links.list() : [];
        if (!leading || (wanted.length === 0 && !connector)) return;
        if (wanted.length > 0) await saveOwnName();
        connector ??= connect();
        connector.set(wanted);
        live = {
          files: wanted.length > 0 ? connector.files() : NOTHING.files,
          links: Object.fromEntries(wanted.map(({ id }) => [id, connector?.status(id) ?? OFFLINE])),
        };
        report();
      })
      .catch((error: unknown) => {
        if (!closing.signal.aborted) console.error(error);
      });
  }

  /** After links were made or removed, or sync was turned on or off. */
  function changed(): void {
    refresh();
    post({ t: 'refresh' });
    emitInAllTabs('sync');
  }
  function compare(): void {
    connector?.compare();
    post({ t: 'compare' });
  }

  tabs.onmessage = ({ data }: MessageEvent<TabMessage>) => {
    if (data.t === 'topics') emit(...data.topics);
    else if (data.t === 'live') {
      live = data.live;
      emit('sync');
    } else if (!leading) return;
    else if (data.t === 'ask') report();
    else if (data.t === 'refresh') refresh();
    else if (data.t === 'compare') connector?.compare();
    else if (data.t === 'unlink') connector?.unlink(data.id);
  };

  void options.locks
    .request(`${name}:sync`, { signal: closing.signal }, async () => {
      leading = true;
      live = NOTHING;
      refresh();
      await new Promise<void>((resolve) =>
        closing.signal.addEventListener('abort', () => resolve()),
      );
    })
    .catch((error: unknown) => {
      if (!closing.signal.aborted) console.error(error);
    });
  post({ t: 'ask' });

  const online = () => connector?.retryNow();
  globalThis.addEventListener?.('online', online);

  async function save(link: Link): Promise<void> {
    const old = await guard(() => links.add(link));
    for (const { id } of old) await store.sync.forgetPairs(id);
    await saveOwnName();
    changed();
    // Asked once the user has something to lose on two devices. They may refuse.
    void options.persist().catch(() => undefined);
  }

  const info = (
    { id, name: other, lastSynced, received }: StoredLink,
    names?: ReadonlyMap<string, string>,
  ): LinkInfo => ({
    id,
    name: other,
    ...(lastSynced !== undefined && { lastSynced }),
    ...(received && {
      received: {
        at: received.at,
        apps: received.apps.map((each) => ({ ...each, name: names?.get(each.app) ?? each.app })),
      },
    }),
  });
  const pairing = async (
    code: string,
    network: ReturnType<typeof readNetwork>,
    signal: AbortSignal,
  ) => ({
    ...network,
    code,
    signal,
    self: await self(),
    network: await options.network(),
    timers,
    save,
  });

  return {
    core: {
      status: () =>
        guard(async () => {
          const [stored, enabled, paused, device, theirs] = await Promise.all([
            links.list(),
            links.enabled(),
            store.sync.paused(),
            self(),
            links.names(),
          ]);
          const names = new Map([
            ...theirs,
            ...store.installed().map((app): [string, string] => [app.app, app.name]),
          ]);
          const on = enabled && stored.length > 0;
          return {
            enabled,
            device: { id: device.device, name: device.name },
            paused,
            links: stored.map((link) => ({
              ...info(link, names),
              ...((on && live.links[link.id]) || OFFLINE),
            })),
            files: on ? live.files : NOTHING.files,
          };
        }),
      setEnabled: async (enabled) => {
        await guard(() => links.setEnabled(enabled));
        changed();
      },
      setDeviceName: async (text) => {
        const wanted = text.trim();
        if (!wanted || wanted.length > MAX_NAME) {
          throw new SdkError('invalid', `A name has 1 to ${MAX_NAME} characters.`);
        }
        await store.setDeviceName(wanted);
        emitInAllTabs('sync');
      },
      setPaused: async (app, paused) => {
        await store.sync.setPaused(app, paused);
        compare();
        emitInAllTabs('sync');
      },

      offerLink: async ({ network, signal, confirm }) => {
        const code = newCode();
        const servers = readNetwork(network);
        const expiresAt = now() + CODE_LIFETIME_MS;
        const ready = await pairing(code, servers, signal);
        const done = offerPairing({ ...ready, confirm }).then(
          (link) => info(link),
          (error: unknown) => {
            throw pairingError(error);
          },
        );
        // The caller may not be listening yet.
        done.catch(() => undefined);
        return { code, expiresAt, done };
      },
      acceptLink: async (text, { network, signal }) => {
        const code = readCode(text);
        if (!code) {
          throw new SdkError('invalid', 'A code has 16 letters and digits.');
        }
        try {
          return info(await acceptPairing(await pairing(code, readNetwork(network), signal)));
        } catch (error) {
          throw pairingError(error);
        }
      },
      unlink: async (id) => {
        await guard(() => forget(id));
        connector?.unlink(id);
        post({ t: 'unlink', id });
        changed();
      },
    },

    async pauseIfLinked(app) {
      if ((await guard(links.list)).length === 0) return;
      await store.sync.setPaused(app, true);
      emitInAllTabs('sync');
    },
    appNames: () => guard(links.names),
    emitInAllTabs,
    close() {
      leading = false;
      closing.abort();
      stopReport?.();
      connector?.close();
      connector = undefined;
      globalThis.removeEventListener?.('online', online);
      tabs.close();
    },
  };
}
