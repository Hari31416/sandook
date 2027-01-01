// All connections of this device. It sends local changes to every linked device, and passes on
// what one of them sent to the others.
import type { Channel, Hello } from './messages.js';
import { createDownloads, type FileStatus } from './downloads.js';
import { openSession, type Session, type SessionStatus } from './session.js';
import type { FileStore, RecordRef, SyncStore, Timers } from './store.js';

/** Several changes that only comparing can find lead to one round. */
const COMPARE_DELAY_MS = 300;

export interface HubOptions {
  store: SyncStore;
  files: FileStore;
  /** Asked at each connection, as names change. */
  hello(): Promise<Omit<Hello, 't' | 'protocol'>>;
  onStatus?(link: string, status: SessionStatus): void;
  onFiles?(status: FileStatus): void;
  onHello?(link: string, hello: Hello): void;
  /** The other device removed the link. */
  onUnlinked?(link: string): void;
  timers?: Timers;
}

export interface Hub {
  /** A new connection of a link replaces its old one. */
  connect(link: string, channel: Channel): void;
  /** Undefined when not connected. */
  status(link: string): SessionStatus | undefined;
  /** Content still to come, from any device. */
  files(): FileStatus;
  /** Compares with every device again, such as after an app is no longer paused. */
  compare(): void;
  disconnect(link: string, reason?: 'unlinked'): void;
  close(): void;
}

const realTimers: Timers = {
  after(ms, fn) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
};

export function createHub(options: HubOptions): Hub {
  const { store, timers = realTimers } = options;
  const sessions = new Map<string, Session>();
  let stopCompare: (() => void) | undefined;

  const downloads = createDownloads({
    files: options.files,
    sessions,
    timers,
    onStored: (hash) => {
      for (const session of sessions.values()) session.announce(hash);
    },
    onStatus: () => options.onFiles?.(downloads.status()),
  });

  const passOn = (refs: RecordRef[], from?: Session) => {
    for (const session of sessions.values()) if (session !== from) session.push(refs);
  };
  const compare = () => {
    stopCompare = undefined;
    downloads.check();
    for (const session of sessions.values()) session.compare();
  };
  const unsubscribe = store.subscribe(({ app, collection, ids }) => {
    if (ids.length === 0) stopCompare ??= timers.after(COMPARE_DELAY_MS, compare);
    else passOn(ids.map((id) => ({ app, collection, id })));
  });

  return {
    connect(link, channel) {
      sessions.get(link)?.close();
      const session: Session = openSession({
        link,
        channel,
        store,
        files: options.files,
        timers,
        hello: options.hello,
        onHello: (hello) => {
          options.onHello?.(link, hello);
          downloads.connected(link);
        },
        onTouched: (touched) => {
          passOn(touched, session);
          downloads.check();
        },
        onAvailable: (hash) => downloads.available(link, hash),
        onStatus: (status) => {
          const ended = status.state === 'closed' || status.state === 'failed';
          // A replaced connection says nothing more about the link.
          if (sessions.has(link) && sessions.get(link) !== session) return;
          if (ended) sessions.delete(link);
          options.onStatus?.(link, status);
        },
        onUnlinked: () => options.onUnlinked?.(link),
      });
      sessions.set(link, session);
    },
    status: (link) => sessions.get(link)?.status(),
    files: () => downloads.status(),
    compare,
    disconnect: (link, reason) => sessions.get(link)?.close(reason),
    close() {
      unsubscribe();
      downloads.stop();
      stopCompare?.();
      for (const session of [...sessions.values()]) session.close();
    },
  };
}
