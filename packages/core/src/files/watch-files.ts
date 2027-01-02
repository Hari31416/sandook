import type { Files, Stop } from '@sandook/sdk';

/**
 * Behind `files.watch`. A file record says nothing about its content or about one app, so after
 * every change this compares what the app can see with what it saw before.
 */
export function watchFiles(
  list: Files['list'],
  /** Calls its argument after any change to files. */
  onChange: (fn: () => void) => Stop,
  fn: (changedIds: string[]) => void,
): Stop {
  const look = async () =>
    new Map((await list()).map(({ id, name, here }) => [id, JSON.stringify([name, here])]));
  let stopped = false;
  let again = false;
  let busy = true;
  let seen = new Map<string, string>();

  async function compare() {
    const now = await look();
    const ids = new Set([...seen.keys(), ...now.keys()]);
    const changed = [...ids].filter((id) => seen.get(id) !== now.get(id));
    seen = now;
    if (changed.length > 0 && !stopped) fn(changed);
  }

  /** Many changes in a row, such as a sync, need one more look, not one each. */
  async function settle(first: () => Promise<void>) {
    busy = true;
    let work = first;
    do {
      again = false;
      try {
        await work();
      } catch (error) {
        if (!stopped) console.error(error);
      }
      work = compare;
    } while (again && !stopped);
    busy = false;
  }

  const stop = onChange(() => {
    if (busy) again = true;
    else void settle(compare);
  });
  void settle(async () => void (seen = await look()));
  return () => {
    stopped = true;
    stop();
  };
}
