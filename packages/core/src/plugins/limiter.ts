import { MAX_IN_FLIGHT } from '@sandook/sdk/client';

const MAX_QUEUED = 1000;

/** Bounds the calls of one app, across all of its bridges. */
export interface Limiter {
  /** False when the queue is full and the call was dropped. */
  add(owner: object, run: () => Promise<void>): boolean;
  /** Forgets the owner's queued calls and frees the slots of its unfinished ones. */
  drop(owner: object): void;
}

export function createLimiter(maxRunning = MAX_IN_FLIGHT, maxQueued = MAX_QUEUED): Limiter {
  const running = new Map<symbol, object>();
  let queue: { owner: object; run: () => Promise<void> }[] = [];

  function start() {
    while (running.size < maxRunning) {
      const next = queue.shift();
      if (!next) return;
      const slot = Symbol();
      running.set(slot, next.owner);
      void next.run().finally(() => {
        running.delete(slot);
        start();
      });
    }
  }

  return {
    add(owner, run) {
      if (running.size >= maxRunning && queue.length >= maxQueued) return false;
      queue.push({ owner, run });
      start();
      return true;
    },
    drop(owner) {
      queue = queue.filter((entry) => entry.owner !== owner);
      for (const [slot, holder] of running) if (holder === owner) running.delete(slot);
      start();
    },
  };
}
