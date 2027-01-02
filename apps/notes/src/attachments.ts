import { ATTACHMENT_SCHEME, parseAttachmentUrl } from '@sandook/ui/markdown';
import type { NoteRecord } from './types';

export function attachmentUrl(fileId: string): string {
  return `${ATTACHMENT_SCHEME}${encodeURIComponent(fileId)}`;
}

export function isImageMime(mime: string): boolean {
  return mime.trim().toLowerCase().startsWith('image/');
}

function escapeAltText(name: string): string {
  return name.replace(/[\\[\]]/g, '\\$&').replace(/\r?\n/g, ' ');
}

export function imageMarkdown(name: string, fileId: string): string {
  return `![${escapeAltText(name)}](${attachmentUrl(fileId)})`;
}

export function dedupeIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

const IMAGE_MD_RE = /!\[(?:\\.|[^\]\\])*\]\((attachment:[^)\s]+)\)/gi;

export function extractAttachmentIds(body: string): string[] {
  const ids: string[] = [];
  for (const match of body.matchAll(IMAGE_MD_RE)) {
    const raw = match[1];
    if (!raw) continue;
    const id = parseAttachmentUrl(raw);
    if (id) ids.push(id);
  }
  return dedupeIds(ids);
}

export function removeAttachmentRef(body: string, fileId: string): string {
  const target = attachmentUrl(fileId);
  const rawTarget = `${ATTACHMENT_SCHEME}${fileId}`;
  const lines = body.split(/\r?\n/);
  const result: string[] = [];
  for (const line of lines) {
    let removedFromLine = false;
    const stripped = line.replace(/!\[(?:\\.|[^\]\\])*\]\(([^)\s]+)\)/g, (full, url: string) => {
      const trimmed = url.trim();
      if (trimmed === target || trimmed === rawTarget) {
        removedFromLine = true;
        return '';
      }
      return full;
    });
    if (removedFromLine && stripped.trim() === '') continue;
    result.push(stripped);
  }
  return result.join('\n').trimEnd();
}

export function isAttachmentUsedByOtherNotes(
  notes: readonly NoteRecord[],
  fileId: string,
  excludeNoteId: string,
): boolean {
  return notes.some(
    (note) => note.id !== excludeNoteId && (note.data.attachments?.includes(fileId) ?? false),
  );
}
