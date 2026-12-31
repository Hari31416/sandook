import { Button, cn } from '@sandook/ui';
import { ArrowLeft, Paperclip, Send, Trash2 } from 'lucide-react';
import { useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { AttachmentsBar } from './attachments-bar';
import { ConflictView, type ConflictVersion } from './conflict-view';
import { wrapSelection } from './editor-commands';
import { MarkdownView, type AttachmentEntry } from './markdown-view';
import type { SaveStatus } from './saver';
import { displayTitle } from './text';
import type { NoteData } from './types';

export function NoteEditor({
  title,
  body,
  attachmentIds,
  attachmentEntries,
  attachmentError,
  attachmentBusy,
  mode,
  saveStatus,
  saveError,
  notice,
  hasConflict,
  conflictVersions,
  conflictSaving,
  conflictError,
  onTitleChange,
  onBodyChange,
  onModeChange,
  onBack,
  onRetrySave,
  onCompareVersions,
  onCloseCompare,
  onAttachPick,
  onAttachFiles,
  onExportAttachment,
  onRemoveAttachment,
  onSend,
  onRequestDelete,
  onKeepVersion,
  onSaveCombined,
  className,
}: {
  title: string;
  body: string;
  attachmentIds: readonly string[];
  attachmentEntries: ReadonlyMap<string, AttachmentEntry>;
  attachmentError: string | undefined;
  attachmentBusy: boolean;
  mode: 'edit' | 'preview';
  saveStatus: SaveStatus;
  saveError: string | undefined;
  notice: string | undefined;
  hasConflict: boolean;
  conflictVersions: readonly ConflictVersion[] | undefined;
  conflictSaving: boolean;
  conflictError: string | undefined;
  onTitleChange: (value: string) => void;
  onBodyChange: (value: string) => void;
  onModeChange: (mode: 'edit' | 'preview') => void;
  onBack: () => void;
  onRetrySave: () => void;
  onCompareVersions: () => void;
  onCloseCompare: () => void;
  onAttachPick: () => void;
  onAttachFiles: (files: File[], cursor?: { start: number; end: number }) => void;
  onExportAttachment: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  onSend: () => void;
  onRequestDelete: () => void;
  onKeepVersion: (data: NoteData) => void;
  onSaveCombined: (data: { title: string; body: string; attachments: string[] }) => void;
  className?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);

  const showingCompare = Boolean(conflictVersions && conflictVersions.length > 1);

  const statusText =
    saveStatus === 'saving'
      ? 'Saving...'
      : saveStatus === 'saved'
        ? 'Saved'
        : saveStatus === 'unsaved'
          ? 'Unsaved'
          : saveStatus === 'error'
            ? 'Save failed'
            : '';

  const applyFormat = (marker: string, placeholder: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const edit = wrapSelection(body, start, end, marker, placeholder);
    onBodyChange(edit.text);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'b') {
        event.preventDefault();
        applyFormat('**', 'bold text');
      } else if (key === 'i') {
        event.preventDefault();
        applyFormat('*', 'italic text');
      }
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length === 0) return;
    event.preventDefault();
    const textarea = textareaRef.current;
    const cursor = textarea
      ? { start: textarea.selectionStart, end: textarea.selectionEnd }
      : undefined;
    onAttachFiles(files, cursor);
  };

  const hasDraggedFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const handleDragEnter = (event: DragEvent) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current += 1;
    setDragging(true);
  };

  const handleDragOver = (event: DragEvent) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: DragEvent) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const handleDrop = (event: DragEvent) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDragging(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    const textarea = textareaRef.current;
    const cursor = textarea
      ? { start: textarea.selectionStart, end: textarea.selectionEnd }
      : undefined;
    onAttachFiles(files, cursor);
  };

  return (
    <div
      className={cn(
        'relative flex min-h-0 flex-1 flex-col bg-background',
        dragging && 'ring-2 ring-inset ring-primary',
        className,
      )}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-card/85 px-3 py-2.5 backdrop-blur-xs sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label="Back to notes"
            className="md:hidden"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Button>

          {!showingCompare ? (
            <div
              role="group"
              aria-label="Editor mode"
              className="inline-flex items-center rounded-md border border-border bg-muted p-0.5"
            >
              <button
                type="button"
                aria-pressed={mode === 'edit'}
                onClick={() => onModeChange('edit')}
                className={cn(
                  'rounded-[9px] px-3 py-1 text-xs font-semibold transition-[background-color,color,box-shadow] cursor-pointer [@media(pointer:coarse)]:min-h-9',
                  mode === 'edit'
                    ? 'bg-card text-foreground shadow-[var(--sandook-shadow-xs)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Edit
              </button>
              <button
                type="button"
                aria-pressed={mode === 'preview'}
                onClick={() => onModeChange('preview')}
                className={cn(
                  'rounded-[9px] px-3 py-1 text-xs font-semibold transition-[background-color,color,box-shadow] cursor-pointer [@media(pointer:coarse)]:min-h-9',
                  mode === 'preview'
                    ? 'bg-card text-foreground shadow-[var(--sandook-shadow-xs)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Preview
              </button>
            </div>
          ) : null}

          {statusText ? (
            <span
              role={saveStatus === 'error' ? 'status' : undefined}
              aria-live="polite"
              className={cn(
                'inline-flex items-center gap-1.5 truncate rounded-full px-2.5 py-0.5 text-xs font-semibold',
                saveStatus === 'error'
                  ? 'bg-destructive-soft text-destructive'
                  : saveStatus === 'saved'
                    ? 'bg-success-soft text-success'
                    : 'bg-muted text-muted-foreground',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  saveStatus === 'error'
                    ? 'bg-destructive'
                    : saveStatus === 'saved'
                      ? 'bg-success'
                      : 'bg-warning',
                )}
              />
              {statusText}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          {!showingCompare ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={attachmentBusy}
                onClick={onAttachPick}
                aria-label="Attach file"
                title="Attach file"
              >
                <Paperclip className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Attach</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onSend}
                aria-label="Send note"
                title="Send note to another app"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Send</span>
              </Button>
            </>
          ) : null}
          <Button
            variant="quiet-destructive"
            size="icon"
            onClick={onRequestDelete}
            aria-label="Delete note"
            title="Delete note"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </header>

      {saveError && !showingCompare ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/40 bg-destructive-soft px-4 py-2 text-xs text-destructive sm:px-6"
        >
          <span>{saveError}</span>
          <Button variant="outline" size="sm" onClick={onRetrySave}>
            Retry
          </Button>
        </div>
      ) : null}

      {notice && !showingCompare ? (
        <div
          role="status"
          className="border-b border-warning/40 bg-warning-soft px-4 py-2 text-xs text-warning sm:px-6"
        >
          {notice}
        </div>
      ) : null}

      {hasConflict && !showingCompare ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/40 bg-warning-soft px-4 py-2 text-xs text-warning sm:px-6"
        >
          <span>This note has another version. Your changes are kept.</span>
          <Button variant="outline" size="sm" onClick={onCompareVersions}>
            Compare versions
          </Button>
        </div>
      ) : null}

      {showingCompare && conflictVersions ? (
        <ConflictView
          versions={conflictVersions}
          saving={conflictSaving}
          error={conflictError}
          onKeep={onKeepVersion}
          onSaveCombined={onSaveCombined}
          onClose={onCloseCompare}
        />
      ) : mode === 'edit' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4 sm:px-6 sm:py-6">
          <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 rounded-lg border border-border/80 bg-card px-5 py-6 shadow-[var(--sandook-shadow-sm)] sm:px-9 sm:py-8">
            <input
              type="text"
              value={title}
              maxLength={300}
              onChange={(event) => onTitleChange(event.target.value)}
              placeholder="Title"
              aria-label="Note title"
              className="w-full bg-transparent text-3xl font-extrabold tracking-tight text-foreground placeholder:text-muted-foreground/65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            <textarea
              ref={textareaRef}
              value={body}
              onChange={(event) => onBodyChange(event.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder="Write in Markdown..."
              aria-label="Note body"
              aria-keyshortcuts="Control+B Meta+B Control+I Meta+I"
              className="min-h-[18rem] w-full flex-1 resize-none bg-transparent font-sans text-[15.5px] leading-[1.7] text-foreground placeholder:text-muted-foreground/65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4 sm:px-6 sm:py-6">
          <article className="mx-auto flex w-full max-w-3xl flex-col gap-4 rounded-lg border border-border/80 bg-card px-5 py-6 shadow-[var(--sandook-shadow-sm)] sm:px-9 sm:py-8">
            <h1 className="border-b border-border/80 pb-3 text-3xl font-extrabold tracking-tight text-foreground">
              {displayTitle(title, body)}
            </h1>
            <MarkdownView source={body} attachments={attachmentEntries} />
          </article>
        </div>
      )}

      {!showingCompare ? (
        <AttachmentsBar
          attachmentIds={attachmentIds}
          entries={attachmentEntries}
          error={attachmentError}
          disabled={attachmentBusy}
          onExport={onExportAttachment}
          onRemove={onRemoveAttachment}
        />
      ) : null}

      {dragging ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-primary-soft/65"
        >
          <p className="rounded-lg border border-primary bg-card px-5 py-3 text-sm font-semibold text-foreground shadow-[var(--sandook-shadow-md)]">
            Drop files to attach to this note
          </p>
        </div>
      ) : null}
    </div>
  );
}
