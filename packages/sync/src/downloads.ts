// Gets the file content this device lacks, one file at a time, from whichever linked device has it.
import type { Session } from './session.js';
import type { FileStore, Timers, WantedFile } from './store.js';

/** Files often arrive in groups, as their records do. */
const DELAY_MS = 300;
/** After this many wrong copies from one device, it is not asked again while connected. */
const MAX_BROKEN = 2;

export interface FileStatus {
  /** Files whose content is not here yet, and the bytes still to come. */
  waiting: number;
  bytes: number;
  /** Of those, files that arrived damaged from every device that has them. */
  broken: number;
}

export interface Downloads {
  /** Looks again for what is missing. */
  check(): void;
  connected(link: string): void;
  /** The device got this content after it may have said that it does not have it. */
  available(link: string, hash: string): void;
  status(): FileStatus;
  stop(): void;
}

export function createDownloads(options: {
  files: FileStore;
  sessions: ReadonlyMap<string, Session>;
  timers: Timers;
  onStored(hash: string): void;
  onStatus(): void;
}): Downloads {
  const { files, sessions, timers } = options;
  /** By link, then hash. */
  const gone = new Map<string, Set<string>>();
  const broken = new Map<string, Map<string, number>>();
  let missing = new Map<string, WantedFile>();
  let cancel: (() => void) | undefined;
  let running = false;
  let again = false;
  let stopped = false;

  const damaged = (link: string, hash: string) => (broken.get(link)?.get(hash) ?? 0) >= MAX_BROKEN;
  const source = (hash: string) =>
    [...sessions].find(
      ([link, session]) =>
        session.status().state !== 'connecting' &&
        !gone.get(link)?.has(hash) &&
        !damaged(link, hash),
    );

  async function get(file: WantedFile): Promise<void> {
    let { have } = file;
    for (let from = source(file.hash); from && !stopped; from = source(file.hash)) {
      const [link, session] = from;
      const result = await session.fetch({ ...file, have }, (bytes) => {
        have += bytes;
        missing.set(file.hash, { ...file, have });
        options.onStatus();
      });
      if (result === 'done') {
        missing.delete(file.hash);
        options.onStatus();
        return options.onStored(file.hash);
      }
      if (result === 'gone') gone.set(link, (gone.get(link) ?? new Set()).add(file.hash));
      if (result === 'broken') {
        const counts = broken.get(link) ?? new Map<string, number>();
        broken.set(link, counts.set(file.hash, (counts.get(file.hash) ?? 0) + 1));
      }
      // A closed session is no longer listed. What was saved of the file may be less than arrived.
      have = await files.saved(file.hash);
      missing.set(file.hash, { ...file, have });
      options.onStatus();
    }
  }

  async function run(): Promise<void> {
    cancel = undefined;
    if (running) return void (again = true);
    running = true;
    try {
      do {
        again = false;
        const wanted = await files.wanted();
        wanted.sort((a, b) => a.size - a.have - (b.size - b.have));
        missing = new Map(wanted.map((file) => [file.hash, file]));
        options.onStatus();
        for (const file of wanted) if (!stopped) await get(file);
      } while (again && !stopped);
    } catch (error) {
      // A session reports its own errors. This one is from looking for what is missing.
      if (!stopped) console.error(error);
    } finally {
      running = false;
    }
  }

  const check = () => {
    if (!stopped) cancel ??= timers.after(DELAY_MS, () => void run());
  };
  return {
    check,
    connected(link) {
      gone.delete(link);
      broken.delete(link);
      check();
    },
    available(link, hash) {
      if (gone.get(link)?.delete(hash)) check();
    },
    status() {
      const all = [...missing.values()];
      return {
        waiting: all.length,
        bytes: all.reduce((sum, { size, have }) => sum + Math.max(0, size - have), 0),
        broken: all.filter(({ hash }) => [...broken.keys()].some((link) => damaged(link, hash)))
          .length,
      };
    },
    stop() {
      stopped = true;
      cancel?.();
    },
  };
}
