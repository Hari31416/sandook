// Content that is still arriving from another device. It is kept outside `tmp/`, which is emptied
// at start, as `partial/<hash>.<index>`: files of one segment each. What is written to a file
// appears when it is closed, so a crash loses at most the segment being written.
import { isHash, type Bytes } from './content.js';

export const SEGMENT = 16 * 1024 * 1024;

export interface PartialStore {
  /** Bytes saved, always whole segments. */
  saved(hash: string): Promise<number>;
  /** In order, from `saved`. One file at a time. */
  write(hash: string, at: number, bytes: Uint8Array): Promise<void>;
  /** Ends the writing and reads everything. */
  read(hash: string): Promise<AsyncIterable<Bytes>>;
  /** Drops the segment being written. */
  interrupt(): Promise<void>;
  discard(hash: string): Promise<void>;
  /** The hashes with something saved. */
  list(): Promise<string[]>;
}

interface Writing {
  hash: string;
  at: number;
  writable?: FileSystemWritableFileStream | undefined;
}

export function partialStore(
  root: () => Promise<FileSystemDirectoryHandle>,
  segment = SEGMENT,
): PartialStore {
  let writing: Writing | undefined;
  const folder = async () => (await root()).getDirectoryHandle('partial', { create: true });
  const nameOf = (hash: string, index: number) => `${hash}.${index}`;

  async function part(hash: string, index: number): Promise<File | undefined> {
    try {
      return await (await (await folder()).getFileHandle(nameOf(hash, index))).getFile();
    } catch (error) {
      if ((error as { name?: string }).name === 'NotFoundError') return undefined;
      throw error;
    }
  }

  async function saved(hash: string): Promise<number> {
    for (let index = 0; ; index++) {
      if ((await part(hash, index))?.size !== segment) return index * segment;
    }
  }

  async function close(): Promise<void> {
    const { writable } = writing ?? {};
    if (writing) writing.writable = undefined;
    await writable?.close();
  }

  async function interrupt(): Promise<void> {
    const { writable } = writing ?? {};
    writing = undefined;
    await writable?.abort().catch(() => undefined);
  }

  return {
    saved,
    async write(hash, at, bytes) {
      if (writing?.hash !== hash) {
        await interrupt();
        writing = { hash, at: await saved(hash) };
      }
      const current = writing;
      if (at !== current.at) throw new Error('content must be written in order');
      for (let from = 0; from < bytes.length;) {
        const index = Math.floor(current.at / segment);
        if (!current.writable) {
          const handle = await (
            await folder()
          ).getFileHandle(nameOf(hash, index), { create: true });
          current.writable = await handle.createWritable();
        }
        const take = Math.min((index + 1) * segment - current.at, bytes.length - from);
        await current.writable.write(new Uint8Array(bytes.subarray(from, from + take)));
        from += take;
        current.at += take;
        if (current.at % segment === 0) await close();
      }
    },
    async read(hash) {
      const end = writing?.hash === hash ? writing.at : await saved(hash);
      await close();
      writing = undefined;
      return (async function* () {
        for (let at = 0, index = 0; at < end; index++) {
          const file = await part(hash, index);
          if (!file?.size) throw new Error('a saved segment is missing');
          at += file.size;
          const reader = file.stream().getReader();
          for (let read = await reader.read(); !read.done; read = await reader.read()) {
            yield read.value as Bytes;
          }
        }
      })();
    },
    interrupt,
    async discard(hash) {
      if (writing?.hash === hash) await interrupt();
      const directory = await folder();
      const names: string[] = [];
      for await (const name of directory.keys()) names.push(name);
      for (const name of names) if (name.startsWith(`${hash}.`)) await directory.removeEntry(name);
    },
    async list() {
      const hashes = new Set<string>();
      for await (const name of (await folder()).keys()) {
        const hash = name.split('.')[0];
        if (isHash(hash)) hashes.add(hash);
      }
      return [...hashes];
    },
  };
}
