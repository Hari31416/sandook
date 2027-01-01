import { SdkError, type FileInfo, type Sdk } from '@sandook/sdk';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collectNoteVersionAttachmentIds,
  createAttachmentsFromFiles,
  formatAttachmentFailures,
  releaseUnusedAttachments,
  tryReleaseAttachments,
} from './attachment-ops';
import { dedupeIds, imageMarkdown, isImageMime, removeAttachmentRef } from './attachments';
import type { ConflictVersion } from './conflict-view';
import { insertTextAtCursor } from './editor-commands';
import { NoteEditor } from './note-editor';
import { NotesList } from './notes-list';
import { createNoteSaver, type NoteDraft, type NoteSaver, type SaveStatus } from './saver';
import { formatNoteRoute, isNoteEmpty, parseRoute, toMarkdownExport } from './text';
import {
  AUTOSAVE_DELAY_MS,
  NOTES_COLLECTION,
  VIEW_COLLECTION,
  VIEW_RECORD_ID,
  type NoteData,
  type NoteRecord,
  type NotesRoute,
  type ViewData,
} from './types';
import { useNoteAttachments } from './use-note-attachments';
import { useNotesList } from './use-notes-list';

function errorText(err: unknown, fallback: string): string {
  if (err instanceof SdkError && err.message && err.message !== err.code) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function applyInfosToDraft(
  draft: NoteDraft,
  infos: readonly FileInfo[],
  cursor?: { start: number; end: number },
): NoteDraft {
  let nextBody = draft.body;
  let cursorPos = cursor;
  for (const info of infos) {
    if (!isImageMime(info.mime)) continue;
    const snippet = imageMarkdown(info.name, info.id);
    const start = cursorPos?.start ?? nextBody.length;
    const end = cursorPos?.end ?? nextBody.length;
    const edit = insertTextAtCursor(nextBody, start, end, snippet);
    nextBody = edit.text;
    cursorPos = { start: edit.selectionStart, end: edit.selectionEnd };
  }
  return {
    ...draft,
    body: nextBody,
    attachments: dedupeIds([...draft.attachments, ...infos.map((info) => info.id)]),
  };
}

export function NotesApp({ sdk, saver: providedSaver }: { sdk: Sdk; saver?: NoteSaver }) {
  const saver = useMemo(() => providedSaver ?? createNoteSaver(sdk), [providedSaver, sdk]);

  const mountedRef = useRef(true);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const routeRef = useRef<NotesRoute>({ view: 'list' });
  const draftRef = useRef<NoteDraft | undefined>(undefined);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const initialViewCheckedRef = useRef(false);
  const lastRememberedIdRef = useRef<string | undefined>(undefined);
  const localNewIdsRef = useRef<Set<string>>(new Set());

  const [route, setRoute] = useState<NotesRoute>({ view: 'list' });
  const [draft, setDraft] = useState<NoteDraft | undefined>(undefined);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [hasConflict, setHasConflict] = useState(false);

  const [conflictVersions, setConflictVersions] = useState<ConflictVersion[] | undefined>(
    undefined,
  );
  const [conflictBase, setConflictBase] = useState<string | undefined>(undefined);
  const [conflictSaving, setConflictSaving] = useState(false);
  const [conflictError, setConflictError] = useState<string | undefined>(undefined);

  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | undefined>(undefined);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);

  const list = useNotesList(sdk, mountedRef);
  const attachmentEntries = useNoteAttachments(sdk, draft?.attachments ?? []);

  draftRef.current = draft;
  routeRef.current = route;

  const setActiveDraft = useCallback((next: NoteDraft | undefined) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== undefined) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = undefined;
    }
  }, []);

  const rememberLastOpened = useCallback(
    async (id: string | undefined) => {
      if (id === lastRememberedIdRef.current) return;
      lastRememberedIdRef.current = id;
      try {
        const data: ViewData = id ? { lastOpened: id } : {};
        await sdk.records.put<ViewData>(VIEW_COLLECTION, VIEW_RECORD_ID, data);
      } catch {
        // Device-local view preference is best-effort.
      }
    },
    [sdk],
  );

  const loadVersionsForCompare = useCallback(
    async (id: string, openCompare: boolean) => {
      const result = await sdk.records.versions<NoteData>(NOTES_COLLECTION, id);
      if (!mountedRef.current || draftRef.current?.id !== id) return;

      if (result.items.length <= 1) {
        // A delete elsewhere followed by a save can leave `conflict: true` with one live item.
        // Never show a compare view for one item; saving with `versions().base` clears the flag.
        saver.setBase(id, result.base, false);
        setHasConflict(false);
        setConflictVersions(undefined);
        setConflictBase(undefined);
        setConflictError(undefined);
        return;
      }

      if (!openCompare) {
        saver.setConflict(id, true);
        setHasConflict(true);
        return;
      }

      const items: ConflictVersion[] = result.items.map((item, idx) => ({
        key: `v-${idx}-${item.updatedAt}-${item.data.title}`,
        label: `Version ${idx + 1}`,
        updatedAt: item.updatedAt,
        data: item.data,
      }));
      setConflictBase(result.base);
      setConflictVersions(items);
      setConflictError(undefined);
      setHasConflict(true);
    },
    [saver, sdk],
  );

  const flushActiveNote = useCallback(
    (id?: string) => {
      clearSaveTimer();
      const targetId = id ?? draftRef.current?.id;
      if (!targetId) return;
      const state = saver.getState(targetId);
      const current = draftRef.current?.id === targetId ? draftRef.current : state.draft;
      if (!current) return;
      if (state.isNew && isNoteEmpty(current)) {
        localNewIdsRef.current.delete(targetId);
        saver.discardEmptyNew(targetId);
        return;
      }
      if (state.hasPending || state.status === 'unsaved' || state.status === 'error') {
        void saver.save(current);
      }
    },
    [clearSaveTimer, saver],
  );

  const scheduleAutosave = useCallback(
    (nextDraft: NoteDraft) => {
      clearSaveTimer();
      saver.stageDraft(nextDraft);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = undefined;
        void saver.save(nextDraft);
      }, AUTOSAVE_DELAY_MS);
    },
    [clearSaveTimer, saver],
  );

  // Mirror saver state for the active note into UI state.
  const activeNoteId = route.view === 'note' ? route.id : undefined;
  useEffect(() => {
    if (!activeNoteId) {
      setSaveStatus('idle');
      setSaveError(undefined);
      setHasConflict(false);
      return;
    }
    const applySnap = (snap = saver.getState(activeNoteId)) => {
      setSaveStatus(snap.status);
      setSaveError(snap.error);
      setHasConflict(snap.conflict);
    };
    applySnap();
    return saver.subscribe(activeNoteId, (snap) => {
      if (!mountedRef.current) return;
      applySnap(snap);
      if (snap.status === 'saved' && !snap.isNew) {
        void rememberLastOpened(activeNoteId);
      }
      if (snap.status === 'saved' || snap.deleted) {
        void list.refresh();
        list.refreshSearchIfActive();
      }
    });
  }, [activeNoteId, list.refresh, list.refreshSearchIfActive, rememberLastOpened, saver]);

  /**
   * One version is left beside a delete, so there is nothing to compare. Saving it unchanged
   * settles the record, or the shell would keep listing it under "Needs attention".
   */
  const settleLastVersion = useCallback(
    (record: NoteRecord, versionsBase: string) => {
      if (saver.hasActiveWork(record.id)) return;
      saver.seedFromRecord(record, versionsBase, false);
      const { draft: seeded } = saver.getState(record.id);
      if (seeded) void saver.save(seeded);
    },
    [saver],
  );

  const openNoteFromStorage = useCallback(
    async (id: string) => {
      setConflictVersions(undefined);
      setConflictBase(undefined);
      setConflictError(undefined);
      setAttachmentError(undefined);
      setNotice(undefined);
      setMode('edit');

      const existingState = saver.getState(id);
      if (
        existingState.draft &&
        (existingState.hasPending ||
          existingState.status === 'error' ||
          existingState.status === 'saving')
      ) {
        // Restore unsaved or in-flight work kept in the saver across navigation/remount.
        setActiveDraft(existingState.draft);
        setSaveStatus(existingState.status);
        setSaveError(existingState.error);
        setHasConflict(existingState.conflict);
        return;
      }

      if (localNewIdsRef.current.has(id) && existingState.isNew) {
        const next: NoteDraft = existingState.draft ?? {
          id,
          title: '',
          body: '',
          createdAt: Date.now(),
          attachments: [],
        };
        saver.seedNew(next);
        setActiveDraft(next);
        return;
      }

      try {
        const record = await sdk.records.get<NoteData>(NOTES_COLLECTION, id);
        if (!mountedRef.current) return;
        if (routeRef.current.view !== 'note' || routeRef.current.id !== id) return;

        if (!record) {
          if (localNewIdsRef.current.has(id)) {
            const next: NoteDraft = {
              id,
              title: '',
              body: '',
              createdAt: Date.now(),
              attachments: [],
            };
            saver.seedNew(next);
            setActiveDraft(next);
            return;
          }
          setActiveDraft(undefined);
          void sdk.route.go('/');
          return;
        }

        localNewIdsRef.current.delete(id);
        const next: NoteDraft = {
          id: record.id,
          title: record.data.title,
          body: record.data.body,
          createdAt: record.data.createdAt,
          attachments: record.data.attachments ? [...record.data.attachments] : [],
        };

        if (record.conflict) {
          const versionsResult = await sdk.records.versions<NoteData>(NOTES_COLLECTION, id);
          if (!mountedRef.current) return;
          if (routeRef.current.view !== 'note' || routeRef.current.id !== id) return;

          if (versionsResult.items.length <= 1) {
            settleLastVersion(record, versionsResult.base);
            setActiveDraft(next);
            setHasConflict(false);
          } else {
            saver.seedFromRecord(record, record.base, true);
            setActiveDraft(next);
            setConflictBase(versionsResult.base);
            setConflictVersions(
              versionsResult.items.map((item, idx) => ({
                key: `v-${idx}-${item.updatedAt}-${item.data.title}`,
                label: `Version ${idx + 1}`,
                updatedAt: item.updatedAt,
                data: item.data,
              })),
            );
            setHasConflict(true);
          }
        } else {
          saver.seedFromRecord(record);
          setActiveDraft(next);
          setHasConflict(false);
        }

        void rememberLastOpened(record.id);
      } catch (err) {
        if (!mountedRef.current) return;
        setSaveStatus('error');
        setSaveError(errorText(err, 'Could not open this note.'));
      }
    },
    [rememberLastOpened, saver, sdk, setActiveDraft, settleLastVersion],
  );

  // Sync route changes from the shell.
  useEffect(() => {
    mountedRef.current = true;
    const applyRoute = (rawPath: string) => {
      const next = parseRoute(rawPath);
      const outgoing = draftRef.current;
      if (outgoing && (next.view === 'list' || next.id !== outgoing.id)) {
        flushActiveNote(outgoing.id);
      }
      routeRef.current = next;
      setRoute(next);
      if (next.view === 'list') {
        setActiveDraft(undefined);
        setConflictVersions(undefined);
        setConflictBase(undefined);
        setConflictError(undefined);
        setAttachmentError(undefined);
      } else {
        void openNoteFromStorage(next.id);
      }
    };

    const stopWatch = sdk.route.watch(applyRoute);
    void sdk.route.current().then(async (initialPath) => {
      if (!mountedRef.current) return;
      const initialRoute = parseRoute(initialPath);
      await list.refresh();
      if (!mountedRef.current) return;

      if (initialRoute.view === 'note') {
        applyRoute(initialPath);
        initialViewCheckedRef.current = true;
        return;
      }

      if (!initialViewCheckedRef.current) {
        initialViewCheckedRef.current = true;
        const isDesktop =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(min-width: 768px)').matches;
        if (isDesktop) {
          try {
            const viewRec = await sdk.records.get<ViewData>(VIEW_COLLECTION, VIEW_RECORD_ID);
            const lastId = viewRec?.data.lastOpened;
            if (lastId && mountedRef.current) {
              const exists = await sdk.records.get<NoteData>(NOTES_COLLECTION, lastId);
              if (exists && mountedRef.current && routeRef.current.view === 'list') {
                void sdk.route.go(formatNoteRoute(lastId));
                return;
              }
            }
          } catch {
            // Ignore view preference read failure on startup.
          }
        }
      }
      applyRoute(initialPath);
    });

    return () => {
      mountedRef.current = false;
      stopWatch();
    };
  }, [flushActiveNote, list.refresh, openNoteFromStorage, sdk, setActiveDraft]);

  // Watch records from other tabs or sync without interrupting typing or flagging own saves.
  useEffect(() => {
    return sdk.records.watch(NOTES_COLLECTION, (changedIds) => {
      void list.refresh();
      list.refreshSearchIfActive();

      const current = draftRef.current;
      if (!current || !changedIds.includes(current.id)) return;
      if (saver.isWriting(current.id)) return;

      void sdk.records.get<NoteData>(NOTES_COLLECTION, current.id).then((latest) => {
        if (!mountedRef.current || draftRef.current?.id !== current.id) return;
        if (saver.isWriting(current.id)) return;
        if (latest && saver.isOwnBase(current.id, latest.base)) return;

        if (!latest) {
          if (saver.hasActiveWork(current.id) || localNewIdsRef.current.has(current.id)) {
            return;
          }
          setActiveDraft(undefined);
          void sdk.route.go('/');
          return;
        }

        if (saver.hasActiveWork(current.id)) {
          // Never overwrite active typing: show a non-blocking notice if conflicted.
          if (latest.conflict) {
            void loadVersionsForCompare(current.id, false);
          }
          return;
        }

        if (latest.conflict) {
          void loadVersionsForCompare(current.id, false);
        } else {
          saver.seedFromRecord(latest);
          setActiveDraft({
            id: latest.id,
            title: latest.data.title,
            body: latest.data.body,
            createdAt: latest.data.createdAt,
            attachments: latest.data.attachments ? [...latest.data.attachments] : [],
          });
          setHasConflict(false);
          setConflictVersions(undefined);
          setConflictBase(undefined);
        }
      });
    });
  }, [
    list.refresh,
    list.refreshSearchIfActive,
    loadVersionsForCompare,
    saver,
    sdk,
    setActiveDraft,
  ]);

  // Flush immediately when hiding, leaving, or unmounting the page.
  useEffect(() => {
    const flushNow = () => {
      clearSaveTimer();
      const current = draftRef.current;
      if (current && saver.getState(current.id).isNew && isNoteEmpty(current)) {
        localNewIdsRef.current.delete(current.id);
        saver.discardEmptyNew(current.id);
        return;
      }
      saver.flushAll();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    const onPageHide = () => flushNow();
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (saver.hasFailedSaves()) {
        event.preventDefault();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      flushNow();
    };
  }, [clearSaveTimer, saver]);

  const handleNewNote = useCallback(async () => {
    const current = draftRef.current;
    if (current) {
      if (saver.getState(current.id).isNew && isNoteEmpty(current)) {
        return;
      }
      flushActiveNote(current.id);
    }
    const id = crypto.randomUUID();
    const next: NoteDraft = {
      id,
      title: '',
      body: '',
      createdAt: Date.now(),
      attachments: [],
    };
    localNewIdsRef.current.add(id);
    saver.seedNew(next);
    setConflictVersions(undefined);
    setConflictBase(undefined);
    setConflictError(undefined);
    setAttachmentError(undefined);
    setHasConflict(false);
    setMode('edit');
    setActiveDraft(next);
    await sdk.route.go(formatNoteRoute(id));
  }, [flushActiveNote, saver, sdk, setActiveDraft]);

  // Global keyboard shortcuts (never clashes with shell's Cmd/Ctrl+K).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') return;

      if (
        (event.metaKey || event.ctrlKey) &&
        event.altKey &&
        !event.shiftKey &&
        event.code === 'KeyN'
      ) {
        event.preventDefault();
        void handleNewNote();
        return;
      }

      if (
        ((event.metaKey || event.ctrlKey) &&
          event.shiftKey &&
          !event.altKey &&
          event.key.toLowerCase() === 'f') ||
        (event.key === '/' &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !isEditableElement(event.target))
      ) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNewNote]);

  const handleTitleChange = (value: string) => {
    const current = draftRef.current;
    if (!current) return;
    const next: NoteDraft = { ...current, title: value };
    setActiveDraft(next);
    scheduleAutosave(next);
  };

  const handleBodyChange = (value: string) => {
    const current = draftRef.current;
    if (!current) return;
    const next: NoteDraft = { ...current, body: value };
    setActiveDraft(next);
    scheduleAutosave(next);
  };

  const attachInfosToTargetNote = useCallback(
    async (
      targetId: string,
      infos: readonly FileInfo[],
      cursor?: { start: number; end: number },
    ) => {
      if (infos.length === 0) return;
      const isCurrent = draftRef.current?.id === targetId;

      if (isCurrent && draftRef.current) {
        const next = applyInfosToDraft(draftRef.current, infos, cursor);
        clearSaveTimer();
        setActiveDraft(next);
        await saver.save(next);
        return;
      }

      // User switched away while pick/create was in flight: attach strictly to `targetId`.
      const savedState = saver.getState(targetId);
      if (savedState.deleted) return;
      let baseDraft = savedState.draft;
      if (!baseDraft) {
        const record = await sdk.records.get<NoteData>(NOTES_COLLECTION, targetId);
        if (!record) return;
        saver.seedFromRecord(record);
        baseDraft = {
          id: record.id,
          title: record.data.title,
          body: record.data.body,
          createdAt: record.data.createdAt,
          attachments: record.data.attachments ? [...record.data.attachments] : [],
        };
      }
      const next = applyInfosToDraft(baseDraft, infos);
      await saver.save(next);
    },
    [clearSaveTimer, saver, sdk, setActiveDraft],
  );

  const handleAttachPick = async () => {
    const targetId = draftRef.current?.id;
    if (!targetId) return;
    setAttachmentBusy(true);
    setAttachmentError(undefined);
    try {
      const picked = await sdk.files.pick({ multiple: true });
      if (picked.length > 0) {
        await attachInfosToTargetNote(targetId, picked);
      }
    } catch (err) {
      if (mountedRef.current && draftRef.current?.id === targetId) {
        setAttachmentError(errorText(err, 'Could not attach files.'));
      }
    } finally {
      if (mountedRef.current) setAttachmentBusy(false);
    }
  };

  const handleAttachFiles = async (files: File[], cursor?: { start: number; end: number }) => {
    const targetId = draftRef.current?.id;
    if (!targetId || files.length === 0) return;
    setAttachmentBusy(true);
    setAttachmentError(undefined);
    try {
      const { created, failed } = await createAttachmentsFromFiles(sdk, files);
      if (created.length > 0) {
        await attachInfosToTargetNote(targetId, created, cursor);
      }
      const failureMessage = formatAttachmentFailures(failed);
      if (failureMessage && mountedRef.current && draftRef.current?.id === targetId) {
        setAttachmentError(failureMessage);
      }
    } catch (err) {
      if (mountedRef.current && draftRef.current?.id === targetId) {
        setAttachmentError(errorText(err, 'Could not add file.'));
      }
    } finally {
      if (mountedRef.current) setAttachmentBusy(false);
    }
  };

  const handleExportAttachment = async (fileId: string) => {
    setAttachmentError(undefined);
    try {
      await sdk.files.export(fileId);
    } catch (err) {
      setAttachmentError(errorText(err, 'Could not export file.'));
    }
  };

  const handleRemoveAttachment = async (fileId: string) => {
    const current = draftRef.current;
    if (!current) return;
    setAttachmentBusy(true);
    setAttachmentError(undefined);
    try {
      const next: NoteDraft = {
        ...current,
        body: removeAttachmentRef(current.body, fileId),
        attachments: current.attachments.filter((id) => id !== fileId),
      };
      clearSaveTimer();
      setActiveDraft(next);
      await saver.save(next);
      if (saver.getState(current.id).status === 'error') return;

      await releaseUnusedAttachments(sdk, [fileId], {
        draftAttachmentIds: saver.getDraftAttachmentIds(),
      });
    } catch (err) {
      setAttachmentError(errorText(err, 'Could not remove attachment.'));
    } finally {
      if (mountedRef.current) setAttachmentBusy(false);
    }
  };

  const handleSend = async () => {
    const current = draftRef.current;
    if (!current) return;
    const text = toMarkdownExport(current.title, current.body);
    if (!text.trim()) return;
    try {
      await sdk.actions.send([{ kind: 'text', mime: 'text/markdown', text }]);
    } catch (err) {
      setSaveError(errorText(err, 'Could not send this note.'));
      setSaveStatus('error');
    }
  };

  const handleConfirmDelete = async () => {
    const current = draftRef.current;
    if (!current) return;
    setDeleteBusy(true);
    setDeleteError(undefined);
    clearSaveTimer();
    try {
      const candidateIds = await collectNoteVersionAttachmentIds(
        sdk,
        current.id,
        dedupeIds([
          ...current.attachments,
          ...(conflictVersions ?? []).flatMap((v) => v.data.attachments ?? []),
        ]),
      );

      await saver.delete(current.id, conflictBase);
      localNewIdsRef.current.delete(current.id);

      // Check if another version survived the delete (for example when deleting from notice state).
      const remaining = await sdk.records.get<NoteData>(NOTES_COLLECTION, current.id);
      if (remaining) {
        await tryReleaseAttachments(sdk, candidateIds, {
          draftAttachmentIds: saver.getDraftAttachmentIds(current.id),
        });

        setDeleteDialogOpen(false);
        setNotice('Another version of this note was kept.');
        const versionsResult = remaining.conflict
          ? await sdk.records.versions<NoteData>(NOTES_COLLECTION, current.id)
          : undefined;
        const survivingDraft: NoteDraft = {
          id: remaining.id,
          title: remaining.data.title,
          body: remaining.data.body,
          createdAt: remaining.data.createdAt,
          attachments: remaining.data.attachments ? [...remaining.data.attachments] : [],
        };
        if (versionsResult && versionsResult.items.length > 1) {
          saver.seedFromRecord(remaining, remaining.base, true);
          setActiveDraft(survivingDraft);
          setHasConflict(true);
          setConflictBase(versionsResult.base);
          setConflictVersions(
            versionsResult.items.map((item, idx) => ({
              key: `v-${idx}-${item.updatedAt}-${item.data.title}`,
              label: `Version ${idx + 1}`,
              updatedAt: item.updatedAt,
              data: item.data,
            })),
          );
        } else {
          if (versionsResult) settleLastVersion(remaining, versionsResult.base);
          else saver.seedFromRecord(remaining);
          setActiveDraft(survivingDraft);
          setHasConflict(false);
          setConflictVersions(undefined);
          setConflictBase(undefined);
        }
        await list.refresh();
        list.refreshSearchIfActive();
        return;
      }

      await tryReleaseAttachments(sdk, candidateIds, {
        excludeNoteId: current.id,
        draftAttachmentIds: saver.getDraftAttachmentIds(current.id),
      });

      const viewRec = await sdk.records.get<ViewData>(VIEW_COLLECTION, VIEW_RECORD_ID);
      if (viewRec?.data.lastOpened === current.id) {
        await rememberLastOpened(undefined);
      }

      setDeleteDialogOpen(false);
      setActiveDraft(undefined);
      setConflictVersions(undefined);
      setConflictBase(undefined);
      setHasConflict(false);
      setNotice(undefined);
      await list.refresh();
      list.refreshSearchIfActive();
      await sdk.route.go('/');
    } catch (err) {
      setDeleteError(errorText(err, 'Could not delete this note.'));
    } finally {
      if (mountedRef.current) setDeleteBusy(false);
    }
  };

  const handleResolveConflict = async (chosen: NoteData) => {
    const current = draftRef.current;
    if (!current || !conflictBase) return;

    setConflictSaving(true);
    setConflictError(undefined);
    clearSaveTimer();

    const previousIds = dedupeIds(
      (conflictVersions ?? []).flatMap((v) => v.data.attachments ?? []),
    );
    const keptIds = dedupeIds(chosen.attachments ?? []);
    const droppedIds = previousIds.filter((id) => !keptIds.includes(id));

    try {
      const payload: NoteData = {
        title: chosen.title,
        body: chosen.body,
        createdAt: chosen.createdAt,
        ...(keptIds.length > 0 ? { attachments: keptIds } : {}),
      };
      const saved = await saver.settleConflict(current.id, payload, conflictBase);
      if (!mountedRef.current) return;

      const resolvedDraft: NoteDraft = {
        id: saved.id,
        title: saved.data.title,
        body: saved.data.body,
        createdAt: saved.data.createdAt,
        attachments: saved.data.attachments ? [...saved.data.attachments] : [],
      };
      setActiveDraft(resolvedDraft);
      setConflictVersions(undefined);
      setConflictBase(undefined);
      setHasConflict(saved.conflict);
      await list.refresh();
      list.refreshSearchIfActive();

      if (droppedIds.length > 0) {
        await tryReleaseAttachments(sdk, droppedIds, {
          draftAttachmentIds: saver.getDraftAttachmentIds(),
        });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof SdkError && err.code === 'stale') {
        await loadVersionsForCompare(current.id, true);
        setConflictError(
          'This note changed again in the meantime. Please review the updated versions below.',
        );
      } else {
        setConflictError(errorText(err, 'Could not save the resolved note.'));
      }
    } finally {
      if (mountedRef.current) setConflictSaving(false);
    }
  };

  const handleSaveCombined = async (combined: {
    title: string;
    body: string;
    attachments: string[];
  }) => {
    const current = draftRef.current;
    if (!current) return;
    await handleResolveConflict({
      title: combined.title,
      body: combined.body,
      createdAt: current.createdAt,
      ...(combined.attachments.length > 0 ? { attachments: combined.attachments } : {}),
    });
  };

  const handleSelectNote = (id: string) => {
    if (draftRef.current && draftRef.current.id !== id) {
      flushActiveNote(draftRef.current.id);
    }
    void sdk.route.go(formatNoteRoute(id));
  };

  const handleBack = () => {
    if (draftRef.current) flushActiveNote(draftRef.current.id);
    void sdk.route.go('/');
  };

  return (
    // Clipped, because browser extensions put floating elements beside the editor.
    <div className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-background text-foreground md:flex-row">
      <NotesList
        notes={list.notes}
        searchItems={list.searchItems}
        searchQuery={list.searchQuery}
        searchInputRef={searchInputRef}
        activeNoteId={activeNoteId}
        loading={list.loading}
        loadingMore={list.loadingMore}
        searching={list.searching}
        hasMore={Boolean(list.nextCursor)}
        error={list.error}
        onSearchChange={list.setSearchQuery}
        onNewNote={() => void handleNewNote()}
        onSelectNote={handleSelectNote}
        onLoadMore={() => void list.loadMore()}
        className={route.view === 'note' ? 'hidden md:flex' : 'flex flex-1 md:flex-none'}
      />

      {route.view === 'note' && draft ? (
        <NoteEditor
          title={draft.title}
          body={draft.body}
          attachmentIds={draft.attachments}
          attachmentEntries={attachmentEntries}
          attachmentError={attachmentError}
          attachmentBusy={attachmentBusy}
          mode={mode}
          saveStatus={saveStatus}
          saveError={saveError}
          notice={notice}
          hasConflict={hasConflict}
          conflictVersions={conflictVersions}
          conflictSaving={conflictSaving}
          conflictError={conflictError}
          onTitleChange={handleTitleChange}
          onBodyChange={handleBodyChange}
          onModeChange={setMode}
          onBack={handleBack}
          onRetrySave={() => void saver.retry(draft.id)}
          onCompareVersions={() => {
            void (async () => {
              clearSaveTimer();
              const state = saver.getState(draft.id);
              const current = draftRef.current?.id === draft.id ? draftRef.current : state.draft;
              if (
                current &&
                (state.hasPending || state.status === 'unsaved' || state.status === 'error')
              ) {
                await saver.save(current);
                const after = saver.getState(draft.id);
                if (after.status === 'error' || after.hasPending) {
                  return;
                }
              }
              await loadVersionsForCompare(draft.id, true);
            })();
          }}
          onCloseCompare={() => {
            setConflictVersions(undefined);
            setConflictBase(undefined);
            setConflictError(undefined);
          }}
          onAttachPick={() => void handleAttachPick()}
          onAttachFiles={(files, cursor) => void handleAttachFiles(files, cursor)}
          onExportAttachment={(id) => void handleExportAttachment(id)}
          onRemoveAttachment={(id) => void handleRemoveAttachment(id)}
          onSend={() => void handleSend()}
          onRequestDelete={() => {
            setDeleteError(undefined);
            setDeleteDialogOpen(true);
          }}
          onKeepVersion={(data) => void handleResolveConflict(data)}
          onSaveCombined={(combined) => void handleSaveCombined(combined)}
        />
      ) : (
        <div className="hidden min-h-0 flex-1 items-center justify-center bg-background p-8 md:flex">
          <div className="flex max-w-sm flex-col items-start gap-3">
            <h2 className="font-display text-3xl text-foreground">
              {list.notes.length === 0 ? 'Write your first note' : 'Select a note'}
            </h2>
            <p className="text-lg text-muted-foreground">
              {list.notes.length === 0
                ? 'Notes stay on this device and support Markdown and attached files.'
                : 'Choose a note from the list or start a new one.'}
            </p>
            <Button onClick={() => void handleNewNote()}>New note</Button>
          </div>
        </div>
      )}

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete note?</DialogTitle>
            <DialogDescription>
              This removes the note from this device. Attachments shared with other notes are kept.
            </DialogDescription>
          </DialogHeader>
          {deleteError ? (
            <p role="alert" className="text-sm text-destructive">
              {deleteError}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={deleteBusy}
              onClick={() => setDeleteDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleteBusy}
              onClick={() => void handleConfirmDelete()}
            >
              {deleteBusy ? 'Deleting...' : 'Delete note'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
