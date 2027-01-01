// All connections of this device. It sends local changes to every linked device, and passes on
// what one of them sent to the others.
import type { Channel, Hello } from './messages.js';
import { createDownloads, type FileStatus } from './downloads.js';
import { openSession, type Session, type SessionStatus } from './session.js';
import type { AppChanges, FileStore, RecordRef, SyncStore, Timers } from './store.js';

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
  /** What arrived over the link, after each batch. */
  onChanges?(link: string, changes: AppChanges[]): void;
  /** The other device removed the link. */
  onUnlinked?(link: string): void;
  timers?: Timers;
}

export interface Hub {
  /**
   * A new connection of a link replaces its old one once the other side said hello. It may be
   * with something that is about to leave, such as another tab of this device.
   */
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

export const realTimers: Timers = {
  after(ms, fn) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
};

export function createHub(options: HubOptions): Hub {
  const { store, timers = realTimers } = options;
  const sessions = new Map<string, Session>();
  /** No hello yet. */
  const pending = new Map<Session, string>();
  const pendingOf = (link: string) =>
    [...pending].filter(([, of]) => of === link).map(([session]) => session);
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
      const session: Session = openSession({
        link,
        channel,
        store,
        files: options.files,
        timers,
        hello: options.hello,
        onHello: (hello) => {
          const old = sessions.get(link);
          pending.delete(session);
          sessions.set(link, session);
          old?.close();
          options.onHello?.(link, hello);
          downloads.connected(link);
        },
        onTouched: (touched) => {
          passOn(touched, session);
          downloads.check();
        },
        onChanges: (changes) => options.onChanges?.(link, changes),
        onAvailable: (hash) => downloads.available(link, hash),
        onStatus: (status) => {
          const ended = status.state === 'closed' || status.state === 'failed';
          // A replaced connection says nothing more about the link.
          const current = sessions.get(link);
          if (ended) pending.delete(session);
          if (current && current !== session) return;
          if (ended) sessions.delete(link);
          if (ended && pendingOf(link).length > 0) return;
          options.onStatus?.(link, status);
        },
        onUnlinked: () => options.onUnlinked?.(link),
      });
      pending.set(session, link);
    },
    status: (link) => (sessions.get(link) ?? pendingOf(link)[0])?.status(),
    files: () => downloads.status(),
    compare,
    disconnect(link, reason) {
      for (const session of pendingOf(link)) session.close();
      sessions.get(link)?.close(reason);
    },
    close() {
      unsubscribe();
      downloads.stop();
      stopCompare?.();
      for (const session of [...pending.keys(), ...sessions.values()]) session.close();
    },
  };
}
