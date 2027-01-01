// What a backup holds, inside the encryption: a list of entries, each a 4-byte big-endian length,
// that much JSON, then any bytes the JSON announces. The first is "meta" and the last "end", which
// repeats the counts.
import { isJsonObject } from '../json.js';
import { isRecordState } from '../merge/shape.js';
import type { RecordState } from '../merge/state.js';
import { isHash, type Bytes } from '../files/content.js';
import { damaged, decrypter, type encrypter, type Keys } from './format.js';
import { checkInstall, FILE_LIMITS, type PluginInstall } from './plugins.js';

export const LIMITS = {
  stateJson: 64 * 1024 * 1024,
  /** All record states together, which restore holds in memory. */
  allStates: 512 * 1024 * 1024,
  states: 2_000_000,
  contents: 500_000,
  plugins: 1_000,
  metaJson: 4 * 1024 * 1024,
  entryJson: 256 * 1024,
};

export type Names = Record<string, string>;

export interface Meta {
  createdAt: number;
  /** `sync` for a file made to carry changes to another device. Absent in a backup. */
  kind?: 'sync';
  /** App names, to show for apps that are not installed here. */
  names: Names;
}

export function entryWriter(out: ReturnType<typeof encrypter>) {
  const counts = { states: 0, contents: 0, plugins: 0 };
  let stateBytes = 0;

  async function json(value: unknown, limit: number): Promise<number> {
    const text = new TextEncoder().encode(JSON.stringify(value));
    // Never write what a restore would refuse to read.
    if (text.length > limit) throw damaged('there is too much data for one backup');
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, text.length);
    await out.write(length);
    await out.write(text);
    return text.length;
  }
  const count = (kind: keyof typeof counts) => {
    if (++counts[kind] > LIMITS[kind]) throw damaged('there is too much data for one backup');
  };

  return {
    meta: (meta: Meta) => json({ t: 'meta', ...meta }, LIMITS.metaJson),
    async state(state: RecordState): Promise<void> {
      count('states');
      stateBytes += await json({ t: 'state', state }, LIMITS.stateJson);
      if (stateBytes > LIMITS.allStates) throw damaged('there is too much data for one backup');
    },
    async content(hash: string, size: number, bytes: AsyncIterable<Bytes>): Promise<void> {
      count('contents');
      await json({ t: 'content', hash, size }, LIMITS.entryJson);
      let written = 0;
      for await (const piece of bytes) {
        written += piece.length;
        await out.write(piece);
      }
      if (written !== size) throw damaged('a file changed while it was backed up');
    },
    async plugin({ plugin, files }: PluginInstall): Promise<void> {
      count('plugins');
      const parts = Object.entries(files) as [string, Bytes][];
      const sizes = Object.fromEntries(parts.map(([name, bytes]) => [name, bytes.length]));
      await json({ t: 'plugin', plugin, sizes }, LIMITS.entryJson);
      for (const [, bytes] of parts) await out.write(bytes);
    },
    async end(): Promise<void> {
      await json({ t: 'end', ...counts }, LIMITS.entryJson);
      await out.finish();
    },
  };
}

export interface Contents extends Meta {
  states: RecordState[];
  /** Size by hash. */
  contents: Map<string, number>;
  plugins: PluginInstall[];
}

/**
 * Reads and checks a whole backup. `content` takes each file's bytes, which it must read to the
 * end and verify against the hash.
 */
export async function readEntries(
  file: Blob,
  keys: Keys,
  content: (hash: string, bytes: AsyncIterable<Bytes>) => Promise<void>,
): Promise<Contents> {
  const source = decrypter(file, keys);
  const result: Contents = {
    createdAt: 0,
    names: {},
    states: [],
    contents: new Map(),
    plugins: [],
  };
  let stateBytes = 0;

  async function next(limit: number) {
    const length = new DataView((await source.read(4)).buffer).getUint32(0);
    if (length > limit) throw damaged();
    let value: unknown;
    try {
      value = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(await source.read(length)),
      );
    } catch (error) {
      if ((error as { name?: string }).name === 'SdkError') throw error;
      throw damaged();
    }
    if (!isJsonObject(value)) throw damaged();
    return { entry: value as Record<string, unknown>, length };
  }

  const meta = (await next(LIMITS.metaJson)).entry;
  if (meta.t !== 'meta' || !Number.isSafeInteger(meta.createdAt) || !isJsonObject(meta.names)) {
    throw damaged();
  }
  if (meta.kind !== undefined && meta.kind !== 'sync') {
    throw damaged('this file needs a newer version of Sandook');
  }
  if (meta.kind) result.kind = meta.kind;
  result.createdAt = meta.createdAt as number;
  result.names = Object.fromEntries(
    Object.entries(meta.names as Record<string, unknown>).flatMap(([app, name]) =>
      typeof name === 'string' ? [[app, name.slice(0, 200)]] : [],
    ),
  );

  for (;;) {
    const { entry, length } = await next(LIMITS.stateJson);
    if (entry.t === 'state') {
      stateBytes += length;
      if (result.states.length >= LIMITS.states || stateBytes > LIMITS.allStates) throw damaged();
      if (!isRecordState(entry.state)) throw damaged();
      result.states.push(entry.state);
    } else if (entry.t === 'content') {
      const { hash, size } = entry;
      if (!isHash(hash) || typeof size !== 'number' || result.contents.has(hash)) throw damaged();
      if (result.contents.size >= LIMITS.contents) throw damaged();
      result.contents.set(hash, size);
      await content(hash, source.stream(size));
    } else if (entry.t === 'plugin') {
      if (result.plugins.length >= LIMITS.plugins || !isJsonObject(entry.sizes)) throw damaged();
      const files: [string, Bytes][] = [];
      for (const [name, size] of Object.entries(entry.sizes as Record<string, unknown>)) {
        const limit = Object.hasOwn(FILE_LIMITS, name)
          ? FILE_LIMITS[name as keyof typeof FILE_LIMITS]
          : undefined;
        if (limit === undefined || typeof size !== 'number' || size > limit) throw damaged();
        files.push([name, await source.read(size)]);
      }
      result.plugins.push(checkInstall(entry.plugin, Object.fromEntries(files)));
    } else if (entry.t === 'end') {
      const agrees =
        entry.states === result.states.length &&
        entry.contents === result.contents.size &&
        entry.plugins === result.plugins.length;
      if (!agrees) throw damaged();
      await source.end();
      return result;
    } else {
      throw damaged();
    }
  }
}
