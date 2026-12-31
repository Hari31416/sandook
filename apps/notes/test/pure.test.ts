import { describe, expect, it } from 'vitest';
import {
  attachmentUrl,
  extractAttachmentIds,
  imageMarkdown,
  isAttachmentUsedByOtherNotes,
  isImageMime,
  parseAttachmentUrl,
  removeAttachmentRef,
} from '../src/attachments';
import { diffLines } from '../src/diff';
import { insertTextAtCursor, wrapSelection } from '../src/editor-commands';
import { createNoteFromItems } from '../src/logic';
import { classifyImageSrc, safeHref } from '../src/markdown';
import {
  checkNoteSize,
  deriveTitle,
  displayTitle,
  formatNoteRoute,
  isNoteEmpty,
  noteExcerpt,
  parseRoute,
  sortNotesNewestFirst,
  toMarkdownExport,
} from '../src/text';
import {
  MAX_RECORD_BYTES,
  MAX_TITLE_LENGTH,
  NOTES_COLLECTION,
  type NoteRecord,
} from '../src/types';

describe('text helpers', () => {
  it('derives titles from headings or first non-empty lines', () => {
    expect(deriveTitle('\n\n# Field Notes\nBody text')).toBe('Field Notes');
    expect(deriveTitle('### Subheading ###\nMore')).toBe('Subheading');
    expect(deriveTitle('  Plain first line  \nSecond')).toBe('Plain first line');
    expect(deriveTitle('   \n  ')).toBe('');
    expect(deriveTitle('x'.repeat(MAX_TITLE_LENGTH + 50)).length).toBe(MAX_TITLE_LENGTH);
  });

  it('displays explicit title, derived title, or Untitled', () => {
    expect(displayTitle('My Title', '# Ignored')).toBe('My Title');
    expect(displayTitle('  ', '# Derived')).toBe('Derived');
    expect(displayTitle('', '   ')).toBe('Untitled');
  });

  it('strips markdown syntax for excerpts and truncates cleanly', () => {
    const excerpt = noteExcerpt('# Heading\nSome **bold** [link](https://example.com) and `code`');
    expect(excerpt).toBe('Heading Some bold link and code');
    expect(noteExcerpt('a'.repeat(200), 20).length).toBe(20);
  });

  it('detects empty notes including attachments', () => {
    expect(isNoteEmpty({ title: '', body: '  \n ' })).toBe(true);
    expect(isNoteEmpty({ title: 'Hi', body: '' })).toBe(false);
    expect(isNoteEmpty({ title: '', body: '', attachments: ['f1'] })).toBe(false);
  });

  it('enforces the 1 MB record limit', () => {
    expect(checkNoteSize({ title: 'ok', body: 'hello', createdAt: 1 })).toBeUndefined();
    const message = checkNoteSize({
      title: 'huge',
      body: 'a'.repeat(MAX_RECORD_BYTES),
      createdAt: 1,
    });
    expect(message).toMatch(/1 MB/);
  });

  it('parses and formats note routes safely', () => {
    expect(parseRoute('/')).toEqual({ view: 'list' });
    expect(parseRoute('/note/abc%20123')).toEqual({ view: 'note', id: 'abc 123' });
    expect(formatNoteRoute('abc 123')).toBe('/note/abc%20123');
    expect(parseRoute('/note/%E0%A4%A')).toEqual({ view: 'list' });
    expect(parseRoute('/note/a/b')).toEqual({ view: 'list' });
  });

  it('formats markdown exports without duplicating matching heading', () => {
    expect(toMarkdownExport('Title', 'Body')).toBe('# Title\n\nBody');
    expect(toMarkdownExport('Title', '# Title\n\nBody')).toBe('# Title\n\nBody');
    expect(toMarkdownExport('', 'Body')).toBe('Body');
  });

  it('sorts notes newest first', () => {
    const make = (id: string, createdAt: number): NoteRecord => ({
      id,
      data: { title: id, body: '', createdAt },
      updatedAt: createdAt,
      base: 'b',
      conflict: false,
    });
    expect(
      sortNotesNewestFirst([make('a', 10), make('b', 30), make('c', 20)]).map((n) => n.id),
    ).toEqual(['b', 'c', 'a']);
  });
});

