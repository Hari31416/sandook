// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createFakeCore, type FakeState } from '@sandook/core/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellApp } from '../src/components/shell-app';
import { createBrowserRouter } from '../src/routing';
import { createShellHooksController } from '../src/shell-hooks';
import { createSidebarController } from '../src/sidebar';
import { createThemeController } from '../src/theme';

function setupShell(initialPath = '/', fakeState: Partial<FakeState> = {}) {
  window.history.replaceState(null, '', initialPath);
  const router = createBrowserRouter();
  const theme = createThemeController('light');
  const sidebar = createSidebarController();
  const hooksController = createShellHooksController(router, theme);
  const core = createFakeCore({ installAllowed: false, ...fakeState }, hooksController.hooks);

  const view = render(
    <ShellApp
      core={core}
      router={router}
      theme={theme}
      sidebar={sidebar}
      hooksController={hooksController}
    />,
  );

  return {
    ...view,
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

describe('collapsible desktop sidebar', () => {
  let cleanups: (() => void)[] = [];
  const originalPlatform = navigator.platform;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      value: 'Linux x86_64',
    });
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
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      value: originalPlatform,
    });
    window.history.replaceState(null, '', '/');
  });

  it('toggles with button, keeps focus on toggle, and persists collapsed state', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Apps' });
    const aside = document.getElementById('sandook-desktop-sidebar');
    expect(aside).toHaveAttribute('data-collapsed', 'false');

    const collapseBtn = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapseBtn);

    expect(aside).toHaveAttribute('data-collapsed', 'true');
    expect(window.localStorage.getItem('sandook.sidebar')).toBe('collapsed');

    const expandBtn = screen.getByRole('button', { name: 'Expand sidebar' });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    expect(expandBtn).toBe(collapseBtn);
    expect(document.activeElement).toBe(expandBtn);

    await user.click(expandBtn);
    expect(aside).toHaveAttribute('data-collapsed', 'false');
    expect(window.localStorage.getItem('sandook.sidebar')).toBe('expanded');
    expect(document.activeElement).toBe(expandBtn);
  });

  it('restores collapsed state immediately from localStorage', async () => {
    window.localStorage.setItem('sandook.sidebar', 'collapsed');
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Apps' });
    const aside = document.getElementById('sandook-desktop-sidebar');
    expect(aside).toHaveAttribute('data-collapsed', 'true');
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('keeps working when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Apps' });
    const aside = document.getElementById('sandook-desktop-sidebar');
    expect(aside).toHaveAttribute('data-collapsed', 'false');

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(aside).toHaveAttribute('data-collapsed', 'true');
  });

  it('toggles with Ctrl+B on non-Mac and Cmd+B on Mac, ignoring editable fields', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/settings/plugins');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Settings' });
    const aside = document.getElementById('sandook-desktop-sidebar');
    expect(aside).toHaveAttribute('data-collapsed', 'false');

    await user.keyboard('{Control>}b{/Control}');
    expect(aside).toHaveAttribute('data-collapsed', 'true');

    // Shift+Ctrl+B should not toggle.
    await user.keyboard('{Control>}{Shift>}b{/Shift}{/Control}');
    expect(aside).toHaveAttribute('data-collapsed', 'true');

    // Focus inside an input must not toggle (Notes uses bold).
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: 'b', ctrlKey: true, bubbles: true, cancelable: true });
    expect(aside).toHaveAttribute('data-collapsed', 'true');
    input.remove();

    // Focus inside a contenteditable editor must not toggle.
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    const child = document.createElement('span');
    editor.appendChild(child);
    document.body.appendChild(editor);
    editor.focus();
    fireEvent.keyDown(child, { key: 'b', ctrlKey: true, bubbles: true, cancelable: true });
    expect(aside).toHaveAttribute('data-collapsed', 'true');
    editor.remove();

    // Toggle back on non-Mac.
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true, bubbles: true, cancelable: true });
    expect(aside).toHaveAttribute('data-collapsed', 'false');

    // Now simulate Mac: Cmd+B toggles, Ctrl+B does not.
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      value: 'MacIntel',
    });
    cleanup();
    const macRender = setupShell('/');
    cleanups.push(macRender.cleanupShell);
    await screen.findByRole('heading', { name: 'Apps' });
    const macAside = document.getElementById('sandook-desktop-sidebar');

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true, bubbles: true, cancelable: true });
    expect(macAside).toHaveAttribute('data-collapsed', 'false');

    fireEvent.keyDown(window, { key: 'b', metaKey: true, bubbles: true, cancelable: true });
    expect(macAside).toHaveAttribute('data-collapsed', 'true');
  });

  it('keeps accessible names, shows tooltips on hover and focus, shows attention count and app statuses in the rail', async () => {
    window.localStorage.setItem('sandook.sidebar', 'collapsed');
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/');
    const router = createBrowserRouter();
    const theme = createThemeController('light');
    const sidebar = createSidebarController();
    const hooksController = createShellHooksController(router, theme);
    const core = createFakeCore({ installAllowed: false, conflicts: true }, hooksController.hooks);

    vi.spyOn(core.apps, 'list').mockResolvedValue([
      {
        key: 'updating-app',
        source: 'plugin',
        state: { status: 'migrating' },
        manifest: {
          manifest: 1,
          id: 'updating-app',
          name: 'Scanner',
          version: '1.0.0',
          sdk: 1,
          entry: { ui: 'ui.js' },
        },
      },
      {
        key: 'failed-app',
        source: 'plugin',
        state: { status: 'failed', reason: 'Migration failed.' },
        manifest: {
          manifest: 1,
          id: 'failed-app',
          name: 'Budget',
          version: '1.0.0',
          sdk: 1,
          entry: { ui: 'ui.js' },
        },
      },
      {
        key: 'blocked-app',
        source: 'plugin',
        state: { status: 'unsupported' },
        manifest: {
          manifest: 1,
          id: 'blocked-app',
          name: 'Reader',
          version: '1.0.0',
          sdk: 1,
          entry: { ui: 'ui.js' },
        },
      },
    ]);

    render(
      <ShellApp
        core={core}
        router={router}
        theme={theme}
        sidebar={sidebar}
        hooksController={hooksController}
      />,
    );
    cleanups.push(() => {
      hooksController.dispose();
      router.dispose();
      theme.dispose();
      sidebar.dispose();
    });

    await screen.findByRole('heading', { name: 'Apps' });
    const aside = document.getElementById('sandook-desktop-sidebar') as HTMLElement;

    expect(within(aside).getByRole('button', { name: 'Sandook' })).toBeInTheDocument();
    expect(within(aside).getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(within(aside).getByRole('button', { name: 'Settings' })).toBeInTheDocument();

    const scannerBtn = within(aside).getByRole('button', { name: 'Scanner, Updating' });
    const budgetBtn = within(aside).getByRole('button', { name: 'Budget, Error' });
    const readerBtn = within(aside).getByRole('button', { name: 'Reader, Blocked' });
    expect(scannerBtn).toBeInTheDocument();
    expect(budgetBtn).toBeInTheDocument();
    expect(readerBtn).toBeInTheDocument();

    const attentionBtn = await within(aside).findByRole('button', {
      name: /Needs attention, \d+/i,
    });
    expect(attentionBtn).toHaveTextContent(/\d+/);

    // Hover shows tooltip.
    await user.hover(scannerBtn);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Scanner: Updating');
    await user.unhover(scannerBtn);
    await waitFor(() => {
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    // Pointer down hides tooltip (e.g. clicking into a plugin iframe).
    await user.hover(scannerBtn);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Scanner: Updating');
    fireEvent.pointerDown(scannerBtn);
    await waitFor(() => {
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    // Window blur hides tooltip (e.g. focus moved into an iframe).
    await user.unhover(scannerBtn);
    await user.hover(scannerBtn);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Scanner: Updating');
    fireEvent.blur(window);
    await waitFor(() => {
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    // Keyboard focus shows tooltip and Escape hides it.
    budgetBtn.focus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Budget: Error');
    fireEvent.keyDown(budgetBtn, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    // Verify Settings tooltip on hover too.
    await user.hover(within(aside).getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Settings');
  });

  it('always shows full labels in the mobile drawer even when desktop sidebar is collapsed', async () => {
    window.localStorage.setItem('sandook.sidebar', 'collapsed');
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Apps' });
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));

    const drawer = screen.getByRole('dialog', { name: 'Navigation' });
    expect(within(drawer).getByText('Sandook')).toBeInTheDocument();
    expect(within(drawer).getByText('Settings')).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Close navigation' })).toBeInTheDocument();
    expect(
      within(drawer).queryByRole('button', { name: /Collapse sidebar|Expand sidebar/i }),
    ).not.toBeInTheDocument();
  });

  it('captures typed keys while the command palette chunk loads on first Ctrl+K', async () => {
    const user = userEvent.setup();
    const ctx = setupShell('/');
    cleanups.push(ctx.cleanupShell);

    await screen.findByRole('heading', { name: 'Apps' });
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('Ov');

    const input = await screen.findByRole('combobox');
    await waitFor(() => {
      expect(input).toHaveFocus();
      expect((input as HTMLInputElement).value).toBe('Ov');
    });
  });
});
