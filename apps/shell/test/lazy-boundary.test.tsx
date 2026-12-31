// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createFakeCore } from '@sandook/core/testing';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const chunkFlags = {
  failPalette: false,
  paletteLoads: 0,
  failPickFiles: false,
  pickFilesLoads: 0,
};

vi.mock('../src/components/command-palette', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/command-palette')>();
  return {
    get CommandPalette() {
      chunkFlags.paletteLoads += 1;
      if (chunkFlags.failPalette) {
        throw new Error('Failed to fetch command palette chunk.');
      }
      return actual.CommandPalette;
    },
  };
});

vi.mock('../src/components/pick-files-dialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/pick-files-dialog')>();
  return {
    get PickFilesDialog() {
      chunkFlags.pickFilesLoads += 1;
      if (chunkFlags.failPickFiles) {
        throw new Error('Failed to fetch pick files dialog chunk.');
      }
      return actual.PickFilesDialog;
    },
  };
});

import { ShellApp } from '../src/components/shell-app';
import { createBrowserRouter } from '../src/routing';
import { createShellHooksController } from '../src/shell-hooks';
import { createSidebarController } from '../src/sidebar';
import { createThemeController } from '../src/theme';

function setupOpenApp() {
  window.history.replaceState(null, '', '/app/journal/');
  const router = createBrowserRouter();
  const theme = createThemeController('light');
  const sidebar = createSidebarController(false);
  const hooksController = createShellHooksController(router, theme);
  const core = createFakeCore({ installAllowed: false }, hooksController.hooks);

  render(
    <ShellApp
      core={core}
      router={router}
      theme={theme}
      sidebar={sidebar}
      hooksController={hooksController}
    />,
  );

  return {
    core,
    router,
    theme,
    sidebar,
    hooksController,
    cleanupShell: () => {
      hooksController.dispose();
      router.dispose();
      theme.dispose();
      sidebar.dispose();
    },
  };
}

describe('lazy chunk error boundaries', () => {
  let cleanups: (() => void)[] = [];

  beforeEach(() => {
    chunkFlags.failPalette = false;
    chunkFlags.paletteLoads = 0;
    chunkFlags.failPickFiles = false;
    chunkFlags.pickFilesLoads = 0;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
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
  });

  afterEach(() => {
    cleanups.forEach((fn) => fn());
    cleanups = [];
    cleanup();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('keeps the open app mounted, stops swallowing keys on palette load failure, and retries cleanly', async () => {
    const user = userEvent.setup();
    const ctx = setupOpenApp();
    cleanups.push(ctx.cleanupShell);

    const appText = await screen.findByText('Journal (sample app)');
    const noteInput = document.createElement('input');
    noteInput.setAttribute('aria-label', 'Draft');
    appText.parentElement?.appendChild(noteInput);

    chunkFlags.failPalette = true;
    await user.keyboard('{Control>}k{/Control}');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load search.');
    // Open app stayed mounted (exact same DOM node).
    expect(screen.getByText('Journal (sample app)')).toBe(appText);

    // Key buffer must stop swallowing keys after load failure.
    noteInput.focus();
    await user.keyboard('abc');
    expect(noteInput.value).toBe('abc');

    // Retry actually re-imports and succeeds.
    chunkFlags.failPalette = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    const combobox = await screen.findByRole('combobox');
    expect(combobox).toBeInTheDocument();
    expect(chunkFlags.paletteLoads).toBe(2);
    expect(screen.getByText('Journal (sample app)')).toBe(appText);
  });

  it('keeps the open app mounted on hook dialog load failure, retries cleanly, and cancels on dismiss', async () => {
    const user = userEvent.setup();
    const ctx = setupOpenApp();
    cleanups.push(ctx.cleanupShell);

    const appText = await screen.findByText('Journal (sample app)');

    // Dismissing a failed hook dialog settles the pending request as cancelled
    // and resets the cached rejected lazy import for the next call.
    chunkFlags.failPickFiles = true;
    const dismissedPick = ctx.hooksController.hooks.pickFiles({
      app: 'journal',
      accept: ['application/pdf'],
      multiple: false,
    });

    const firstAlert = await screen.findByRole('alert');
    expect(firstAlert).toHaveTextContent('Could not load this dialog.');
    expect(screen.getByText('Journal (sample app)')).toBe(appText);

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(await dismissedPick).toEqual([]);
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Journal (sample app)')).toBe(appText);

    // Next call fails again -> Try again re-imports and succeeds.
    const retriedPick = ctx.hooksController.hooks.pickFiles({
      app: 'journal',
      accept: ['application/pdf'],
      multiple: false,
    });

    await screen.findByRole('alert');
    expect(screen.getByText('Journal (sample app)')).toBe(appText);

    chunkFlags.failPickFiles = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(chunkFlags.pickFilesLoads).toBe(3);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await retriedPick).toEqual([]);
    expect(screen.getByText('Journal (sample app)')).toBe(appText);
  });
});
