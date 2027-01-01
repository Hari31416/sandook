// All connections of this device. It sends local changes to every linked device, and passes on
// what one of them sent to the others.
import type { Channel, Hello } from './messages.js';
import { openSession, type Session, type SessionStatus } from './session.js';
import type { RecordRef, SyncStore, Timers } from './store.js';

/** Several changes that only comparing can find lead to one round. */
const COMPARE_DELAY_MS = 300;

export interface HubOptions {
  store: SyncStore;
  /** Asked at each connection, as names change. */
  hello(): Promise<Omit<Hello, 't' | 'protocol'>>;
  onStatus?(link: string, status: SessionStatus): void;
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

  const passOn = (refs: RecordRef[], from?: Session) => {
    for (const session of sessions.values()) if (session !== from) session.push(refs);
  };
  const compare = () => {
    stopCompare = undefined;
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
        timers,
        hello: options.hello,
        onHello: (hello) => options.onHello?.(link, hello),
        onTouched: (touched) => passOn(touched, session),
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
    compare,
    disconnect: (link, reason) => sessions.get(link)?.close(reason),
    close() {
      unsubscribe();
      stopCompare?.();
      for (const session of [...sessions.values()]) session.close();
    },
  };
}