describe('attachment helpers', () => {
  it('round-trips attachment URLs and extracts IDs', () => {
    const url = attachmentUrl('id/with space');
    expect(parseAttachmentUrl(url)).toBe('id/with space');
    expect(parseAttachmentUrl('https://example.com/a.png')).toBeUndefined();
    const md = imageMarkdown('photo [1].png', 'file-1');
    expect(md).toBe('![photo \\[1\\].png](attachment:file-1)');
    expect(extractAttachmentIds(`Intro\n${md}\n${md}`)).toEqual(['file-1']);
  });

  it('removes attachment markdown references without leaving extra blank lines', () => {
    const body = 'Before\n![a](attachment:f1)\n\nAfter';
    expect(removeAttachmentRef(body, 'f1')).toBe('Before\n\nAfter');
  });

  it('detects shared attachment usage across other notes', () => {
    const notes: NoteRecord[] = [
      {
        id: 'n1',
        data: { title: '', body: '', createdAt: 1, attachments: ['f1'] },
        updatedAt: 1,
        base: '1',
        conflict: false,
      },
      {
        id: 'n2',
        data: { title: '', body: '', createdAt: 2, attachments: ['f1', 'f2'] },
        updatedAt: 2,
        base: '2',
        conflict: false,
      },
    ];
    expect(isAttachmentUsedByOtherNotes(notes, 'f1', 'n1')).toBe(true);
    expect(isAttachmentUsedByOtherNotes(notes, 'f2', 'n2')).toBe(false);
    expect(isImageMime('image/PNG')).toBe(true);
    expect(isImageMime('application/pdf')).toBe(false);
  });
});

describe('markdown safety', () => {
  it('allows only http, https, and mailto links', () => {
    expect(safeHref('https://example.com/path')).toBe('https://example.com/path');
    expect(safeHref('http://example.com')).toBe('http://example.com/');
    expect(safeHref('mailto:test@example.com')).toBe('mailto:test@example.com');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('JAVASCRIPT:alert(1)')).toBeUndefined();
    expect(safeHref('java\tscript:alert(1)')).toBeUndefined();
    expect(safeHref('vbscript:msgbox(1)')).toBeUndefined();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(safeHref('//evil.example')).toBeUndefined();
    expect(safeHref('/relative')).toBeUndefined();
  });

  it('blocks remote and data images while allowing local attachments', () => {
    expect(classifyImageSrc('https://evil.example/pixel.png')).toEqual({
      kind: 'blocked',
      rawUrl: 'https://evil.example/pixel.png',
    });
    expect(classifyImageSrc('data:image/png;base64,AAAA')).toEqual({
      kind: 'blocked',
      rawUrl: 'data:image/png;base64,AAAA',
    });
    expect(classifyImageSrc('attachment:abc-123')).toEqual({
      kind: 'attachment',
      fileId: 'abc-123',
    });
  });
});

describe('diffLines', () => {
  it('highlights added and removed lines while preserving shared lines', () => {
    expect(diffLines('a\nb\nc', 'a\nb\nc')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'same', text: 'b' },
      { kind: 'same', text: 'c' },
    ]);
    expect(diffLines('a\nold\nc', 'a\nnew\nc')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'old' },
      { kind: 'added', text: 'new' },
      { kind: 'same', text: 'c' },
    ]);
  });
});

describe('editor commands', () => {
  it('wraps and toggles bold and italic', () => {
    expect(wrapSelection('hello world', 6, 11, '**', 'bold')).toEqual({
      text: 'hello **world**',
      selectionStart: 8,
      selectionEnd: 13,
    });
    expect(wrapSelection('hello **world**', 8, 13, '**', 'bold')).toEqual({
      text: 'hello world',
      selectionStart: 6,
      selectionEnd: 11,
    });
    expect(wrapSelection('hello **world**', 8, 13, '*', 'italic')).toEqual({
      text: 'hello ***world***',
      selectionStart: 9,
      selectionEnd: 14,
    });
    expect(insertTextAtCursor('top', 3, 3, '![a](attachment:1)')).toEqual({
      text: 'top\n![a](attachment:1)',
      selectionStart: 22,
      selectionEnd: 22,
    });
  });
});

describe('create action logic', () => {
  it('creates a note in one batch and returns its route', async () => {
    const writes: unknown[] = [];
    const result = await createNoteFromItems(
      [{ kind: 'text', mime: 'text/markdown', text: '# Shopping\n\n- Milk' }],
      {
        signal: new AbortController().signal,
        sdk: {
          records: {
            batch: async (w) => {
              writes.push(...w);
            },
          },
        },
      },
    );
    expect(result.open).toMatch(/^\/note\//);
    expect(writes).toHaveLength(1);
    const write = writes[0] as {
      op: string;
      collection: string;
      data: { title: string; body: string };
    };
    expect(write.op).toBe('put');
    expect(write.collection).toBe(NOTES_COLLECTION);
    expect(write.data.title).toBe('Shopping');
    expect(write.data.body).toBe('# Shopping\n\n- Milk');
  });

  it('rejects oversized text with a 1 MB limit message and unsupported items', async () => {
    const ctx = {
      signal: new AbortController().signal,
      sdk: { records: { batch: async () => {} } },
    };
    await expect(
      createNoteFromItems(
        [{ kind: 'text', mime: 'text/plain', text: 'a'.repeat(MAX_RECORD_BYTES) }],
        ctx,
      ),
    ).rejects.toThrow(/1 MB/);
    await expect(
      createNoteFromItems([{ kind: 'file', mime: 'application/pdf', fileId: 'f1' }], ctx),
    ).rejects.toThrow(/text or Markdown/);
  });
});
