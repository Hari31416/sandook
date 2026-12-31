// Reading file records: who may reach a file, and what it is.
import type { FileInfo, Json, Records } from '@sandook/sdk';
import { FILES } from '../core-data.js';
import type { JsonObject } from '../json.js';
import type { RecordState } from '../merge/state.js';
import { view } from '../merge/view.js';
import { isHash } from './content.js';
import { cleanMime, cleanName } from './names.js';

export const ACCESS = 'app:';

export interface FileRecord {
  id: string;
  name: string;
  mime: string;
  size: number;
  hash: string;
  createdAt: number;
  /** Apps that may reach the file. */
  apps: string[];
}

/**
 * A file the user erased stays gone unless some app has access to it, such as one granted on a
 * device that had not heard of the erasing. So nothing in use is ever lost to a merge.
 */
export function fileRecord(id: string, data: JsonObject): FileRecord | undefined {
  const { name, mime, size, hash, createdAt, erased } = data as Record<string, Json>;
  if (!isHash(hash)) return undefined;
  const apps = Object.entries(data)
    .filter(([field, value]) => field.startsWith(ACCESS) && value === true)
    .map(([field]) => field.slice(ACCESS.length));
  if (erased === true && apps.length === 0) return undefined;
  return {
    id,
    name: cleanName(name),
    mime: cleanMime(mime),
    size: Number(size) || 0,
    hash,
    createdAt: Number(createdAt) || 0,
    apps,
  };
}

export function stateRecord({ id, state }: RecordState): FileRecord | undefined {
  const shown = view(state);
  return shown && fileRecord(id, shown.data);
}

export async function allFiles(records: Records): Promise<FileRecord[]> {
  const found: FileRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await records.list<JsonObject>(FILES, cursor === undefined ? {} : { cursor });
    for (const { id, data } of page.items) {
      const file = fileRecord(id, data);
      if (file) found.push(file);
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return found;
}

export async function oneFile(records: Records, id: string): Promise<FileRecord | undefined> {
  const found = typeof id === 'string' && id ? await records.get<JsonObject>(FILES, id) : undefined;
  return found && fileRecord(found.id, found.data);
}

/** The size is the content's own when it is here: a stated size is not trusted. */
export function fileInfo(file: FileRecord, content: Blob | undefined): FileInfo {
  const { id, name, mime, createdAt } = file;
  return { id, name, mime, createdAt, size: content?.size ?? file.size, here: !!content };
}
