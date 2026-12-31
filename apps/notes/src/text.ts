import {
  MAX_RECORD_BYTES,
  MAX_TITLE_LENGTH,
  type NoteData,
  type NoteRecord,
  type NotesRoute,
} from './types';

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

export function recordByteLength(data: NoteData): number {
  return utf8ByteLength(JSON.stringify(data));
}

export function checkNoteSize(data: NoteData): string | undefined {
  if (recordByteLength(data) > MAX_RECORD_BYTES) {
    return 'This note is larger than the 1 MB limit. Put large content in a file instead.';
  }
  return undefined;
}

export function truncateTitle(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_TITLE_LENGTH) return trimmed;
  return trimmed.slice(0, MAX_TITLE_LENGTH).trimEnd();
}

/** Extracts a title from the first Markdown heading or first non-empty line. */
export function deriveTitle(body: string): string {
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    const candidate = (heading?.[1] ?? line).replace(/\s+/g, ' ').trim();
    if (candidate) return truncateTitle(candidate);
  }
  return '';
}

export function displayTitle(title: string, body = ''): string {
  const explicit = title.trim();
  if (explicit) return explicit;
  const derived = deriveTitle(body);
  return derived || 'Untitled';
}

export function noteExcerpt(body: string, maxLength = 140): string {
  const plain = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[(?:\\.|[^\]\\])*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, maxLength - 1).trimEnd()}…`;
}

export function isNoteEmpty(note: {
  title: string;
  body: string;
  attachments?: readonly string[];
}): boolean {
  return !note.title.trim() && !note.body.trim() && (note.attachments?.length ?? 0) === 0;
}

export function toMarkdownExport(title: string, body: string): string {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) return body;
  const trimmedBody = body.trimStart();
  if (!trimmedBody) return `# ${trimmedTitle}\n`;
  if (trimmedBody.startsWith(`# ${trimmedTitle}\n`) || trimmedBody === `# ${trimmedTitle}`) {
    return body;
  }
  return `# ${trimmedTitle}\n\n${body}`;
}

export function sortNotesNewestFirst(notes: readonly NoteRecord[]): NoteRecord[] {
  return [...notes].sort(
    (a, b) => b.data.createdAt - a.data.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
}

export function formatNoteRoute(id: string): string {
  return `/note/${encodeURIComponent(id)}`;
}

export function parseRoute(path: string): NotesRoute {
  const clean = path.split(/[?#]/, 1)[0]?.replace(/\/+$/, '') || '/';
  if (clean.startsWith('/note/')) {
    const rawId = clean.slice('/note/'.length);
    if (rawId && !rawId.includes('/')) {
      try {
        return { view: 'note', id: decodeURIComponent(rawId) };
      } catch {
        return { view: 'list' };
      }
    }
  }
  return { view: 'list' };
}

export function routeToNoteId(route: string): string | undefined {
  const parsed = parseRoute(route);
  return parsed.view === 'note' ? parsed.id : undefined;
}

export function formatTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['B', 'KB', 'MB', 'GB'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}
