import type { Rec } from '@sandook/sdk';

export const NOTES_COLLECTION = 'notes';
export const VIEW_COLLECTION = 'view';
export const VIEW_RECORD_ID = 'state';

export const MAX_TITLE_LENGTH = 300;
export const MAX_RECORD_BYTES = 1024 * 1024;
export const PAGE_SIZE = 50;
export const AUTOSAVE_DELAY_MS = 450;
export const SEARCH_DELAY_MS = 150;

export interface NoteData {
  title: string;
  body: string;
  createdAt: number;
  attachments?: string[];
}

export interface ViewData {
  lastOpened?: string;
}

export type NoteRecord = Rec<NoteData>;

export type NotesRoute = { view: 'list' } | { view: 'note'; id: string };
