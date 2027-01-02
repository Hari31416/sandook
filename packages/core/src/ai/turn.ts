import type { Turn } from '@sandook/ai';

/**
 * Lets one tab at a time hold a model in memory. A tab that has to wait says so, and the one with
 * the model then lets go as soon as it has nothing to do.
 */
export function createTurn(locks: LockManager, name: string): Turn & { close(): void } {
  const lock = `${name}:ai`;
  const channel = new BroadcastChannel(lock);

  return {
    take: (signal) =>
      new Promise((granted, failed) => {
        const hold = () => new Promise<void>((release) => granted(release));
        locks
          .request(lock, { ifAvailable: true }, async (free) => {
            if (free) return hold();
            // Not awaited: this request has to end first.
            locks.request(lock, { signal }, hold).catch(failed);
            channel.postMessage('wanted');
          })
          .catch(failed);
      }),
    onWanted: (fn) => {
      channel.onmessage = fn;
    },
    close: () => channel.close(),
  };
}
