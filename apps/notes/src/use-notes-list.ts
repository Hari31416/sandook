import { SdkError, type Sdk } from '@sandook/sdk';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SearchItem } from './notes-list';
import { routeToNoteId, sortNotesNewestFirst } from './text';
import {
  NOTES_COLLECTION,
  PAGE_SIZE,
  SEARCH_DELAY_MS,
  type NoteData,
  type NoteRecord,
} from './types';

function errorText(err: unknown, fallback: string): string {
  if (err instanceof SdkError && err.message && err.message !== err.code) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/**
 * Loads paginated notes while preserving how many notes the user has already loaded across
 * refreshes triggered by saves and watch events. Also manages debounced search.
 */
export function useNotesList(sdk: Sdk, mountedRef: { current: boolean }) {
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchItems, setSearchItems] = useState<SearchItem[] | undefined>(undefined);
  const [searching, setSearching] = useState(false);

  const targetCountRef = useRef(PAGE_SIZE);
  const notesRef = useRef<NoteRecord[]>([]);
  const searchQueryRef = useRef('');
  const searchSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);

  notesRef.current = notes;
  searchQueryRef.current = searchQuery;

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const wanted = Math.max(PAGE_SIZE, targetCountRef.current);
    try {
      const collected = new Map<string, NoteRecord>();
      let cursor: string | undefined;

      do {
        const remaining = Math.max(1, wanted - collected.size);
        const limit = Math.min(remaining, 1000);
        const page = await sdk.records.list<NoteData>(NOTES_COLLECTION, {
          index: 'createdAt',
          order: 'desc',
          limit,
          ...(cursor ? { cursor } : {}),
        });
        if (!mountedRef.current || seq !== refreshSeqRef.current) return;
        for (const item of page.items) collected.set(item.id, item);
        cursor = page.next;
      } while (cursor && collected.size < wanted);

      const sorted = sortNotesNewestFirst([...collected.values()]);
      setNotes(sorted);
      setNextCursor(cursor);
      setError(undefined);
    } catch (err) {
      if (!mountedRef.current || seq !== refreshSeqRef.current) return;
      setError(errorText(err, 'Could not load notes.'));
    } finally {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        setLoading(false);
      }
    }
  }, [mountedRef, sdk]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await sdk.records.list<NoteData>(NOTES_COLLECTION, {
        index: 'createdAt',
        order: 'desc',
        limit: PAGE_SIZE,
        cursor: nextCursor,
      });
      if (!mountedRef.current) return;
      const byId = new Map(notesRef.current.map((item) => [item.id, item]));
      for (const item of page.items) byId.set(item.id, item);
      const merged = sortNotesNewestFirst([...byId.values()]);
      targetCountRef.current = Math.max(targetCountRef.current, merged.length);
      setNotes(merged);
      setNextCursor(page.next);
      setError(undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(errorText(err, 'Could not load more notes.'));
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  }, [loadingMore, mountedRef, nextCursor, sdk]);

  const runSearch = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      const seq = ++searchSeqRef.current;
      if (!trimmed) {
        setSearchItems(undefined);
        setSearching(false);
        return;
      }
      setSearching(true);
      try {
        const hits = await sdk.search.query(trimmed, { limit: 100 });
        if (!mountedRef.current || seq !== searchSeqRef.current) return;
        const known = new Map(notesRef.current.map((note) => [note.id, note]));
        const items: SearchItem[] = [];
        const seen = new Set<string>();
        for (const hit of hits) {
          const id = routeToNoteId(hit.route);
          if (!id || seen.has(id)) continue;
          seen.add(id);
          items.push({
            id,
            title: hit.title,
            snippet: hit.snippet,
            conflict: known.get(id)?.conflict ?? false,
          });
        }
        setSearchItems(items);
        setError(undefined);
      } catch (err) {
        if (!mountedRef.current || seq !== searchSeqRef.current) return;
        setError(errorText(err, 'Search failed.'));
      } finally {
        if (mountedRef.current && seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [mountedRef, sdk],
  );

  const refreshSearchIfActive = useCallback(() => {
    if (searchQueryRef.current.trim()) {
      void runSearch(searchQueryRef.current);
    }
  }, [runSearch]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setSearchItems(undefined);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      void runSearch(trimmed);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [runSearch, searchQuery]);

  return {
    notes,
    nextCursor,
    loading,
    loadingMore,
    error,
    searchQuery,
    setSearchQuery,
    searchItems,
    searching,
    refresh,
    loadMore,
    refreshSearchIfActive,
  };
}
