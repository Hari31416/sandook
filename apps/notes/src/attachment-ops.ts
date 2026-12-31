import { SdkError, type FileInfo, type Sdk } from '@sandook/sdk';
import { dedupeIds } from './attachments';
import { NOTES_COLLECTION, type NoteData, type NoteRecord } from './types';

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof SdkError && err.message && err.message !== err.code) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export async function listAllNotes(sdk: Sdk): Promise<NoteRecord[]> {
  const all: NoteRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await sdk.records.list<NoteData>(NOTES_COLLECTION, {
      index: 'createdAt',
      order: 'desc',
      limit: 1000,
      ...(cursor ? { cursor } : {}),
    });
    all.push(...page.items);
    cursor = page.next;
  } while (cursor);
  return all;
}

/**
 * Collects every attachment ID referenced across ALL notes and ALL stored versions of conflicted
 * notes so we never remove access to a file still referenced by another note or version.
 */
export async function collectUsedAttachmentIds(
  sdk: Sdk,
  options?: {
    excludeNoteId?: string;
    keepIds?: readonly string[];
    draftAttachmentIds?: readonly string[];
  },
): Promise<Set<string>> {
  const used = new Set<string>([
    ...(options?.keepIds ?? []),
    ...(options?.draftAttachmentIds ?? []),
  ]);
  const notes = await listAllNotes(sdk);

  for (const note of notes) {
    if (options?.excludeNoteId && note.id === options.excludeNoteId) continue;

    if (note.conflict) {
      try {
        const result = await sdk.records.versions<NoteData>(NOTES_COLLECTION, note.id);
        for (const item of result.items) {
          for (const id of item.data.attachments ?? []) used.add(id);
        }
        continue;
      } catch (err) {
        // Only `not-found` means the note is gone. Any other error must abort releasing files.
        if (err instanceof SdkError && err.code === 'not-found') continue;
        throw err;
      }
    }

    for (const id of note.data.attachments ?? []) used.add(id);
  }

  return used;
}

/** Collects attachment IDs across all stored versions of a single note. */
export async function collectNoteVersionAttachmentIds(
  sdk: Sdk,
  noteId: string,
  fallbackIds: readonly string[] = [],
): Promise<string[]> {
  try {
    const result = await sdk.records.versions<NoteData>(NOTES_COLLECTION, noteId);
    return dedupeIds([
      ...fallbackIds,
      ...result.items.flatMap((item) => item.data.attachments ?? []),
    ]);
  } catch {
    return dedupeIds(fallbackIds);
  }
}

/** Releases access to each candidate file ID that is no longer referenced anywhere. */
export async function releaseUnusedAttachments(
  sdk: Sdk,
  candidateIds: readonly string[],
  options?: {
    excludeNoteId?: string;
    keepIds?: readonly string[];
    draftAttachmentIds?: readonly string[];
  },
): Promise<void> {
  const unique = dedupeIds(candidateIds);
  if (unique.length === 0) return;

  let used: Set<string>;
  try {
    used = await collectUsedAttachmentIds(sdk, options);
  } catch {
    // If checking conflicted versions fails for a temporary error, release nothing.
    return;
  }
  for (const fileId of unique) {
    if (!used.has(fileId)) {
      await sdk.files.remove(fileId);
    }
  }
}

/**
 * For after the note itself was deleted or settled: that already worked, so a failure here must
 * not be reported as if it had not. The files only stay behind.
 */
export async function tryReleaseAttachments(
  ...args: Parameters<typeof releaseUnusedAttachments>
): Promise<void> {
  try {
    await releaseUnusedAttachments(...args);
  } catch (err) {
    console.warn('Notes: unused attachments were not released.', err);
  }
}

export interface CreateAttachmentsResult {
  created: FileInfo[];
  failed: { name: string; reason: string }[];
}

/**
 * Creates files one by one so a failure on one file never discards files that already succeeded.
 */
export async function createAttachmentsFromFiles(
  sdk: Sdk,
  files: readonly File[],
): Promise<CreateAttachmentsResult> {
  const created: FileInfo[] = [];
  const failed: { name: string; reason: string }[] = [];

  for (const file of files) {
    const name = file.name || 'attachment';
    try {
      const info = await sdk.files.create(file, { name });
      created.push(info);
    } catch (err) {
      failed.push({ name, reason: errorMessage(err, 'Could not add file.') });
    }
  }

  return { created, failed };
}

export function formatAttachmentFailures(
  failed: readonly { name: string; reason: string }[],
): string | undefined {
  if (failed.length === 0) return undefined;
  if (failed.length === 1) {
    const only = failed[0];
    return only ? `Could not attach ${only.name}: ${only.reason}` : undefined;
  }
  const names = failed.map((item) => item.name).join(', ');
  return `Could not attach ${names}. Other selected files were attached.`;
}
