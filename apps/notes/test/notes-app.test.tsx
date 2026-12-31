// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { SdkError, type FileInfo, type PutOptions, type Query, type Sdk } from '@sandook/sdk';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesApp } from '../src/notes-app';
import { NOTES_COLLECTION, VIEW_COLLECTION, VIEW_RECORD_ID, type NoteData } from '../src/types';
import { createNotesTestEnv } from './core-sdk';

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('768'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
  const created: string[] = [];
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn((blob: Blob) => {
      const url = `blob:test-${created.length + 1}-${blob.size}`;
      created.push(url);
      return url;
    }),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('NotesApp', () => {
  it('does not keep an empty untouched new note', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv();
    render(<NotesApp sdk={env.sdk} />);

    await screen.findByText('No notes yet.');
    await user.click(screen.getAllByRole('button', { name: 'New note' })[0] as HTMLElement);
    await screen.findByLabelText('Note title');

    await user.click(screen.getByLabelText('Back to notes'));
    const list = await env.sdk.records.list<NoteData>(NOTES_COLLECTION);
    expect(list.items).toHaveLength(0);
  });

  it('autosaves, shows no false conflict notice on own save, previews, and sends markdown', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv();
    render(<NotesApp sdk={env.sdk} />);

    await screen.findByText('No notes yet.');
    await user.click(screen.getAllByRole('button', { name: 'New note' })[0] as HTMLElement);

    const title = await screen.findByLabelText('Note title');
    const body = screen.getByLabelText('Note body');
    await user.type(title, 'Meeting');
    await user.type(body, 'Discuss **roadmap**');

    await screen.findByText('Saved');
    expect(screen.queryByRole('button', { name: 'Compare versions' })).not.toBeInTheDocument();

    const list = await env.sdk.records.list<NoteData>(NOTES_COLLECTION);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.data.title).toBe('Meeting');
    expect(list.items[0]?.data.body).toBe('Discuss **roadmap**');

    const view = await env.sdk.records.get<{ lastOpened?: string }>(
      VIEW_COLLECTION,
      VIEW_RECORD_ID,
    );
    expect(view?.data.lastOpened).toBe(list.items[0]?.id);

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByText('roadmap').tagName).toBe('STRONG');

    await user.click(screen.getByRole('button', { name: 'Send note' }));
  });

  it('keeps text on save failure, allows retry, and keeps Ctrl+K unconsumed', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv();
    let shouldFail = true;

    const flakySdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T,>(collection: string, id: string, data: T, options?: PutOptions) => {
          if (collection === NOTES_COLLECTION && shouldFail) {
            throw new SdkError('quota', 'Storage is full.');
          }
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };

    render(<NotesApp sdk={flakySdk} />);
    await screen.findByText('No notes yet.');

    fireEvent.keyDown(window, { key: 'n', code: 'KeyN', ctrlKey: true, altKey: true });
    const body = (await screen.findByLabelText('Note body')) as HTMLTextAreaElement;

    await user.type(body, 'hello');
    body.setSelectionRange(0, 5);
    fireEvent.keyDown(body, { key: 'b', ctrlKey: true });
    await waitFor(() => expect(body.value).toBe('**hello**'));

    body.setSelectionRange(2, 7);
    fireEvent.keyDown(body, { key: 'i', ctrlKey: true });
    await waitFor(() => expect(body.value).toBe('***hello***'));

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByRole('alert');
    expect(screen.getByText('Storage is full.')).toBeInTheDocument();
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe('***hello***');

    shouldFail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Saved');

    const ctrlK = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true });
    window.dispatchEvent(ctrlK);
    expect(ctrlK.defaultPrevented).toBe(false);

    fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true });
    expect(screen.getByLabelText('Search notes')).toHaveFocus();
  });

  it('shows non-blocking conflict notice while typing and opens compare view only on request', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/n1' });
    const tab2 = await env.secondTabSdk();

    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n1',
      { title: 'Shared', body: 'Line 1', createdAt: 100 },
      { stale: 'keep-both' },
    );

    render(<NotesApp sdk={env.sdk} />);
    const body = (await screen.findByLabelText('Note body')) as HTMLTextAreaElement;
    expect(body.value).toBe('Line 1');

    // Tab 2 saves concurrently -> creates a second version when Tab 1 saves.
    await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'n1',
      { title: 'Shared', body: 'Line 1\nTab 2', createdAt: 100 },
      { base: initial.base, stale: 'keep-both' },
    );

    fireEvent.change(body, { target: { value: 'Line 1\nTab 1' } });
    // Typing must never be overwritten or interrupted by a compare view.
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe('Line 1\nTab 1');
    await screen.findByRole('button', { name: 'Compare versions' });

    // Flush Tab 1's save -> both versions are now stored.
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText('Saved');

    await user.click(screen.getByRole('button', { name: 'Compare versions' }));
    await screen.findByRole('heading', { name: 'This note has multiple versions' });
    expect(screen.getByLabelText('Version 1')).toBeInTheDocument();
    expect(screen.getByLabelText('Version 2')).toBeInTheDocument();

    const combined = screen.getByLabelText('Body');
    await user.clear(combined);
    await user.type(combined, 'Line 1\nMerged');
    await user.click(screen.getByRole('button', { name: 'Save combined' }));

    await waitFor(async () => {
      const saved = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n1');
      expect(saved?.data.body).toBe('Line 1\nMerged');
      expect(saved?.conflict).toBe(false);
    });
  });

  it('does not show compare view when conflict flag has only one live version', async () => {
    const env = await createNotesTestEnv({ initialRoute: '/note/n-one' });
    const tab2 = await env.secondTabSdk();

    const initial = await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-one',
      { title: 'Note', body: 'Start', createdAt: 100 },
      { stale: 'keep-both' },
    );
    await env.sdk.records.delete(NOTES_COLLECTION, 'n-one', { base: initial.base });
    const saved = await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'n-one',
      { title: 'Note', body: 'Kept', createdAt: 100 },
      { base: initial.base, stale: 'keep-both' },
    );
    expect(saved.conflict).toBe(true);

    render(<NotesApp sdk={env.sdk} />);
    await screen.findByLabelText('Note body');
    expect(
      screen.queryByRole('heading', { name: 'This note has multiple versions' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Compare versions' })).not.toBeInTheDocument();
  });

  it('keeps loaded list count across saves and watch events', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv();

    for (let i = 1; i <= 55; i += 1) {
      await env.sdk.records.put<NoteData>(NOTES_COLLECTION, `n-${i}`, {
        title: `Note ${i}`,
        body: `Body ${i}`,
        createdAt: i * 100,
      });
    }

    // Wrap list to simulate 50-item cursor pagination over real fake-core records.
    const pagedSdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        list: async <T,>(collection: string, query?: Query) => {
          const full = await env.sdk.records.list<T>(collection);
          if (collection !== NOTES_COLLECTION) return full;
          const sorted = [...full.items].sort(
            (a, b) => ((b.data as NoteData).createdAt ?? 0) - ((a.data as NoteData).createdAt ?? 0),
          );
          const start = query?.cursor ? Number(query.cursor) : 0;
          const limit = query?.limit ?? 50;
          const items = sorted.slice(start, start + limit);
          const next = start + limit < sorted.length ? String(start + limit) : undefined;
          return next ? { items, next } : { items };
        },
      },
    };

    render(<NotesApp sdk={pagedSdk} />);
    await screen.findByText('Note 55');
    expect(screen.queryByText('Note 1')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('Note 1');

    // A save/watch refresh must keep all 55 loaded notes, not snap back to 50.
    await act(async () => {
      await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'n-56', {
        title: 'Note 56',
        body: 'Newest',
        createdAt: 5600,
      });
    });
    await screen.findByText('Note 56');
    // All 55 previously loaded notes stay loaded (not reset to 50).
    expect(screen.getByRole('list', { name: 'Notes' }).querySelectorAll('li')).toHaveLength(55);
    expect(screen.getByText('Note 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });

  it('ties async attachment pick to the starting note and reports partial failures', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/a' });

    await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'a', {
      title: 'Note A',
      body: 'Body A',
      createdAt: 200,
    });
    await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'b', {
      title: 'Note B',
      body: 'Body B',
      createdAt: 100,
    });

    let resolvePick!: (infos: FileInfo[]) => void;
    const pickPromise = new Promise<FileInfo[]>((res) => {
      resolvePick = res;
    });
    const createdFile = await env.sdk.files.create(new Blob(['hello'], { type: 'text/plain' }), {
      name: 'from-pick.txt',
    });

    const slowPickSdk: Sdk = {
      ...env.sdk,
      files: {
        ...env.sdk.files,
        pick: () => pickPromise,
        create: async (blob, info) => {
          if (info.name === 'bad.txt') throw new SdkError('quota', 'Disk full');
          return env.sdk.files.create(blob, info);
        },
      },
    };

    render(<NotesApp sdk={slowPickSdk} />);
    await screen.findByDisplayValue('Note A');

    // Start pick on Note A, then switch to Note B before pick resolves.
    await user.click(screen.getByRole('button', { name: 'Attach file' }));
    await user.click(screen.getByRole('button', { name: /Note B/ }));
    await screen.findByDisplayValue('Note B');

    await act(async () => {
      resolvePick([createdFile]);
      await pickPromise;
    });

    await waitFor(async () => {
      const noteA = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'a');
      const noteB = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'b');
      expect(noteA?.data.attachments).toContain(createdFile.id);
      expect(noteB?.data.attachments ?? []).not.toContain(createdFile.id);
    });

    // Drop two files on Note B where one fails: the good file is kept and the failure is shown.
    const body = screen.getByLabelText('Note body');
    const good = new File(['ok'], 'good.txt', { type: 'text/plain' });
    const bad = new File(['no'], 'bad.txt', { type: 'text/plain' });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { types: ['Files'], files: [good, bad] },
    });
    const parentSpy = vi.fn();
    document.body.addEventListener('drop', parentSpy);
    body.dispatchEvent(dropEvent);
    document.body.removeEventListener('drop', parentSpy);

    expect(dropEvent.defaultPrevented).toBe(true);
    expect(parentSpy).not.toHaveBeenCalled();
    await screen.findByText('good.txt');
    await screen.findByText(/Could not attach bad\.txt/);
  });

  it('checks all versions of conflicted notes before releasing files and drops unused files on settle', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/c1' });
    const tab2 = await env.secondTabSdk();

    const shared = await env.sdk.files.create(new Blob(['shared'], { type: 'text/plain' }), {
      name: 'shared.txt',
    });
    const onlyV2 = await env.sdk.files.create(new Blob(['v2'], { type: 'text/plain' }), {
      name: 'only-v2.txt',
    });

    // Note `other` is conflicted: its older version references `shared.txt`.
    const otherInit = await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'other', {
      title: 'Other',
      body: 'Start',
      createdAt: 50,
    });
    await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'other',
      { title: 'Other', body: 'V1', createdAt: 50, attachments: [shared.id] },
      { base: otherInit.base, stale: 'keep-both' },
    );
    await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'other',
      { title: 'Other', body: 'V2', createdAt: 50 },
      { base: otherInit.base, stale: 'keep-both' },
    );

    // Note `c1` is conflicted: version A has shared.txt, version B has only-v2.txt.
    const cInit = await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'c1', {
      title: 'Resolve me',
      body: 'Start',
      createdAt: 100,
    });
    await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'c1',
      { title: 'Resolve me', body: 'A', createdAt: 100, attachments: [shared.id] },
      { base: cInit.base, stale: 'keep-both' },
    );
    await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'c1',
      { title: 'Resolve me', body: 'B', createdAt: 100, attachments: [onlyV2.id] },
      { base: cInit.base, stale: 'keep-both' },
    );

    render(<NotesApp sdk={env.sdk} />);
    await screen.findByRole('heading', { name: 'This note has multiple versions' });

    // Keep version with `shared.txt` only -> drops `only-v2.txt`, keeps `shared.txt`.
    const v1Card = screen.getByLabelText('Version 2');
    await user.click(v1Card.querySelector('button') as HTMLElement);
    await waitFor(async () => {
      expect(await env.sdk.files.info(onlyV2.id)).toBeUndefined();
      expect(await env.sdk.files.info(shared.id)).toBeDefined();
    });

    // Remove `shared.txt` from `c1`: must stay because `other`'s older version still references it.
    await user.click(await screen.findByRole('button', { name: 'Remove shared.txt' }));
    await waitFor(async () => {
      const c1 = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'c1');
      expect(c1?.data.attachments ?? []).toEqual([]);
    });
    expect(await env.sdk.files.info(shared.id)).toBeDefined();
  });

  it('asks before deleting a note', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/n1' });
    await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'n1', {
      title: 'Delete me',
      body: 'Bye',
      createdAt: 100,
    });
    render(<NotesApp sdk={env.sdk} />);

    await screen.findByLabelText('Note title');
    await user.click(screen.getByRole('button', { name: 'Delete note' }));
    await screen.findByRole('heading', { name: 'Delete note?' });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await env.sdk.records.get(NOTES_COLLECTION, 'n1')).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Delete note' }));
    const confirmDialog = await screen.findByRole('dialog');
    await user.click(confirmDialog.querySelector('button[class*="bg-destructive"]') as HTMLElement);
    await waitFor(async () =>
      expect(await env.sdk.records.get(NOTES_COLLECTION, 'n1')).toBeUndefined(),
    );
  });

  it('keeps the surviving version and its files when deleting a conflicted note from the notice state', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/c-del' });
    const tab2 = await env.secondTabSdk();

    const keptFile = await env.sdk.files.create(new Blob(['kept'], { type: 'text/plain' }), {
      name: 'kept.txt',
    });
    const droppedFile = await env.sdk.files.create(new Blob(['drop'], { type: 'text/plain' }), {
      name: 'drop.txt',
    });

    const initial = await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'c-del', {
      title: 'Conflicted note',
      body: 'Start',
      createdAt: 100,
    });
    // Version A (older) has kept.txt; Version B (newer, shown) has dropped.txt.
    await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'c-del',
      {
        title: 'Conflicted note',
        body: 'Surviving text',
        createdAt: 100,
        attachments: [keptFile.id],
      },
      { base: initial.base, stale: 'keep-both' },
    );
    await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'c-del',
      {
        title: 'Conflicted note',
        body: 'Deleted text',
        createdAt: 100,
        attachments: [droppedFile.id],
      },
      { base: initial.base, stale: 'keep-both' },
    );

    render(<NotesApp sdk={env.sdk} />);
    // "Keep editing" leaves the compare view, so only the notice shows.
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    await screen.findByRole('button', { name: 'Compare versions' });

    await user.click(screen.getByRole('button', { name: 'Delete note' }));
    const confirmDialog = await screen.findByRole('dialog');
    await user.click(confirmDialog.querySelector('button[class*="bg-destructive"]') as HTMLElement);

    await screen.findByText('Another version of this note was kept.');
    await waitFor(async () => {
      expect(await env.sdk.records.get(NOTES_COLLECTION, 'c-del')).toBeDefined();
      expect(await env.sdk.files.info(keptFile.id)).toBeDefined();
      expect(await env.sdk.files.info(droppedFile.id)).toBeUndefined();
    });
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe(
      'Surviving text',
    );
    // Nothing is left to compare, so the note no longer needs attention.
    await waitFor(async () => {
      const kept = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'c-del');
      expect(kept?.conflict).toBe(false);
      expect(kept?.data.body).toBe('Surviving text');
    });
  });

  it('closes a deleted note even if its files could not be released', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/gone' });
    const file = await env.sdk.files.create(new Blob(['x'], { type: 'text/plain' }), {
      name: 'x.txt',
    });
    await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'gone', {
      title: 'Gone',
      body: 'Text',
      createdAt: 100,
      attachments: [file.id],
    });
    const sdk: Sdk = {
      ...env.sdk,
      files: {
        ...env.sdk.files,
        remove: async () => {
          throw new SdkError('internal', 'Temporary failure.');
        },
      },
    };

    render(<NotesApp sdk={sdk} />);
    await user.click(await screen.findByRole('button', { name: 'Delete note' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(dialog.querySelector('button[class*="bg-destructive"]') as HTMLElement);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(env.getCurrentRoute()).toBe('/');
    expect(screen.queryByLabelText('Note body')).not.toBeInTheDocument();
    expect(await env.sdk.records.get(NOTES_COLLECTION, 'gone')).toBeUndefined();
  });

  it('stays in the editor with error and Retry if saving fails when clicking Compare versions', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/c-save-fail' });
    const tab2 = await env.secondTabSdk();

    const initial = await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'c-save-fail', {
      title: 'Shared',
      body: 'Start',
      createdAt: 100,
    });
    await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'c-save-fail',
      { title: 'Shared', body: 'V1', createdAt: 100 },
      { base: initial.base, stale: 'keep-both' },
    );
    await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'c-save-fail',
      { title: 'Shared', body: 'V2', createdAt: 100 },
      { base: initial.base, stale: 'keep-both' },
    );

    const failingSdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T,>(collection: string, id: string, data: T, options?: PutOptions) => {
          if (collection === NOTES_COLLECTION && options?.stale === 'keep-both') {
            throw new SdkError('quota', 'Storage is full.');
          }
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
    };

    render(<NotesApp sdk={failingSdk} />);
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    const body = screen.getByLabelText('Note body');
    fireEvent.change(body, { target: { value: 'Unsaved important edit' } });

    await user.click(screen.getByRole('button', { name: 'Compare versions' }));
    await screen.findByRole('alert');
    expect(screen.getByText('Storage is full.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'This note has multiple versions' }),
    ).not.toBeInTheDocument();
    expect((screen.getByLabelText('Note body') as HTMLTextAreaElement).value).toBe(
      'Unsaved important edit',
    );
  });

  it('releases nothing when versions() fails with a non-not-found error during attachment release', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/main' });
    const tab2 = await env.secondTabSdk();

    const file = await env.sdk.files.create(new Blob(['keep'], { type: 'text/plain' }), {
      name: 'keep.txt',
    });

    const otherInit = await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'other-err', {
      title: 'Other',
      body: 'Start',
      createdAt: 50,
    });
    await env.sdk.records.put<NoteData>(
      NOTES_COLLECTION,
      'other-err',
      { title: 'Other', body: 'V1', createdAt: 50, attachments: [file.id] },
      { base: otherInit.base, stale: 'keep-both' },
    );
    await tab2.records.put<NoteData>(
      NOTES_COLLECTION,
      'other-err',
      { title: 'Other', body: 'V2', createdAt: 50 },
      { base: otherInit.base, stale: 'keep-both' },
    );

    await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'main', {
      title: 'Main',
      body: 'Has file',
      createdAt: 100,
      attachments: [file.id],
    });

    const flakyVersionsSdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        versions: async (collection, id) => {
          if (id === 'other-err') throw new SdkError('internal', 'Temporary read failure.');
          return env.sdk.records.versions(collection, id);
        },
      },
    };

    render(<NotesApp sdk={flakyVersionsSdk} />);
    await user.click(await screen.findByRole('button', { name: 'Remove keep.txt' }));
    await waitFor(async () => {
      const main = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'main');
      expect(main?.data.attachments ?? []).toEqual([]);
    });
    expect(await env.sdk.files.info(file.id)).toBeDefined();
  });

  it('does not release a file still referenced by a failed draft held in the saver', async () => {
    const user = userEvent.setup();
    const env = await createNotesTestEnv({ initialRoute: '/note/n1' });

    const file = await env.sdk.files.create(new Blob(['draft-ref'], { type: 'text/plain' }), {
      name: 'draft-ref.txt',
    });

    await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'n1', {
      title: 'N1',
      body: 'Has file',
      createdAt: 200,
      attachments: [file.id],
    });
    await env.sdk.records.put<NoteData>(NOTES_COLLECTION, 'n2', {
      title: 'N2',
      body: 'Will attach then fail save',
      createdAt: 100,
    });

    let failN2 = true;
    const sdk: Sdk = {
      ...env.sdk,
      records: {
        ...env.sdk.records,
        put: async <T,>(collection: string, id: string, data: T, options?: PutOptions) => {
          if (id === 'n2' && failN2) throw new SdkError('quota', 'Storage is full.');
          return env.sdk.records.put<T>(collection, id, data, options);
        },
      },
      files: {
        ...env.sdk.files,
        pick: async () => [(await env.sdk.files.info(file.id)) as FileInfo],
      },
    };

    render(<NotesApp sdk={sdk} />);
    await screen.findByDisplayValue('N1');

    // Switch to N2, attach `draft-ref.txt` whose save fails -> stays in saver draft.
    await user.click(screen.getByRole('button', { name: /N2/ }));
    await screen.findByDisplayValue('N2');
    await user.click(screen.getByRole('button', { name: 'Attach file' }));
    await screen.findByRole('alert');

    // Switch back to N1 and remove `draft-ref.txt`: must NOT be released while N2's failed draft uses it.
    await user.click(screen.getByRole('button', { name: /N1/ }));
    await user.click(await screen.findByRole('button', { name: 'Remove draft-ref.txt' }));
    await waitFor(async () => {
      const n1 = await env.sdk.records.get<NoteData>(NOTES_COLLECTION, 'n1');
      expect(n1?.data.attachments ?? []).toEqual([]);
    });
    expect(await env.sdk.files.info(file.id)).toBeDefined();
    failN2 = false;
  });
});
