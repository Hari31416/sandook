// First, so that IndexedDB exists before Dexie looks for it.
import { openStore } from './helpers.js';
import {
  createHub,
  type FileStore,
  type Hub,
  type Message,
  type SessionStatus,
} from '@sandook/sync';
import { memoryChannels } from '@sandook/sync/testing';
import { afterEach, vi } from 'vitest';
import type { RecordStore } from '../src/store.js';

export interface Peer {
  name: string;
  store: RecordStore;
  hub: Hub;
  /** The last status of each link, also after it ended. */
  links: Map<string, SessionStatus>;
}

const open: Hub[] = [];
afterEach(() => open.splice(0).forEach((hub) => hub.close()));

/** For tests without files. */
export const noFiles: FileStore = {
  wanted: async () => [],
  open: async () => undefined,
  write: async () => {},
  finish: async () => false,
  interrupt: async () => {},
  saved: async () => 0,
  discard: async () => {},
};

export async function peer(
  name: string,
  store?: RecordStore,
  files: FileStore = noFiles,
): Promise<Peer> {
  const own = store ?? (await openStore());
  const device = await own.deviceId();
  const links = new Map<string, SessionStatus>();
  const hub = createHub({
    store: own.sync,
    files,
    hello: async () => ({ device, name, apps: {} }),
    onStatus: (link, status) => void links.set(link, status),
  });
  open.push(hub);
  return { name, store: own, hub, links };
}

/** One link between two devices, and what has crossed it. */
export function wire(
  a: Peer,
  b: Peer,
  deliver?: (fn: () => void) => void,
  onSend?: (message: Message) => void,
) {
  const link = [a.name, b.name].sort().join('-');
  const log: Message[] = [];
  const [left, right] = memoryChannels({
    ...(deliver && { deliver }),
    onSend: (message) => {
      log.push(message);
      onSend?.(message);
    },
  });
  a.hub.connect(link, left);
  b.hub.connect(link, right);
  const states = () => log.flatMap((message) => (message.t === 'states' ? message.states : []));
  return { link, log, states, drop: () => left.close() };
}

/** Until every connected link says it is up to date, and stays so. */
export async function settled(peers: Peer[], timeout = 15_000): Promise<void> {
  let quiet = 0;
  await vi.waitFor(
    () => {
      const all = peers.flatMap(({ links }) => [...links.values()]);
      const busy = all.filter(({ state }) => state !== 'up-to-date' && state !== 'closed');
      quiet = busy.length === 0 ? quiet + 1 : 0;
      if (quiet < 3) throw new Error(`not settled: ${JSON.stringify(busy)}`);
    },
    { timeout, interval: 10 },
  );
}
