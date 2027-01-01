// A connection without a network. Messages are copied, arrive in order, and when `deliver` says.
import type { Channel, Message } from '../messages.js';

export interface MemoryOptions {
  /** Calls `fn` later. Each side delivers one message at a time. */
  deliver?: (fn: () => void) => void;
  onSend?: (message: Message) => void;
}

/** Closing either side loses what is still on the way, as a dropped connection does. */
export function memoryChannels({
  deliver = (fn) => void setTimeout(fn, 0),
  onSend,
}: MemoryOptions = {}): [Channel, Channel] {
  let closed = false;
  const closers = new Set<() => void>();
  const close = () => {
    if (closed) return;
    closed = true;
    for (const fn of [...closers]) fn();
  };

  function side() {
    const listeners = new Set<(message: unknown, bytes?: Uint8Array) => void>();
    const waiting: { text: string; bytes?: Uint8Array | undefined; done: () => void }[] = [];
    let busy = false;
    const next = () => {
      const item = waiting.shift();
      if (!item) return void (busy = false);
      busy = true;
      deliver(() => {
        if (!closed) for (const fn of [...listeners]) fn(JSON.parse(item.text), item.bytes);
        item.done();
        next();
      });
    };
    return {
      listeners,
      put: (message: Message, bytes?: Uint8Array) =>
        new Promise<void>((done) => {
          waiting.push({ text: JSON.stringify(message), bytes: bytes?.slice(), done });
          if (!busy) next();
        }),
    };
  }

  const ends = [side(), side()] as const;
  const channel = (mine: number): Channel => ({
    async send(message, bytes) {
      if (closed) throw new Error('the channel is closed');
      onSend?.(message);
      await ends[1 - mine]?.put(message, bytes);
    },
    onMessage(fn) {
      ends[mine]?.listeners.add(fn);
      return () => void ends[mine]?.listeners.delete(fn);
    },
    onClose(fn) {
      closers.add(fn);
      return () => void closers.delete(fn);
    },
    close,
  });
  return [channel(0), channel(1)];
}
