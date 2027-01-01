import { createBackup, type BackupOptions } from '../src/backup/backup.js';
import type { PluginBackup } from '../src/backup/plugins.js';
import { contentStore } from '../src/files/content.js';
import { createFiles, fileLocks } from '../src/files/files.js';
import { partialStore } from '../src/files/partial.js';
import { createSyncFiles } from '../src/sync/sync-files.js';
import type { PickedFile } from '../src/core.js';
import { memoryPluginStore } from '../src/plugins/store.js';
import { openStore, type Time, NOW } from './helpers.js';

/** An in-memory stand-in for an OPFS directory: a writer's content appears when it closes. */
export class Directory {
  readonly files = new Map<string, { data: Blob }>();
  readonly directories = new Map<string, Directory>();

  async getDirectoryHandle(name: string): Promise<Directory> {
    const found = this.directories.get(name) ?? new Directory();
    this.directories.set(name, found);
    return found;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<unknown> {
    if (!this.files.has(name)) {
      if (!options?.create) throw new DOMException('missing', 'NotFoundError');
      this.files.set(name, { data: new Blob() });
    }
    return this.handle(name);
  }

  private handle(initial: string) {
    let directory = this.files;
    let name = initial;
    const entry = () => directory.get(name) as { data: Blob };
    return {
      getFile: async () => new File([entry().data], name),
      createWritable: async () => {
        const parts: Uint8Array<ArrayBuffer>[] = [];
        return {
          write: async (bytes: Uint8Array<ArrayBuffer>) => void parts.push(bytes.slice()),
          close: async () => void (entry().data = new Blob(parts)),
          abort: async () => void (parts.length = 0),
        };
      },
      move: async (to: Directory, next: string) => {
        to.files.set(next, entry());
        directory.delete(name);
        directory = to.files;
        name = next;
      },
    };
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.files.delete(name)) throw new DOMException('missing', 'NotFoundError');
  }

  async *keys(): AsyncGenerator<string> {
    yield* [...this.files.keys()];
  }
}

/** Two pieces, where the real one is 64. */
export const SEGMENT = 512 * 1024;

export const KDF = { iterations: 1000, minimum: 1000 };

export interface Device {
  name: string;
  disk: Directory;
  time: Time;
  picks: PickedFile[];
  saved: { name: string; data: Blob }[];
  plugins: PluginBackup;
}

export const device = (): Device => ({
  name: crypto.randomUUID(),
  disk: new Directory(),
  time: { now: NOW },
  picks: [],
  saved: [],
  plugins: memoryPluginStore(),
});

/** One tab of a device. Two calls with the same device are two tabs. */
export async function openTab(on = device(), options: Partial<BackupOptions> = {}) {
  const store = await openStore({ name: on.name, time: on.time });
  const content = contentStore(
    async () => on.disk as unknown as FileSystemDirectoryHandle,
    navigator.locks,
    on.name,
  );
  const locks = fileLocks(navigator.locks, on.name);
  const shell = {
    pickFiles: async () => on.picks,
    saveFile: async (file: { name: string; data: Blob }) => void on.saved.push(file),
  };
  const partial = partialStore(
    async () => on.disk as unknown as FileSystemDirectoryHandle,
    SEGMENT,
  );
  const files = createFiles({ store, content, partial, locks, shell, now: () => on.time.now });
  const backup = createBackup({
    store,
    content,
    locks,
    files,
    plugins: on.plugins,
    now: () => on.time.now,
    kdf: KDF,
    ...options,
  });
  const syncFiles = createSyncFiles({ store, content, partial, locks, onStored: () => {} });
  return { on, store, content, partial, locks, files, backup, syncFiles };
}

export type Tab = Awaited<ReturnType<typeof openTab>>;

export const text = (value: string, name = 'note.txt') =>
  new File([value], name, { type: 'text/plain' });
