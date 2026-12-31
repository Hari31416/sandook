// File content in OPFS, stored once per SHA-256.
//
// `blobs/<hash>` holds only complete content. A write goes to `tmp/<random>` first, and the tab
// holds a Web Lock named after it for as long as it matters, so another tab can tell a leftover
// of a crashed tab from a write in progress.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export type Bytes = Uint8Array<ArrayBuffer>;

/** Content written and hashed, but not yet part of the store. */
export interface Staged {
  hash: string;
  size: number;
  commit(): Promise<void>;
  /** Removes the temporary file. Does nothing after `commit`. */
  discard(): Promise<void>;
}

export interface TempFile {
  write(bytes: Bytes): Promise<void>;
  /** The finished file, which stays until `discard`. */
  finish(): Promise<Blob>;
  discard(): Promise<void>;
}

export interface ContentStore {
  stage(source: AsyncIterable<Bytes>): Promise<Staged>;
  get(hash: string): Promise<File | undefined>;
  delete(hash: string): Promise<void>;
  list(): Promise<{ hash: string; size: number }[]>;
  temp(): Promise<TempFile>;
  /** Removes temporary files no tab is using. */
  cleanUp(): Promise<void>;
}

const HASH = /^[0-9a-f]{64}$/;
const EMPTY = bytesToHex(sha256(new Uint8Array()));

export const isHash = (value: unknown): value is string =>
  typeof value === 'string' && HASH.test(value);

export async function* chunksOf(blob: Blob): AsyncGenerator<Bytes> {
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value as Bytes;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function hashOf(source: AsyncIterable<Bytes>): Promise<string> {
  const hash = sha256.create();
  for await (const chunk of source) hash.update(chunk);
  return bytesToHex(hash.digest());
}

/** Holds a Web Lock until the returned function is called. */
async function hold(locks: LockManager, name: string): Promise<() => void> {
  return new Promise((granted, failed) => {
    locks.request(name, () => new Promise<void>((release) => granted(release))).catch(failed);
  });
}

const missing = (error: unknown) => (error as { name?: string }).name === 'NotFoundError';

type Movable = FileSystemFileHandle & {
  move?(directory: FileSystemDirectoryHandle, name: string): Promise<void>;
};

export function contentStore(
  root: () => Promise<FileSystemDirectoryHandle>,
  locks: LockManager,
  lockPrefix: string,
): ContentStore {
  const folder = async (name: 'blobs' | 'tmp') =>
    (await root()).getDirectoryHandle(name, { create: true });
  const lockName = (name: string) => `${lockPrefix}:tmp:${name}`;

  async function remove(directory: 'blobs' | 'tmp', name: string): Promise<void> {
    try {
      await (await folder(directory)).removeEntry(name);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  async function open() {
    const name = crypto.randomUUID();
    const release = await hold(locks, lockName(name));
    const discard = async () => {
      await remove('tmp', name);
      release();
    };
    try {
      const handle = await (await folder('tmp')).getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      return { handle, writable, release, discard };
    } catch (error) {
      await discard();
      throw error;
    }
  }

  async function get(hash: string): Promise<File | undefined> {
    if (!isHash(hash)) return undefined;
    try {
      const file = await (await (await folder('blobs')).getFileHandle(hash)).getFile();
      // An empty file under another hash is what an interrupted copy leaves.
      return file.size === 0 && hash !== EMPTY ? undefined : file;
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
  }

  /** `move` is atomic. Without it, the copy appears only when its writer closes. */
  async function place(handle: Movable, hash: string): Promise<void> {
    const blobs = await folder('blobs');
    if (handle.move) return handle.move(blobs, hash);
    const writable = await (await blobs.getFileHandle(hash, { create: true })).createWritable();
    for await (const chunk of chunksOf(await handle.getFile())) await writable.write(chunk);
    await writable.close();
  }

  return {
    get,
    delete: (hash) => remove('blobs', hash),

    async stage(source) {
      const temp = await open();
      const hash = sha256.create();
      let size = 0;
      try {
        for await (const chunk of source) {
          hash.update(chunk);
          size += chunk.length;
          await temp.writable.write(chunk);
        }
        await temp.writable.close();
      } catch (error) {
        await temp.writable.abort().catch(() => undefined);
        await temp.discard();
        throw error;
      }
      const digest = bytesToHex(hash.digest());
      let done = false;
      return {
        hash: digest,
        size,
        async commit() {
          // Content that is already stored looks the same to the caller.
          if (!(await get(digest))) await place(temp.handle, digest);
          done = true;
          await temp.discard();
        },
        async discard() {
          if (!done) await temp.discard();
        },
      };
    },

    async temp() {
      const temp = await open();
      return {
        write: (bytes) => temp.writable.write(bytes),
        async finish() {
          await temp.writable.close();
          return temp.handle.getFile();
        },
        async discard() {
          await temp.writable.abort().catch(() => undefined);
          await temp.discard();
        },
      };
    },

    async list() {
      const blobs = await folder('blobs');
      const found: { hash: string; size: number }[] = [];
      for await (const hash of blobs.keys()) {
        if (!isHash(hash)) continue;
        const file = await get(hash);
        if (file) found.push({ hash, size: file.size });
      }
      return found;
    },

    async cleanUp() {
      const names: string[] = [];
      for await (const name of (await folder('tmp')).keys()) names.push(name);
      for (const name of names) {
        await locks.request(lockName(name), { ifAvailable: true }, async (lock) => {
          if (lock) await remove('tmp', name);
        });
      }
    },
  };
}

export const opfsRoot = async () =>
  (await navigator.storage.getDirectory()).getDirectoryHandle('sandook', { create: true });
