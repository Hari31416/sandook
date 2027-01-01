// Keeps a room open for every link, and hands the devices that enter to the hub.
import { derive } from './codes.js';
import type { FileStatus } from './downloads.js';
import { createHub, type HubOptions } from './hub.js';
import type { Network, NetworkProblem, Room } from './network.js';
import type { Link } from './pairing.js';
import type { FailReason, SessionStatus } from './session.js';
import type { Timers } from './store.js';

/** After a failure, doubled each time up to the limit. */
const RETRY_MS = 10_000;
const MAX_RETRY_MS = 10 * 60_000;
/** For a last message, such as the one that says the link is gone. */
const LEAVE_MS = 500;

export interface ConnectionStatus {
  state: 'offline' | 'connecting' | 'comparing' | 'sending' | 'up-to-date' | 'failed';
  reason?: FailReason | NetworkProblem;
  waiting: number;
  skipped: number;
}

export interface ConnectorOptions extends Omit<HubOptions, 'onStatus' | 'timers'> {
  /** Called when the first link needs it. */
  network(): Promise<Network>;
  timers: Timers;
  onStatus(link: string, status: ConnectionStatus): void;
}

export interface Connector {
  /** Connects new links and disconnects those that are gone. */
  set(links: Link[]): void;
  status(link: string): ConnectionStatus;
  files(): FileStatus;
  compare(): void;
  /** Disconnects a link that is gone for good, and tells the other device if it is there. */
  unlink(link: string): void;
  /** Does not wait for the next try, such as when the network is back. */
  retryNow(): void;
  close(): void;
}

interface Entry {
  link: Link;
  room?: Room | undefined;
  stopRetry?: (() => void) | undefined;
  failures: number;
  status: ConnectionStatus;
}

const OFFLINE: ConnectionStatus = { state: 'offline', waiting: 0, skipped: 0 };

export function createConnector(options: ConnectorOptions): Connector {
  const { timers } = options;
  const entries = new Map<string, Entry>();
  /** A room cannot be joined again before it was left. */
  const leaving = new Map<string, Promise<void>>();

  const report = (entry: Entry, status: ConnectionStatus) => {
    entry.status = status;
    if (entries.get(entry.link.id) === entry) options.onStatus(entry.link.id, status);
  };

  const hub = createHub({
    ...options,
    onStatus(id, status: SessionStatus) {
      const entry = entries.get(id);
      if (!entry) return;
      const { state, ...rest } = status;
      // The other device left. Its room stays open for its return.
      if (state === 'closed') return report(entry, OFFLINE);
      if (state === 'up-to-date') entry.failures = 0;
      report(entry, { state, ...rest });
      if (state === 'failed') retry(entry, status.reason);
    },
  });

  function leave(entry: Entry): void {
    const { room } = entry;
    entry.room = undefined;
    if (!room) return;
    const { id } = entry.link;
    const left = new Promise<void>((resolve) => timers.after(LEAVE_MS, resolve))
      .then(() => room.leave())
      .catch((error: unknown) => console.error(error))
      .then(() => {
        if (leaving.get(id) === left) leaving.delete(id);
      });
    leaving.set(id, left);
  }

  /** Leaving the room is what tells the other device that this connection is over. */
  function retry(entry: Entry, reason?: ConnectionStatus['reason']): void {
    leave(entry);
    // These do not pass by themselves.
    const lasting = reason && ['quota', 'same-device', 'update-here', 'update-there'];
    const delay = lasting?.includes(reason as string)
      ? MAX_RETRY_MS
      : Math.min(RETRY_MS * 2 ** entry.failures++, MAX_RETRY_MS);
    entry.stopRetry?.();
    entry.stopRetry = timers.after(delay, () => {
      entry.stopRetry = undefined;
      void join(entry);
    });
  }

  async function join(entry: Entry): Promise<void> {
    const { link } = entry;
    const current = () => entries.get(link.id) === entry;
    try {
      const [network, { room, password }] = await Promise.all([
        options.network(),
        derive('link', link.key),
        leaving.get(link.id),
      ]);
      if (!current() || entry.room) return;
      const { relays, iceServers } = link;
      entry.room = network.join({ room, password, relays, iceServers });
      entry.room.onPeer((channel) => {
        if (current()) hub.connect(link.id, channel);
      });
      entry.room.onProblem((reason) => {
        if (!current() || hub.status(link.id)) return;
        report(entry, { ...OFFLINE, reason });
        // Trystero does not try the relays again. A device it could not reach may come back.
        if (reason === 'relays') retry(entry);
      });
    } catch (error) {
      if (!current()) return;
      console.error(error);
      report(entry, { ...OFFLINE, reason: 'relays' });
      retry(entry);
    }
  }

  function remove(entry: Entry, reason?: 'unlinked'): void {
    entries.delete(entry.link.id);
    entry.stopRetry?.();
    hub.disconnect(entry.link.id, reason);
    leave(entry);
  }

  return {
    set(links) {
      const wanted = new Set(links.map(({ id }) => id));
      for (const [id, entry] of entries) if (!wanted.has(id)) remove(entry);
      for (const link of links) {
        if (entries.has(link.id)) continue;
        const entry: Entry = { link, failures: 0, status: OFFLINE };
        entries.set(link.id, entry);
        void join(entry);
      }
    },
    status: (id) => entries.get(id)?.status ?? OFFLINE,
    files: () => hub.files(),
    compare: () => hub.compare(),
    unlink(id) {
      const entry = entries.get(id);
      if (entry) remove(entry, 'unlinked');
    },
    retryNow() {
      for (const entry of entries.values()) {
        if (!entry.stopRetry) continue;
        entry.stopRetry();
        entry.stopRetry = undefined;
        void join(entry);
      }
    },
    close() {
      for (const entry of [...entries.values()]) remove(entry);
      hub.close();
    },
  };
}
