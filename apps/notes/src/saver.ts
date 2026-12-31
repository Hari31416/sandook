import { SdkError, type Rec, type Sdk } from '@sandook/sdk';
import { checkNoteSize } from './text';
import { NOTES_COLLECTION, type NoteData } from './types';

export type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

export interface NoteDraft {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  attachments: string[];
}

export interface NoteSaveSnapshot {
  status: SaveStatus;
  error: string | undefined;
  conflict: boolean;
  hasPending: boolean;
  lastBase: string | undefined;
  updatedAt: number | undefined;
  draft: NoteDraft | undefined;
  isNew: boolean;
  deleted: boolean;
}

interface PendingDelete {
  baseOverride: string | undefined;
  resolve: () => void;
  reject: (err: unknown) => void;
}

interface PendingSettle {
  data: NoteData;
  base: string;
  resolve: (rec: Rec<NoteData>) => void;
  reject: (err: unknown) => void;
}

interface NoteQueue {
  id: string;
  status: SaveStatus;
  error: string | undefined;
  conflict: boolean;
  isNew: boolean;
  deleted: boolean;
  lastBase: string | undefined;
  updatedAt: number | undefined;
  draft: NoteDraft | undefined;
  pendingSave: NoteDraft | undefined;
  pendingDelete: PendingDelete | undefined;
  pendingSettle: PendingSettle | undefined;
  inFlight: boolean;
  inFlightSelfWrite: boolean;
  seenOwnBases: string[];
  waiters: (() => void)[];
}

const MAX_REMEMBERED_BASES = 20;

