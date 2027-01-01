// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createFakeCore, FAKE_PASSPHRASE, type FakeState } from '@sandook/core/testing';
import type { CoreTopic } from '@sandook/core';
import { SdkError } from '@sandook/sdk';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { PAINT_TOKENS } from '@sandook/ui';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellApp } from '../src/components/shell-app';
import { formatMimeLabel, safeIconUrl } from '../src/format';
import { createPersonalController } from '../src/personal';
import { createBrowserRouter } from '../src/routing';
import { createShellHooksController } from '../src/shell-hooks';
import { createThemeController } from '../src/theme';

function setupShell(initialPath = '/', fakeState: Partial<FakeState> = {}) {
  window.history.replaceState(null, '', initialPath);
  const router = createBrowserRouter();
  const theme = createThemeController('light');
  const hooksController = createShellHooksController(router, theme);
  const core = createFakeCore({ installAllowed: false, ...fakeState }, hooksController.hooks);

  const view = render(
    <ShellApp core={core} router={router} theme={theme} hooksController={hooksController} />,
  );

  return {
    ...view,
    core,
    router,
    theme,
    hooksController,
    cleanupShell: () => {
      hooksController.dispose();
      router.dispose();
      theme.dispose();
    },
  };
}

describe('Sandook shell', () => {
  let cleanups: (() => void)[] = [];

  beforeEach(() => {
    window.localStorage.clear();
    if (!window.matchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        })),
      });
    }
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-download');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    HTMLAnchorElement.prototype.click = vi.fn();
  });

  afterEach(() => {
    cleanups.forEach((fn) => fn());
    cleanups = [];
    cleanup();
    window.history.replaceState(null, '', '/');
  });

  it('shows launcher apps without downloading app code, version numbers or arrows', async () => {
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    const loadUiSpy = vi.spyOn(ctx.core.apps, 'loadUi');

    await screen.findByRole('heading', { name: 'Apps' });
    const main = screen.getByRole('main');
    expect(within(main).getByText('Journal')).toBeInTheDocument();
    expect(within(main).getByText('Tally')).toBeInTheDocument();
    expect(within(main).getByText('Reading list')).toBeInTheDocument();
    expect(within(main).queryByText('0.1.0')).not.toBeInTheDocument();
    expect(loadUiSpy).not.toHaveBeenCalled();

    expect(screen.queryByRole('button', { name: /Needs attention/i })).not.toBeInTheDocument();
  });

  it('loads internal app code on open and supports retry on failure', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    const loadUiSpy = vi
      .spyOn(ctx.core.apps, 'loadUi')
      .mockRejectedValueOnce(new SdkError('internal', 'Network dropped while loading Journal.'));

    await screen.findByRole('heading', { name: 'Apps' });
    const main = screen.getByRole('main');
    await user.click(within(main).getByRole('button', { name: /^Journal/ }));

    expect(await screen.findByText('Network dropped while loading Journal.')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/app/journal/');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Journal (sample app)')).toBeInTheDocument();
    expect(loadUiSpy).toHaveBeenCalledTimes(2);
  });

  it('renders first run empty state without persistence prompt', async () => {
    const ctx = setupShell('/', { empty: true, persistence: 'not-persisted' });
    cleanups.push(ctx.cleanupShell);

    expect(await screen.findByRole('heading', { name: 'Your trunk is empty' })).toBeInTheDocument();
    expect(screen.queryByText(/delete your Sandook data/i)).not.toBeInTheDocument();
  });

  it('asks for persistence only once data exists and keeps it dismissed after Not now', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/', { persistence: 'not-persisted' });
    cleanups.push(ctx.cleanupShell);

    expect(
      await screen.findByText(/This browser might delete your Sandook data/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(
      screen.queryByText(/This browser might delete your Sandook data/i),
    ).not.toBeInTheDocument();

    // Navigating and receiving watch updates must not re-show it in the same session.
    act(() => {
      ctx.router.navigate({ view: 'settings', tab: 'appearance' });
      ctx.core.set({ persistence: 'not-persisted' });
    });
    await screen.findByRole('heading', { name: 'Settings' });
    expect(
      screen.queryByText(/This browser might delete your Sandook data/i),
    ).not.toBeInTheDocument();
  });

  it('requests persistence when Ask the browser to keep my data is clicked', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/', { persistence: 'not-persisted' });
    cleanups.push(ctx.cleanupShell);

    await user.click(
      await screen.findByRole('button', { name: 'Ask the browser to keep my data' }),
    );
    await waitFor(() => {
      expect(
        screen.queryByText(/This browser might delete your Sandook data/i),
      ).not.toBeInTheDocument();
    });
  });

  it('says so when the browser refuses to keep the data, and offers a backup', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/', { persistence: 'not-persisted' });
    cleanups.push(ctx.cleanupShell);
    vi.spyOn(ctx.core.storage, 'requestPersistence').mockResolvedValue('not-persisted');

    await user.click(
      await screen.findByRole('button', { name: 'Ask the browser to keep my data' }),
    );
    expect(await screen.findByText(/The browser did not agree for now/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Make a backup' }));
    expect(await screen.findByRole('heading', { name: 'Export' })).toBeInTheDocument();
    expect(screen.queryByText(/The browser did not agree for now/)).not.toBeInTheDocument();
  });

  it('shows Needs attention only when conflicts or held records exist and keeps conflict rows clean', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/');
    const router = createBrowserRouter();
    const theme = createThemeController('light');
    const hooksController = createShellHooksController(router, theme);
    const core = createFakeCore({ installAllowed: false, conflicts: true }, hooksController.hooks);

    vi.spyOn(core, 'held').mockResolvedValue([
      {
        app: 'tally',
        appName: 'Tally',
        collection: 'counters',
        id: 'c1',
        reason: { kind: 'clock-ahead', deviceId: 'device-4f2a', appliesAt: Date.now() + 3_600_000 },
      },
      {
        app: 'journal',
        appName: 'Journal',
        collection: 'entries',
        id: 'bad-1',
        reason: { kind: 'invalid', problems: ['title is required'] },
      },
    ]);

    render(
      <ShellApp core={core} router={router} theme={theme} hooksController={hooksController} />,
    );
    cleanups.push(() => {
      hooksController.dispose();
      router.dispose();
      theme.dispose();
    });

    const attentionButton = await screen.findByRole('button', { name: /Needs attention/i });
    await user.click(attentionButton);

    expect(await screen.findByRole('heading', { name: 'Needs attention' })).toBeInTheDocument();
    expect(screen.getByText('Monsoon packing list')).toBeInTheDocument();
    // Conflict row should not leak internal collection/record id.
    expect(screen.queryByText('entries · e1')).not.toBeInTheDocument();
    // Invalid held record SHOULD show collection and id where they help debug.
    expect(screen.getByText('entries · bad-1')).toBeInTheDocument();
    expect(screen.getByText('title is required')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open record' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/app/journal/entry/e1');
    });
  });

  it('redirects away from /attention when there are no conflicts or held records', async () => {
    const ctx = setupShell('/attention', { conflicts: false });
    cleanups.push(ctx.cleanupShell);

    expect(await screen.findByRole('heading', { name: 'Apps' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('supports command palette search across apps with Cmd/Ctrl+K', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Apps' });
    await user.keyboard('{Control>}k{/Control}');

    const input = await screen.findByRole('combobox');
    await user.type(input, 'Overstory');

    const result = await screen.findByRole('option', { name: /The Overstory/i });
    await user.click(result);

    await waitFor(() => {
      expect(window.location.pathname).toContain('/app/u-');
      expect(window.location.pathname).toContain('/item/i1');
    });
  });

  it('scrolls the palette to the option picked with the arrow keys', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    cleanups.push(() => Reflect.deleteProperty(Element.prototype, 'scrollIntoView'));

    await screen.findByRole('heading', { name: 'Apps' });
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('combobox');

    await user.keyboard('{ArrowUp}');
    const options = screen.getAllByRole('option');
    expect(scrolled.at(-1)).toBe(options.at(-1));
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowDown}');
    expect(scrolled.at(-1)).toBe(options[0]);
  });

  it('coalesces 50 quick records watch events without reloading apps or storage usage', async () => {
    const listeners = new Set<(topic: CoreTopic) => void>();
    window.history.replaceState(null, '', '/');
    const router = createBrowserRouter();
    const theme = createThemeController('light');
    const hooksController = createShellHooksController(router, theme);
    const core = createFakeCore(
      { installAllowed: false, persistence: 'persisted' },
      hooksController.hooks,
    );

    const listSpy = vi.spyOn(core.apps, 'list');
    const usageSpy = vi.spyOn(core.storage, 'usage');
    const conflictsSpy = vi.spyOn(core, 'conflicts');
    const heldSpy = vi.spyOn(core, 'held');

    vi.spyOn(core, 'watch').mockImplementation((fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    });

    render(
      <ShellApp core={core} router={router} theme={theme} hooksController={hooksController} />,
    );
    cleanups.push(() => {
      hooksController.dispose();
      router.dispose();
      theme.dispose();
    });

    await screen.findByRole('heading', { name: 'Apps' });
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(usageSpy).toHaveBeenCalledTimes(0);

    conflictsSpy.mockClear();
    heldSpy.mockClear();
    listSpy.mockClear();
    usageSpy.mockClear();

    act(() => {
      for (let i = 0; i < 50; i += 1) {
        listeners.forEach((fn) => fn('records'));
      }
    });

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(conflictsSpy).toHaveBeenCalledTimes(1);
    expect(heldSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).toHaveBeenCalledTimes(0);
    expect(usageSpy).toHaveBeenCalledTimes(0);
  });

  it('hides redundant zero-file and Persisted badge clutter in storage and confirms clear data with exact counts', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings/storage');
    cleanups.push(ctx.cleanupShell);
    const clearSpy = vi.spyOn(ctx.core.apps, 'clearData');

    await screen.findByRole('heading', { name: 'Data by app' });
    const main = screen.getByRole('main');
    expect(within(main).queryByText('Persisted')).not.toBeInTheDocument();
    expect(within(main).queryByText(/0 files \(0 B\)/i)).not.toBeInTheDocument();

    const journalRow = within(main).getByText('Journal').closest('li');
    expect(journalRow).not.toBeNull();
    await user.click(within(journalRow as HTMLElement).getByRole('button', { name: 'Clear data' }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'Deletes 2 records and its access to 2 files. The app stays installed.',
      ),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Clear data' }));
    await waitFor(() => {
      expect(clearSpy).toHaveBeenCalledWith('journal', { everywhere: false });
    });
  });

  it('handles unused file deletion confirmation with exact name and size', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings/storage');
    cleanups.push(ctx.cleanupShell);
    const deleteSpy = vi.spyOn(ctx.core.files, 'deleteUnused');

    await screen.findByRole('heading', { name: 'Unused files' });
    const row = screen.getByText('receipt.jpg').closest('li');
    expect(row).not.toBeNull();
    await user.click(within(row as HTMLElement).getByRole('button', { name: /Delete/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Erases receipt\.jpg/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(['f2']);
    });
  });

  it('validates backup export passphrase and warns about recovery', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings/backup');
    cleanups.push(ctx.cleanupShell);
    const exportSpy = vi.spyOn(ctx.core.backup, 'export');

    await screen.findByRole('heading', { name: 'Export' });
    expect(screen.getByText(/the file cannot be opened without it/i)).toBeInTheDocument();

    const passInput = screen.getAllByLabelText('Passphrase')[0] as HTMLInputElement;
    const confirmInput = screen.getByLabelText('Confirm passphrase');
    await user.type(passInput, 'secret-one');
    await user.type(confirmInput, 'secret-two');
    await user.click(screen.getByRole('button', { name: /Export encrypted backup/i }));

    expect(await screen.findByText('The two passphrases do not match.')).toBeInTheDocument();
    expect(exportSpy).not.toHaveBeenCalled();

    await user.clear(confirmInput);
    await user.type(confirmInput, 'secret-one');
    await user.click(screen.getByRole('button', { name: /Export encrypted backup/i }));

    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith('secret-one');
    });
    expect(await screen.findByText(/Exported sandook-backup-/i)).toBeInTheDocument();
  });

  it('previews restore, handles wrong passphrase, and warns on Replace mode', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings/backup');
    cleanups.push(ctx.cleanupShell);
    const restoreSpy = vi.spyOn(ctx.core.backup, 'restore');

    await screen.findByRole('heading', { name: 'Restore backup' });
    const fileInput = screen.getByLabelText('Backup or sync file');
    const file = new File(['fake'], 'sandook.sandook', { type: 'application/octet-stream' });
    await user.upload(fileInput, file);

    const restorePass = screen.getAllByLabelText('Passphrase')[1] as HTMLInputElement;
    await user.type(restorePass, 'wrong');
    await user.click(screen.getByRole('radio', { name: /Replace/i }));
    expect(
      screen.getAllByText(/newer data from your other devices will come back/i).length,
    ).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /Preview restore/i }));
    expect(await screen.findByText('Wrong passphrase.')).toBeInTheDocument();

    await user.clear(restorePass);
    await user.type(restorePass, FAKE_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: /Preview restore/i }));

    expect(await screen.findByRole('heading', { name: 'Restore preview' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'This will delete everything on this device before restoring the backup. If you sync later, newer data from your other devices will come back.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Replace and restore' }));
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('hides plugin install form while off, shows versions and permissions, and offers keep or delete on remove', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings/plugins');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Installed plugins' });
    expect(screen.queryByLabelText('Manifest URL')).not.toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(within(main).getByText('0.1.0')).toBeInTheDocument();

    const devSwitch = screen.getByRole('switch', { name: /Allow installing plugins/i });
    await user.click(devSwitch);
    const urlInput = await screen.findByLabelText('Manifest URL');

    await user.type(urlInput, 'https://plugins.example.com/new/manifest.json');
    await user.click(screen.getByRole('button', { name: 'Check plugin' }));

    const installDialog = await screen.findByRole('dialog');
    expect(within(installDialog).getByText('Install Sample plugin')).toBeInTheDocument();
    expect(within(installDialog).getByText('Search all apps')).toBeInTheDocument();
    expect(within(installDialog).getByText('Contact api.example.com')).toBeInTheDocument();
    expect(
      within(installDialog).getByText('The author says: "Gets the exchange rates of the day"'),
    ).toBeInTheDocument();
    expect(
      within(installDialog).getByText(/including what it finds in your other apps/),
    ).toBeInTheDocument();
    await user.click(within(installDialog).getByRole('button', { name: 'Install plugin' }));
    await screen.findByText('Installed Sample plugin.');
    expect(
      within(main).getByText('Permissions: Search all apps, Contact api.example.com'),
    ).toBeInTheDocument();

    const readingRow = within(main).getByText('Reading list').closest('li');
    expect(readingRow).not.toBeNull();
    await user.click(
      within(readingRow as HTMLElement).getByRole('button', { name: 'Check for update' }),
    );
    const updateDialog = await screen.findByRole('dialog');
    expect(within(updateDialog).getByText('Generate text')).toBeInTheDocument();
    expect(within(updateDialog).getByText('New')).toBeInTheDocument();
    await user.click(within(updateDialog).getByRole('button', { name: 'Approve and update' }));

    const readingRowAfter = within(main).getByText('Reading list').closest('li');
    await user.click(
      within(readingRowAfter as HTMLElement).getByRole('button', { name: 'Remove' }),
    );
    const removeDialog = await screen.findByRole('dialog');
    await user.click(within(removeDialog).getByRole('button', { name: 'Remove and keep data' }));
    await screen.findByText('Removed Reading list. Its data stays on this device.');
  });

  it('settles Send to progress strictly via onSettled, even when no progress is reported', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    await screen.findByRole('heading', { name: 'Apps' });

    const choicePromise = ctx.hooksController.hooks.chooseAction({
      from: 'tally',
      items: [{ kind: 'text', mime: 'text/plain', text: 'Send me' }],
      choices: [
        {
          app: 'journal',
          appName: 'Journal',
          action: { id: 'create', title: 'New entry from text', accepts: ['text/plain'] },
        },
      ],
    });
    const sendDialog = await screen.findByRole('dialog');
    // Friendly MIME word instead of raw text/plain.
    expect(within(sendDialog).getByText('Text')).toBeInTheDocument();
    // Clicking the action row runs it immediately (no second Send button).
    await user.click(within(sendDialog).getByRole('button', { name: /New entry from text/i }));
    const chosen = await choicePromise;
    expect(chosen?.choice.app).toBe('journal');

    // Even if done reaches total, status stays running until onSettled is called.
    act(() => chosen?.onProgress?.(2, 2));
    expect(await screen.findByText(/2 of 2/)).toBeInTheDocument();
    expect(screen.queryByText(/Finished/)).not.toBeInTheDocument();

    act(() => chosen?.onSettled?.());
    expect(await screen.findByText(/Finished/)).toBeInTheDocument();

    // Also test an action that emits zero progress events and settles with an error.
    const errPromise = ctx.hooksController.hooks.chooseAction({
      from: 'tally',
      items: [{ kind: 'text', mime: 'text/plain', text: 'Fail me' }],
      choices: [
        {
          app: 'journal',
          appName: 'Journal',
          action: { id: 'create', title: 'New entry from text', accepts: ['text/plain'] },
        },
      ],
    });
    const errDialog = await screen.findByRole('dialog');
    await user.click(within(errDialog).getByRole('button', { name: /New entry from text/i }));
    const errChosen = await errPromise;
    act(() => errChosen?.onSettled?.(new SdkError('internal', 'Target app crashed.')));
    expect(await screen.findByText(/Target app crashed\./)).toBeInTheDocument();
  });

  it('handles pickFiles, saveFile, allowMoreStorage and theme.watch', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    await screen.findByRole('heading', { name: 'Apps' });

    const seenThemes: string[] = [];
    const stopTheme = ctx.hooksController.hooks.theme.watch((tokens) => {
      if (tokens['color-scheme']) seenThemes.push(tokens['color-scheme']);
    });
    act(() => ctx.theme.setPreference('dark'));
    expect(seenThemes).toEqual(['light', 'dark']);
    stopTheme();

    const pickPromise = ctx.hooksController.hooks.pickFiles({
      app: 'journal',
      accept: ['application/pdf'],
      multiple: false,
    });
    const pickDialog = await screen.findByRole('dialog');
    await user.click(within(pickDialog).getByRole('tab', { name: /Stored files/i }));
    expect(await within(pickDialog).findByText('warranty.pdf')).toBeInTheDocument();
    expect(within(pickDialog).getByText('Not on this device')).toBeInTheDocument();
    await user.click(within(pickDialog).getByRole('button', { name: /electricity-bill\.pdf/i }));
    await user.click(within(pickDialog).getByRole('button', { name: /Choose 1 file/i }));
    expect(await pickPromise).toEqual([{ kind: 'stored', fileId: 'f1' }]);

    const savePromise = ctx.hooksController.hooks.saveFile({
      name: 'note.md',
      data: new Blob(['hello'], { type: 'text/markdown' }),
    });
    const saveDialog = await screen.findByRole('dialog');
    await user.click(within(saveDialog).getByRole('button', { name: /Save file/i }));
    await savePromise;

    const quotaPromise = ctx.hooksController.hooks.allowMoreStorage({
      app: 'journal',
      usedBytes: 105 * 1024 * 1024,
    });
    const quotaDialog = await screen.findByRole('dialog');
    await user.click(within(quotaDialog).getByRole('button', { name: 'Allow more storage' }));
    expect(await quotaPromise).toBe(true);
  });

  it('ignores dropped files when an app already called event.preventDefault()', async () => {
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    await screen.findByRole('heading', { name: 'Apps' });

    const file = new File(['hello world'], 'app-owned.txt', { type: 'text/plain' });
    act(() => {
      const event = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(event, 'dataTransfer', {
        value: { types: ['Files'], files: [file], dropEffect: 'copy' },
      });
      event.preventDefault();
      window.dispatchEvent(event);
    });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('handles dropped file flow with single-click action execution', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    const runSpy = vi.spyOn(ctx.core.actions, 'run');

    await screen.findByRole('heading', { name: 'Apps' });
    const file = new File(['hello world'], 'hello.txt', { type: 'text/plain' });

    act(() => {
      const event = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(event, 'dataTransfer', {
        value: { types: ['Files'], files: [file], dropEffect: 'copy' },
      });
      window.dispatchEvent(event);
    });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('hello.txt')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /New entry from text/i }));

    await waitFor(() => {
      expect(runSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('rejects unsafe icon URLs, formats MIME labels plainly, and renders manifest strings as text', async () => {
    expect(safeIconUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeIconUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(safeIconUrl('https://example.com/icon.png')).toBe('https://example.com/icon.png');
    for (const type of ['image/svg+xml', 'image/png']) {
      expect(safeIconUrl(`data:${type};base64,AAAA`)).toBe(`data:${type};base64,AAAA`);
    }
    expect(safeIconUrl('data:image/svg+xml,%3csvg/%3e')).toBe('data:image/svg+xml,%3csvg/%3e');
    expect(formatMimeLabel('application/pdf')).toBe('PDF');
    expect(formatMimeLabel('text/plain')).toBe('Text');
    expect(formatMimeLabel('image/*')).toBe('Image');

    window.history.replaceState(null, '', '/');
    const router = createBrowserRouter();
    const theme = createThemeController('light');
    const hooksController = createShellHooksController(router, theme);
    const core = createFakeCore({ installAllowed: false }, hooksController.hooks);
    const xssName = '<img src=x onerror=alert(1)>';
    vi.spyOn(core.apps, 'list').mockResolvedValueOnce([
      {
        key: 'xss-app',
        source: 'plugin',
        state: { status: 'ready' },
        iconUrl: 'javascript:alert(1)',
        manifest: {
          manifest: 1,
          id: 'xss-app',
          name: xssName,
          version: '1.0.0',
          sdk: 1,
          entry: { ui: 'ui.js' },
        },
      },
    ]);
    render(
      <ShellApp core={core} router={router} theme={theme} hooksController={hooksController} />,
    );
    cleanups.push(() => {
      hooksController.dispose();
      router.dispose();
      theme.dispose();
    });

    expect((await screen.findAllByText(xssName)).length).toBeGreaterThan(0);
    expect(document.querySelector('img[onerror]')).toBeNull();
  });

  it('shows core error state and retries', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/');
    const router = createBrowserRouter();
    const theme = createThemeController('light');
    const hooksController = createShellHooksController(router, theme);
    const core = createFakeCore({ installAllowed: false }, hooksController.hooks);
    vi.spyOn(core.apps, 'list').mockRejectedValueOnce(
      new SdkError('internal', 'Storage unavailable.'),
    );
    render(
      <ShellApp core={core} router={router} theme={theme} hooksController={hooksController} />,
    );
    cleanups.push(() => {
      hooksController.dispose();
      router.dispose();
      theme.dispose();
    });

    expect(await screen.findByText('Storage unavailable.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Apps' })).toBeInTheDocument();
  });

  it('greets by name, keeps the paint, and remembers both', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings');
    cleanups.push(ctx.cleanupShell);

    await user.type(await screen.findByLabelText('Your name'), 'Asha');
    await user.click(screen.getByRole('radio', { name: 'Rani pink' }));
    expect(ctx.container.querySelector('[data-paint]')).toHaveAttribute('data-paint', 'pink');

    act(() => ctx.router.navigate({ view: 'launcher' }));
    expect(await screen.findByRole('heading', { level: 1, name: /, Asha$/ })).toBeInTheDocument();
    expect(createPersonalController().get()).toMatchObject({ name: 'Asha', paint: 'pink' });
  });

  it('pins an app to the front of the home screen and the sidebar', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    await user.click(await screen.findByRole('button', { name: 'Pin Tally' }));
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { name: 'Pinned' })).toBeInTheDocument();
    expect(within(main).getAllByRole('listitem')[0]).toHaveTextContent('Tally');
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).getAllByRole('button')[0]).toHaveTextContent('Tally');

    await user.click(screen.getByRole('button', { name: 'Unpin Tally' }));
    expect(within(main).queryByRole('heading', { name: 'Pinned' })).not.toBeInTheDocument();
  });

  it('gives apps and dialogs the colours of the paint, and takes them back', () => {
    const theme = createThemeController('light');
    cleanups.push(() => theme.dispose());
    const seen: (string | undefined)[] = [];
    theme.watchTokens((tokens) => seen.push(tokens['--sandook-accent']));
    theme.setPaint('pink');
    const pink = PAINT_TOKENS.pink;
    expect(document.documentElement.style.getPropertyValue('--sandook-accent')).toBe(
      pink.light['--sandook-accent'],
    );
    theme.setPreference('dark');
    theme.setPaint('green');
    expect(document.documentElement.style.getPropertyValue('--sandook-accent')).toBe('');
    expect(seen).toEqual([
      '#0c6a57',
      pink.light['--sandook-accent'],
      pink.dark['--sandook-accent'],
      '#63d4b7',
    ]);
  });

  it('always groups the sidebar by category', async () => {
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    expect(await within(nav).findByRole('list', { name: 'Writing' })).toBeInTheDocument();
    expect(within(nav).getByRole('list', { name: 'Tracking' })).toBeInTheDocument();
  });

  it('puts apps on shelves by category once there are many', async () => {
    const ctx = setupShell('/', { many: true });
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Apps' });
    const shelves = within(screen.getByRole('main')).getAllByRole('heading', { level: 3 });
    expect(shelves.map((shelf) => shelf.textContent)).toEqual([
      'Writing',
      'Tracking',
      'Documents',
      'Pictures and sound',
      'Converters',
      'Developer',
      'Other',
    ]);
  });

  it('adds a website from a setup address only once the user saves it, then edits and removes it', async () => {
    const user = userEvent.setup();
    const icon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>')}`;
    const values = new URLSearchParams({
      name: 'Atlas',
      url: 'https://atlas.example.com/maps',
      category: 'media',
      icon,
    });
    const ctx = setupShell(`/settings/websites#${values}`);
    cleanups.push(ctx.cleanupShell);

    expect(await screen.findByLabelText('Name')).toHaveValue('Atlas');
    expect(screen.getByLabelText('Category')).toHaveValue('media');
    expect(window.location.hash).toBe('');
    expect(await ctx.core.websites.list()).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Add website' }));
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const shelf = await within(nav).findByRole('list', { name: 'Pictures and sound' });
    const link = within(shelf).getByRole('link', { name: 'Atlas (opens in a new tab)' });
    expect(link).toHaveAttribute('href', 'https://atlas.example.com/maps');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link.querySelector('img')).toHaveAttribute('src', icon);
    expect(screen.getByLabelText('Name')).toHaveValue('');

    await user.click(screen.getByRole('button', { name: 'Edit Atlas' }));
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Maps');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.click(await screen.findByRole('button', { name: 'Remove Maps' }));
    expect(await ctx.core.websites.list()).toMatchObject([
      { name: 'Maps', category: 'media', icon },
    ]);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }),
    );
    await waitFor(() => expect(within(nav).queryByRole('link')).not.toBeInTheDocument());
  });

  it('opens a website in a new tab from the home screen and the palette, and pins it', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await act(() => ctx.core.websites.save({ name: 'Atlas', url: 'https://atlas.example.com' }));

    await user.click(await screen.findByRole('button', { name: 'Pin Atlas' }));
    const main = screen.getByRole('main');
    const [first] = within(main).getAllByRole('listitem');
    expect(first).toHaveTextContent('atlas.example.com');
    expect(first?.querySelector('a')).toHaveAttribute('rel', 'noopener noreferrer');

    await user.keyboard('{Control>}k{/Control}');
    await user.type(await screen.findByRole('combobox'), 'atlas');
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenCalledWith(
      'https://atlas.example.com/',
      '_blank',
      'noopener,noreferrer',
    );
    expect(window.location.pathname).toBe('/');
    open.mockRestore();
  });

  it('offers actions for a file opened from the home screen', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    await user.upload(await screen.findByLabelText('Open files'), file);
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByRole('button', { name: /New entry from text/i }),
    ).toBeInTheDocument();
  });

  it('starts from the defaults when the stored preferences are damaged', () => {
    window.localStorage.setItem('sandook.personal', '{"name":3,"paint":"beige","pinned":[1,"a"]}');
    expect(createPersonalController().get()).toEqual({ name: '', paint: 'green', pinned: ['a'] });
    window.localStorage.setItem('sandook.personal', 'not json');
    expect(createPersonalController().get()).toEqual({ name: '', paint: 'green', pinned: [] });
  });

  it('supports switching theme in appearance settings', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings');
    cleanups.push(ctx.cleanupShell);

    const darkBtn = await screen.findByRole('radio', { name: /^Dark$/i });
    await user.click(darkBtn);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(ctx.theme.getResolved()).toBe('dark');
  });
});
