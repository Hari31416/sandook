import { Button, cn, Input } from '@sandook/ui';
import { Plus, Search, X } from 'lucide-react';
import type { RefObject } from 'react';
import { displayTitle, noteExcerpt } from './text';
import type { NoteRecord } from './types';

export interface SearchItem {
  id: string;
  title: string;
  snippet: string;
  conflict?: boolean;
}

export function NotesList({
  notes,
  searchItems,
  searchQuery,
  searchInputRef,
  activeNoteId,
  loading,
  loadingMore,
  searching,
  hasMore,
  error,
  onSearchChange,
  onNewNote,
  onSelectNote,
  onLoadMore,
  className,
}: {
  notes: readonly NoteRecord[];
  searchItems: readonly SearchItem[] | undefined;
  searchQuery: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  activeNoteId: string | undefined;
  loading: boolean;
  loadingMore: boolean;
  searching: boolean;
  hasMore: boolean;
  error: string | undefined;
  onSearchChange: (value: string) => void;
  onNewNote: () => void;
  onSelectNote: (id: string) => void;
  onLoadMore: () => void;
  className?: string;
}) {
  const isSearching = searchQuery.trim().length > 0;

  return (
    <div
      className={cn(
        'flex min-h-0 flex-col border-border bg-card/70 md:w-72 md:shrink-0 md:border-r lg:w-80',
        className,
      )}
    >
      <div className="flex flex-col gap-3 border-b border-border/80 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold tracking-tight text-foreground">Notes</h1>
          <Button
            size="sm"
            onClick={onNewNote}
            aria-keyshortcuts="Control+Alt+N Meta+Alt+N"
            title="New note (Ctrl/Cmd+Alt+N)"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New note
          </Button>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search notes"
            aria-label="Search notes"
            aria-keyshortcuts="/ Control+Shift+F Meta+Shift+F"
            className="pl-9 pr-8"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                searchInputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {error ? (
          <p role="alert" className="p-3 text-sm font-medium text-destructive">
            {error}
          </p>
        ) : isSearching ? (
          searching ? (
            <p className="p-3 text-sm text-muted-foreground" aria-live="polite">
              Searching...
            </p>
          ) : searchItems && searchItems.length > 0 ? (
            <ul aria-label="Search results" className="flex flex-col gap-1">
              {searchItems.map((item) => {
                const selected = item.id === activeNoteId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelectNote(item.id)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 rounded-md border px-3.5 py-2.5 text-left transition-[background-color,border-color,box-shadow] cursor-pointer [@media(pointer:coarse)]:min-h-11',
                        selected
                          ? 'border-primary/35 bg-primary-soft/80 text-foreground shadow-[var(--sandook-shadow-xs)]'
                          : 'border-transparent hover:bg-secondary/75',
                      )}
                    >
                      <span className="truncate text-sm font-bold text-foreground">
                        {item.title || 'Untitled'}
                      </span>
                      {item.snippet ? (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {item.snippet}
                        </span>
                      ) : null}
                      {item.conflict ? (
                        <span className="mt-0.5 w-fit rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-bold text-warning">
                          Conflict
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="p-3 text-sm text-muted-foreground">No matching notes.</p>
          )
        ) : loading ? (
          <p className="p-3 text-sm text-muted-foreground" aria-live="polite">
            Loading notes...
          </p>
        ) : notes.length === 0 ? (
          <div className="flex flex-col gap-1 p-4 text-center">
            <p className="text-sm font-medium text-muted-foreground">No notes yet.</p>
            <p className="text-xs text-muted-foreground/80">
              Start a fresh page with the button above.
            </p>
          </div>
        ) : (
          <>
            <ul aria-label="Notes" className="flex flex-col gap-1">
              {notes.map((note) => {
                const selected = note.id === activeNoteId;
                const title = displayTitle(note.data.title, note.data.body);
                const excerpt = noteExcerpt(note.data.body);
                return (
                  <li key={note.id}>
                    <button
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelectNote(note.id)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 rounded-md border px-3.5 py-2.5 text-left transition-[background-color,border-color,box-shadow] cursor-pointer [@media(pointer:coarse)]:min-h-11',
                        selected
                          ? 'border-primary/35 bg-primary-soft/80 text-foreground shadow-[var(--sandook-shadow-xs)]'
                          : 'border-transparent hover:bg-secondary/75',
                      )}
                    >
                      <span className="truncate text-sm font-bold text-foreground">{title}</span>
                      {excerpt ? (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {excerpt}
                        </span>
                      ) : null}
                      {note.conflict ? (
                        <span className="mt-0.5 w-fit rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-bold text-warning">
                          Conflict
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>

            {hasMore ? (
              <div className="p-2 pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                >
                  {loadingMore ? 'Loading...' : 'Load more'}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
