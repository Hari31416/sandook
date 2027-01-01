// File content over one connection. The receiver asks for each piece, a few ahead, so the sender
// keeps no state and a broken connection leaves nothing to clean up there.
import { PIECE, type Message } from './messages.js';
import type { FileStore, WantedFile } from './store.js';

/** Pieces asked for and not stored yet. */
const AHEAD = 8;

export type FetchResult =
  | 'done'
  /** The other side does not have it. */
  | 'gone'
  /** What came is not the file. */
  | 'broken'
  | 'closed';

type FileMessage = Extract<Message, { t: 'want' | 'piece' | 'gone' }>;

export interface Transfer {
  receive(message: FileMessage, bytes: Uint8Array | undefined): void;
  /** One file at a time. */
  fetch(file: WantedFile, onProgress: (bytes: number) => void): Promise<FetchResult>;
  stop(): void;
}

export function createTransfer(
  files: FileStore,
  send: (message: Message, bytes?: Uint8Array) => Promise<void>,
  fail: (error: unknown) => void,
): Transfer {
  let stopped = false;
  let uploads: Promise<void> = Promise.resolve();
  let opened: { hash: string; blob: Blob } | undefined;
  let reply: ((message: FileMessage, bytes: Uint8Array | undefined) => void) | undefined;
  let interrupt: (() => void) | undefined;

  async function answer(hash: string, at: number): Promise<void> {
    if (opened?.hash !== hash) {
      const blob = await files.open(hash);
      opened = blob && { hash, blob };
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = opened && new Uint8Array(await opened.blob.slice(at, at + PIECE).arrayBuffer());
    } catch {
      // Deleted while it was being sent.
      opened = undefined;
    }
    if (bytes) await send({ t: 'piece', hash, at }, bytes);
    else await send({ t: 'gone', hash });
  }

  return {
    receive(message, bytes) {
      if (stopped) return;
      if (message.t !== 'want') return reply?.(message, bytes);
      const { hash, at } = message;
      uploads = uploads
        .then(async () => {
          if (!stopped) await answer(hash, at);
        })
        .catch(fail);
    },

    async fetch({ hash, size, have }, onProgress) {
      let asked = have;
      let arrived = have;
      let waiting = 0;
      let result: FetchResult | undefined;
      let writes: Promise<void> = Promise.resolve();
      try {
        await new Promise<void>((resolve, reject) => {
          const ask = () => {
            while (!result && waiting < AHEAD && asked < size) {
              waiting++;
              send({ t: 'want', hash, at: asked }).catch(reject);
              asked += PIECE;
            }
            // Every question gets one answer. Waiting for all keeps late ones out of the next file.
            if (waiting === 0) resolve();
          };
          interrupt = () => {
            result = 'closed';
            resolve();
          };
          reply = (message, bytes) => {
            if (message.hash !== hash || waiting === 0) return;
            if (message.t === 'gone') result ??= 'gone';
            else if (message.t === 'piece' && !result) {
              const at = arrived;
              const expected = Math.min(PIECE, size - at);
              if (message.at !== at || bytes?.length !== expected) result = 'broken';
              else {
                arrived += expected;
                writes = writes.then(async () => {
                  if (result !== 'closed') await files.write(hash, at, bytes);
                  onProgress(expected);
                });
              }
            }
            writes = writes.then(() => {
              waiting--;
              ask();
            });
            writes.catch(reject);
          };
          ask();
        });
        if (!result) result = (await files.finish(hash)) ? 'done' : 'broken';
        return result;
      } finally {
        reply = undefined;
        interrupt = undefined;
        await writes.catch(() => undefined);
        if (result === 'broken') await files.discard(hash);
        else if (result !== 'done') await files.interrupt(hash);
      }
    },

    stop() {
      stopped = true;
      opened = undefined;
      interrupt?.();
    },
  };
}
