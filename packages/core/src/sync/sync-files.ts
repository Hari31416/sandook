// The content side of sync: what to get, what to give, and putting a file together.
import type { FileStore } from '@sandook/sync';
import { guard } from '../errors.js';
import type { ContentStore } from '../files/content.js';
import type { FileLocks } from '../files/files.js';
import type { PartialStore } from '../files/partial.js';
import { allFiles, type FileRecord } from '../files/records.js';
import type { RecordStore } from '../store.js';

export interface SyncFilesOptions {
  store: Pick<RecordStore, 'coreRecords' | 'sync'>;
  content: ContentStore;
  partial: PartialStore;
  locks: FileLocks;
  /** A file that was listed with `here: false` can be read now. */
  onStored(): void;
}

export function createSyncFiles(options: SyncFilesOptions): FileStore {
  const { store, content, partial, locks } = options;

  /** Files that an app which is not paused can reach. */
  async function shared(): Promise<FileRecord[]> {
    const paused = new Set(await store.sync.paused());
    const files = await allFiles(store.coreRecords);
    return files.filter(({ apps }) => apps.some((app) => !paused.has(app)));
  }

  return {
    wanted: () =>
      guard(async () => {
        const here = new Set((await content.list()).map(({ hash }) => hash));
        const sizes = new Map((await shared()).map(({ hash, size }) => [hash, size]));
        const missing = [...sizes].filter(([hash]) => !here.has(hash));
        return Promise.all(
          missing.map(async ([hash, size]) => {
            const have = await partial.saved(hash);
            // More than the whole file cannot be continued.
            if (have > size) await partial.discard(hash);
            return { hash, size, have: have > size ? 0 : have };
          }),
        );
      }),
    open: (hash) =>
      guard(async () =>
        (await shared()).some((file) => file.hash === hash) ? content.get(hash) : undefined,
      ),
    write: (hash, at, bytes) => guard(() => partial.write(hash, at, bytes)),
    finish: (hash) =>
      guard(async () => {
        const staged = await content.stage(await partial.read(hash));
        try {
          if (staged.hash !== hash) return false;
          await locks.meta(() => staged.commit());
        } finally {
          await staged.discard();
        }
        await partial.discard(hash);
        options.onStored();
        return true;
      }),
    interrupt: () => guard(() => partial.interrupt()),
    saved: (hash) => guard(() => partial.saved(hash)),
    discard: (hash) => guard(() => partial.discard(hash)),
  };
}
