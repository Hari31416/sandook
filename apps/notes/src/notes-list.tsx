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
        'flex min-h-0 flex-col border-border bg-card md:w-72 md:shrink-0 md:border-r lg:w-80',
        className,
      )}
    >
      <div className="flex flex-col gap-3 border-b border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Notes</h1>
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
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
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
            className="pl-8 pr-8"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                searchInputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <p role="alert" className="p-4 text-sm text-destructive">
            {error}
          </p>
        ) : isSearching ? (
          searching ? (
            <p className="p-4 text-sm text-muted-foreground" aria-live="polite">
              Searching...
            </p>
          ) : searchItems && searchItems.length > 0 ? (
            <ul aria-label="Search results" className="divide-y divide-border">
              {searchItems.map((item) => {
                const selected = item.id === activeNoteId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelectNote(item.id)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 border-l-2 px-3.5 py-3 text-left transition-colors cursor-pointer [@media(pointer:coarse)]:min-h-11',
                        selected
                          ? 'border-l-primary bg-primary-soft/70 text-foreground'
                          : 'border-l-transparent hover:bg-secondary/70',
                      )}
                    >
                      <span className="truncate text-sm font-semibold text-foreground">
                        {item.title || 'Untitled'}
                      </span>
                      {item.snippet ? (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {item.snippet}
                        </span>
                      ) : null}
                      {item.conflict ? (
                        <span className="text-xs font-medium text-warning">Conflict</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="p-4 text-sm text-muted-foreground">No matching notes.</p>
          )
        ) : loading ? (
          <p className="p-4 text-sm text-muted-foreground" aria-live="polite">
            Loading notes...
          </p>
        ) : notes.length === 0 ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="text-sm text-muted-foreground">No notes yet.</p>
          </div>
        ) : (
          <>
            <ul aria-label="Notes" className="divide-y divide-border">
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
                        'flex w-full flex-col gap-0.5 border-l-2 px-3.5 py-3 text-left transition-colors cursor-pointer [@media(pointer:coarse)]:min-h-11',
                        selected
                          ? 'border-l-primary bg-primary-soft/70 text-foreground'
                          : 'border-l-transparent hover:bg-secondary/70',
                      )}
                    >
                      <span className="truncate text-sm font-semibold text-foreground">
                        {title}
                      </span>
                      {excerpt ? (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {excerpt}
                        </span>
                      ) : null}
                      {note.conflict ? (
                        <span className="text-xs font-medium text-warning">Conflict</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>

            {hasMore ? (
              <div className="border-t border-border p-3">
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
