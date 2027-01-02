// Model files, kept in a folder that git ignores and checked each time.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { MODELS, type ModelFile } from '../../packages/ai/src/models.js';

const folder = new URL('../../.cache/models/', import.meta.url);
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function fetched({ url, bytes, sha256 }: ModelFile): Promise<Buffer> {
  const path = new URL(sha256, folder);
  const kept = await readFile(path).catch(() => undefined);
  if (kept && hash(kept) === sha256) return kept;
  const response = await fetch(url);
  const fresh = Buffer.from(await response.arrayBuffer());
  if (fresh.length !== bytes || hash(fresh) !== sha256) throw new Error(`${url} is not as pinned`);
  await writeFile(path, fresh);
  return fresh;
}

/** By SHA-256. */
export async function modelFiles(ids = MODELS.map(({ id }) => id)): Promise<Map<string, Buffer>> {
  await mkdir(folder, { recursive: true });
  const files = MODELS.filter(({ id }) => ids.includes(id)).flatMap(({ parts }) =>
    parts.flatMap((part) => part.files),
  );
  return new Map(
    await Promise.all(files.map(async (file) => [file.sha256, await fetched(file)] as const)),
  );
}