function errorText(err: unknown, fallback: string): string {
  if (err instanceof SdkError && err.message && err.message !== err.code) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function toPayload(draft: NoteDraft): NoteData {
  return {
    title: draft.title,
    body: draft.body,
    createdAt: draft.createdAt,
    ...(draft.attachments.length > 0 ? { attachments: [...draft.attachments] } : {}),
  };
}

function rememberBase(queue: NoteQueue, base: string) {
  if (queue.seenOwnBases.includes(base)) return;
  queue.seenOwnBases.push(base);
  if (queue.seenOwnBases.length > MAX_REMEMBERED_BASES) {
    queue.seenOwnBases.shift();
  }
}

function cloneDraft(draft: NoteDraft): NoteDraft {
  return {
    id: draft.id,
    title: draft.title,
    body: draft.body,
    createdAt: draft.createdAt,
    attachments: [...draft.attachments],
  };
}

export interface NoteSaver {
  getState(id: string): NoteSaveSnapshot;
  subscribe(id: string, fn: (snapshot: NoteSaveSnapshot) => void): () => void;
  /** Seeds metadata for a note loaded from storage if the queue has no unsaved or in-flight work. */
  seedFromRecord(rec: Rec<NoteData>, baseOverride?: string, conflictOverride?: boolean): void;
  /** Registers a brand-new unsaved note draft. */
  seedNew(draft: NoteDraft): void;
  /** Overrides the stored base (for example with `versions().base` when only one version exists). */
  setBase(id: string, base: string, conflict?: boolean): void;
  /** Marks a note's latest draft dirty in the saver without sending a write yet (for debounce). */
  stageDraft(draft: NoteDraft): void;
  /** Queues a save for `draft`. Runs one write at a time per note and coalesces later edits. */
  save(draft: NoteDraft): Promise<void>;
  /** Retries the failed pending save for `id`, if one exists. */
  retry(id: string): Promise<void>;
  /** Clears any non-blocking conflict indicator after the user acts on it. */
  setConflict(id: string, conflict: boolean): void;
  /** Queues a conflict resolution write using `versionsBase` with `stale: 'fail'`. */
  settleConflict(id: string, data: NoteData, versionsBase: string): Promise<Rec<NoteData>>;
  /** Queues a delete through the same per-note queue so pending saves cannot resurrect the note. */
  delete(id: string, baseOverride?: string): Promise<void>;
  /** True while a write for this note is actively running. */
  isWriting(id: string): boolean;
  /** True if `base` was returned by one of this saver's own writes. */
  isOwnBase(id: string, base: string): boolean;
  /** True if this note has unsaved edits, an error holding unsaved text, or an in-flight write. */
  hasActiveWork(id: string): boolean;
  /** True if any note has unsaved/failed text that would be lost if the page closed right now. */
  hasFailedSaves(): boolean;
  /** Returns attachment IDs referenced by any unsaved, saving, or failed draft held in the saver. */
  getDraftAttachmentIds(excludeNoteId?: string): string[];
  /** Resolves once all currently queued writes for `id` (or all notes) settle. */
  whenIdle(id?: string): Promise<void>;
  /** Triggers immediate save for every note that has a staged dirty draft. */
  flushAll(): void;
  /** Discards an untouched empty new note from memory without writing to storage. */
  discardEmptyNew(id: string): void;
}

export function createNoteSaver(sdk: Sdk): NoteSaver {
  const queues = new Map<string, NoteQueue>();
  const listeners = new Map<string, Set<(snapshot: NoteSaveSnapshot) => void>>();

  const getOrCreate = (id: string): NoteQueue => {
    let queue = queues.get(id);
    if (!queue) {
      queue = {
        id,
        status: 'idle',
        error: undefined,
        conflict: false,
        isNew: true,
        deleted: false,
        lastBase: undefined,
        updatedAt: undefined,
        draft: undefined,
        pendingSave: undefined,
        pendingDelete: undefined,
        pendingSettle: undefined,
        inFlight: false,
        inFlightSelfWrite: false,
        seenOwnBases: [],
        waiters: [],
      };
      queues.set(id, queue);
    }
    return queue;
  };

  const snapshotOf = (queue: NoteQueue): NoteSaveSnapshot => ({
    status: queue.status,
    error: queue.error,
    conflict: queue.conflict,
    hasPending: Boolean(queue.pendingSave || queue.pendingDelete || queue.pendingSettle),
    lastBase: queue.lastBase,
    updatedAt: queue.updatedAt,
    draft: queue.draft ? cloneDraft(queue.draft) : undefined,
    isNew: queue.isNew,
    deleted: queue.deleted,
  });

  const emit = (queue: NoteQueue) => {
    const subs = listeners.get(queue.id);
    if (!subs || subs.size === 0) return;
    const snap = snapshotOf(queue);
    subs.forEach((fn) => fn(snap));
  };

  const resolveWaiters = (queue: NoteQueue) => {
    const waiters = queue.waiters.splice(0, queue.waiters.length);
    for (const resolve of waiters) resolve();
  };

  const isBusyOrDirty = (queue: NoteQueue) =>
    queue.inFlight ||
    Boolean(queue.pendingSave) ||
    Boolean(queue.pendingDelete) ||
    Boolean(queue.pendingSettle) ||
    queue.status === 'unsaved' ||
    queue.status === 'error';

  async function drain(queue: NoteQueue): Promise<void> {
    if (queue.inFlight) return;
    queue.inFlight = true;
    let stopSaves = false;

    try {
      while (true) {
        if (queue.pendingDelete) {
          const del = queue.pendingDelete;
          queue.pendingDelete = undefined;

          if (queue.isNew && queue.lastBase === undefined && del.baseOverride === undefined) {
            queue.pendingSave = undefined;
            if (queue.pendingSettle) {
              queue.pendingSettle.reject(new SdkError('cancelled', 'Note was deleted.'));
              queue.pendingSettle = undefined;
            }
            queue.deleted = true;
            queue.draft = undefined;
            queue.status = 'idle';
            queue.error = undefined;
            queue.conflict = false;
            emit(queue);
            del.resolve();
            continue;
          }

          queue.inFlightSelfWrite = true;
          try {
            // Take the latest returned base when delete actually runs, unless the user explicitly
            // acted on a `versions()` base from the compare view.
            const deleteBase = del.baseOverride ?? queue.lastBase;
            await sdk.records.delete(
              NOTES_COLLECTION,
              queue.id,
              deleteBase !== undefined ? { base: deleteBase } : undefined,
            );
            queue.pendingSave = undefined;
            if (queue.pendingSettle) {
              queue.pendingSettle.reject(new SdkError('cancelled', 'Note was deleted.'));
              queue.pendingSettle = undefined;
            }
            queue.deleted = true;
            queue.isNew = false;
            queue.lastBase = undefined;
            queue.draft = undefined;
            queue.status = 'idle';
            queue.error = undefined;
            queue.conflict = false;
            emit(queue);
            del.resolve();
          } catch (err) {
            // Keep pendingSave intact on delete failure so typed text is never lost.
            queue.error = errorText(err, 'Could not delete this note.');
            if (queue.pendingSave) {
              queue.status = 'unsaved';
              stopSaves = false;
            }
            emit(queue);
            del.reject(err);
          } finally {
            queue.inFlightSelfWrite = false;
          }
          continue;
        }

        if (queue.pendingSettle) {
          const settle = queue.pendingSettle;
          queue.pendingSettle = undefined;
          const pendingBeforeSettle = queue.pendingSave;

          const sizeError = checkNoteSize(settle.data);
          if (sizeError) {
            queue.error = sizeError;
            emit(queue);
            settle.reject(new SdkError('invalid', sizeError));
            continue;
          }

          queue.status = 'saving';
          queue.error = undefined;
          queue.inFlightSelfWrite = true;
          emit(queue);

          try {
            const saved = await sdk.records.put<NoteData>(NOTES_COLLECTION, queue.id, settle.data, {
              base: settle.base,
              stale: 'fail',
            });
            rememberBase(queue, saved.base);
            queue.lastBase = saved.base;
            queue.updatedAt = saved.updatedAt;
            queue.isNew = false;
            queue.deleted = false;
            queue.conflict = saved.conflict;
            if (queue.pendingSave === pendingBeforeSettle) {
              queue.pendingSave = undefined;
            }
            if (!queue.pendingSave) {
              queue.draft = {
                id: saved.id,
                title: saved.data.title,
                body: saved.data.body,
                createdAt: saved.data.createdAt,
                attachments: saved.data.attachments ? [...saved.data.attachments] : [],
              };
              queue.status = 'saved';
            } else {
              queue.status = 'unsaved';
            }
            queue.error = undefined;
            emit(queue);
            settle.resolve(saved);
          } catch (err) {
            // Preserve pendingSave and draft when settling a conflict fails.
            queue.status = 'error';
            queue.error = errorText(err, 'Could not save the resolved note.');
            stopSaves = true;
            emit(queue);
            settle.reject(err);
          } finally {
            queue.inFlightSelfWrite = false;
          }
          continue;
        }

        if (queue.pendingSave && !stopSaves) {
          const draft = cloneDraft(queue.pendingSave);
          const payload = toPayload(draft);
          const sizeError = checkNoteSize(payload);
          if (sizeError) {
            // Keep pendingSave and draft intact, stop further saves, but keep draining delete/settle.
            queue.status = 'error';
            queue.error = sizeError;
            stopSaves = true;
            emit(queue);
            continue;
          }

          // Clear pendingSave before awaiting so edits made during the save re-populate it.
          queue.pendingSave = undefined;
          queue.status = 'saving';
          queue.error = undefined;
          queue.inFlightSelfWrite = true;
          emit(queue);

          try {
            const saved = await sdk.records.put<NoteData>(
              NOTES_COLLECTION,
              queue.id,
              payload,
              queue.lastBase !== undefined
                ? { base: queue.lastBase, stale: 'keep-both' }
                : { stale: 'keep-both' },
            );
            rememberBase(queue, saved.base);
            queue.lastBase = saved.base;
            queue.updatedAt = saved.updatedAt;
            queue.isNew = false;
            queue.deleted = false;
            queue.conflict = saved.conflict;
            if (!queue.pendingSave) {
              queue.draft = draft;
              queue.status = 'saved';
            } else {
              queue.status = 'unsaved';
            }
            queue.error = undefined;
            emit(queue);
          } catch (err) {
            // Restore the failed snapshot only if a newer edit hasn't replaced it already.
            if (!queue.pendingSave) {
              queue.pendingSave = draft;
            }
            queue.status = 'error';
            queue.error = errorText(err, 'Could not save this note. Your text is still here.');
            // Stop further saves until the user edits or calls retry(), but keep draining delete/settle.
            stopSaves = true;
            emit(queue);
          } finally {
            queue.inFlightSelfWrite = false;
          }
          continue;
        }

        break;
      }
    } finally {
      queue.inFlight = false;
      resolveWaiters(queue);
    }
  }

  return {
    getState: (id) => {
      const queue = queues.get(id);
      if (!queue) {
        return {
          status: 'idle',
          error: undefined,
          conflict: false,
          hasPending: false,
          lastBase: undefined,
          updatedAt: undefined,
          draft: undefined,
          isNew: true,
          deleted: false,
        };
      }
      return snapshotOf(queue);
    },

    subscribe: (id, fn) => {
      const set = listeners.get(id) ?? new Set();
      set.add(fn);
      listeners.set(id, set);
      return () => {
        set.delete(fn);
        if (set.size === 0) listeners.delete(id);
      };
    },

    seedFromRecord: (rec, baseOverride, conflictOverride) => {
      const queue = getOrCreate(rec.id);
      if (isBusyOrDirty(queue)) return;
      // Loading a record that exists resets `deleted` (for example after restore or surviving version).
      queue.isNew = false;
      queue.deleted = false;
      queue.lastBase = baseOverride ?? rec.base;
      queue.updatedAt = rec.updatedAt;
      queue.conflict = conflictOverride ?? rec.conflict;
      queue.draft = {
        id: rec.id,
        title: rec.data.title,
        body: rec.data.body,
        createdAt: rec.data.createdAt,
        attachments: rec.data.attachments ? [...rec.data.attachments] : [],
      };
      queue.status = 'saved';
      queue.error = undefined;
      emit(queue);
    },

    seedNew: (draft) => {
      const queue = getOrCreate(draft.id);
      if (isBusyOrDirty(queue)) return;
      queue.isNew = true;
      queue.deleted = false;
      queue.lastBase = undefined;
      queue.updatedAt = undefined;
      queue.conflict = false;
      queue.draft = cloneDraft(draft);
      queue.status = 'idle';
      queue.error = undefined;
      emit(queue);
    },

    setBase: (id, base, conflict) => {
      const queue = getOrCreate(id);
      if (queue.inFlight) return;
      queue.lastBase = base;
      if (conflict !== undefined) queue.conflict = conflict;
      emit(queue);
    },

    stageDraft: (draft) => {
      const queue = getOrCreate(draft.id);
      // Ignore late edits only after a delete already succeeded.
      if (queue.deleted) return;
      queue.draft = cloneDraft(draft);
      queue.pendingSave = cloneDraft(draft);
      if (!queue.inFlight) {
        queue.status = 'unsaved';
        queue.error = undefined;
      }
      emit(queue);
    },

    save: async (draft) => {
      const queue = getOrCreate(draft.id);
      // Ignore late saves only after a delete already succeeded.
      if (queue.deleted) return;
      queue.draft = cloneDraft(draft);
      queue.pendingSave = cloneDraft(draft);
      queue.error = undefined;
      if (!queue.inFlight) {
        queue.status = 'unsaved';
        emit(queue);
      }
      await drain(queue);
      if (queue.inFlight) {
        await new Promise<void>((resolve) => queue.waiters.push(resolve));
      }
    },

    retry: async (id) => {
      const queue = queues.get(id);
      if (!queue || !queue.pendingSave || queue.deleted) return;
      queue.error = undefined;
      await drain(queue);
      if (queue.inFlight) {
        await new Promise<void>((resolve) => queue.waiters.push(resolve));
      }
    },

    setConflict: (id, conflict) => {
      const queue = getOrCreate(id);
      if (queue.conflict === conflict) return;
      queue.conflict = conflict;
      emit(queue);
    },

    settleConflict: (id, data, versionsBase) => {
      const queue = getOrCreate(id);
      return new Promise<Rec<NoteData>>((resolve, reject) => {
        if (queue.pendingSettle) {
          queue.pendingSettle.reject(new SdkError('cancelled', 'Replaced by a newer choice.'));
        }
        queue.pendingSettle = {
          data: structuredClone(data),
          base: versionsBase,
          resolve,
          reject,
        };
        void drain(queue);
      });
    },

    delete: (id, baseOverride) => {
      const queue = getOrCreate(id);
      return new Promise<void>((resolve, reject) => {
        if (queue.pendingDelete) {
          queue.pendingDelete.reject(new SdkError('cancelled', 'Delete already queued.'));
        }
        queue.pendingDelete = { baseOverride, resolve, reject };
        void drain(queue);
      });
    },

    isWriting: (id) => Boolean(queues.get(id)?.inFlightSelfWrite),

    isOwnBase: (id, base) => Boolean(queues.get(id)?.seenOwnBases.includes(base)),

    hasActiveWork: (id) => {
      const queue = queues.get(id);
      if (!queue) return false;
      return isBusyOrDirty(queue);
    },

    hasFailedSaves: () => {
      for (const queue of queues.values()) {
        if (queue.status === 'error' && queue.pendingSave) return true;
      }
      return false;
    },

    getDraftAttachmentIds: (excludeNoteId) => {
      const ids: string[] = [];
      for (const queue of queues.values()) {
        if (excludeNoteId && queue.id === excludeNoteId) continue;
        if (!queue.draft) continue;
        const holdingDraft =
          Boolean(queue.pendingSave) ||
          queue.status === 'unsaved' ||
          queue.status === 'saving' ||
          queue.status === 'error';
        if (!holdingDraft) continue;
        for (const id of queue.draft.attachments) ids.push(id);
      }
      return ids;
    },

    whenIdle: async (id) => {
      if (id !== undefined) {
        const queue = queues.get(id);
        if (!queue || !queue.inFlight) return;
        await new Promise<void>((resolve) => queue.waiters.push(resolve));
        return;
      }
      await Promise.all(
        [...queues.values()]
          .filter((queue) => queue.inFlight)
          .map((queue) => new Promise<void>((resolve) => queue.waiters.push(resolve))),
      );
    },

    flushAll: () => {
      for (const queue of queues.values()) {
        if (queue.pendingSave && !queue.inFlight && queue.status !== 'error' && !queue.deleted) {
          void drain(queue);
        }
      }
    },

    discardEmptyNew: (id) => {
      const queue = queues.get(id);
      if (!queue) return;
      if (queue.isNew && !queue.inFlight && !queue.pendingSave) {
        queues.delete(id);
      }
    },
  };
}
