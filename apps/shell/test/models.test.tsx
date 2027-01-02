// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createFakeCore, type FakeState } from '@sandook/core/testing';
import { SdkError } from '@sandook/sdk';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellApp } from '../src/components/shell-app';
import { createBrowserRouter } from '../src/routing';
import { createShellHooksController } from '../src/shell-hooks';
import { createThemeController } from '../src/theme';

let close = () => {};

function open(path = '/', state: Partial<FakeState> = {}) {
  window.history.replaceState(null, '', path);
  const router = createBrowserRouter();
  const theme = createThemeController('light');
  const hooksController = createShellHooksController(router, theme);
  const core = createFakeCore(state, hooksController.hooks);
  render(<ShellApp core={core} router={router} theme={theme} hooksController={hooksController} />);
  close = () => {
    hooksController.dispose();
    router.dispose();
    theme.dispose();
  };
  const need = (signal = new AbortController().signal) =>
    hooksController.hooks.needModel({ app: 'journal', task: 'ocr', signal });
  return { core, need, user: userEvent.setup() };
}
type Opened = ReturnType<typeof open>;
const parts = async ({ core }: Opened, id: string) =>
  (await core.models.list()).find((model) => model.id === id)?.downloaded;

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(() => {
  close();
  cleanup();
});

describe('when an app needs a model', () => {
  it('names the app, the host and the size, and downloads only on the button', async () => {
    const shell = open();
    const download = vi.spyOn(shell.core.models, 'download');
    const answer = shell.need();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Journal needs a model');
    expect(dialog).toHaveTextContent('raw.githubusercontent.com');
    expect(within(dialog).getByRole('checkbox', { name: /English/ })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: /Hindi/ })).toBeChecked();
    expect(download).not.toHaveBeenCalled();
    await shell.user.click(within(dialog).getByRole('button', { name: 'Download (5.0 MB)' }));
    expect(await answer).toBe(true);
    expect(await parts(shell, 'tesseract')).toEqual(['eng', 'hin']);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('asks for agreement to a licence that needs it', async () => {
    const shell = open();
    const answer = shell.need();
    const dialog = await screen.findByRole('dialog');
    await shell.user.click(within(dialog).getByRole('radio', { name: /OCRia-nano/ }));
    const button = within(dialog).getByRole('button', { name: /^Download/ });
    expect(dialog).toHaveTextContent('$2 million');
    expect(dialog).toHaveTextContent('huggingface.co');
    expect(button).toBeDisabled();
    await shell.user.click(within(dialog).getByRole('checkbox', { name: /I agree/ }));
    await shell.user.click(button);
    expect(await answer).toBe(true);
    expect(await parts(shell, 'ocria-nano')).toEqual(['base']);
  });

  it('shows progress, and cancelling goes back to the choice', async () => {
    const shell = open('/', { downloadMs: 5000 });
    const answer = shell.need();
    const dialog = await screen.findByRole('dialog');
    await shell.user.click(within(dialog).getByRole('button', { name: /^Download/ }));
    expect(await within(dialog).findByRole('progressbar')).toBeInTheDocument();
    await shell.user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();
    await shell.user.click(within(dialog).getByRole('button', { name: 'Cancel download' }));
    expect(await within(dialog).findByRole('button', { name: /^Download/ })).toBeEnabled();
    await shell.user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await answer).toBe(false);
    expect(await parts(shell, 'tesseract')).toEqual([]);
  });

  it('says why a download failed, and can try again', async () => {
    const shell = open();
    vi.spyOn(shell.core.models, 'download').mockRejectedValueOnce(
      new SdkError('network', 'The download stopped. Check your connection and try again.'),
    );
    const answer = shell.need();
    const dialog = await screen.findByRole('dialog');
    await shell.user.click(within(dialog).getByRole('button', { name: /^Download/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The download stopped');
    await shell.user.click(within(dialog).getByRole('button', { name: /^Download/ }));
    expect(await answer).toBe(true);
  });

  it('closes when a model arrives from elsewhere, or nobody waits any more', async () => {
    const shell = open();
    const first = shell.need();
    await screen.findByRole('dialog');
    await act(() => shell.core.models.download('tesseract', { parts: [] }));
    expect(await first).toBe(true);

    await shell.core.models.remove('tesseract');
    const stop = new AbortController();
    const second = shell.need(stop.signal);
    await screen.findByRole('dialog');
    act(() => stop.abort());
    expect(await second).toBe(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('the Models tab', () => {
  const row = (name: string) => screen.findByRole('listitem', { name });
  const using = (name: string) => screen.getByRole('radio', { name: `Use ${name}` });

  it('downloads, adds a language, changes the model and deletes it', async () => {
    const shell = open('/settings/models');
    const { user } = shell;
    expect(await row('Tesseract')).toHaveTextContent('Not downloaded');
    expect(using('Tesseract')).toBeDisabled();
    await user.click(await screen.findByRole('button', { name: 'Download: Tesseract' }));
    const first = await screen.findByRole('dialog');
    await user.click(within(first).getByRole('checkbox', { name: /Hindi/ }));
    await user.click(within(first).getByRole('button', { name: /^Download/ }));
    await waitFor(() => expect(using('Tesseract')).toBeChecked());
    expect(await parts(shell, 'tesseract')).toEqual(['eng']);

    await user.click(screen.getByRole('button', { name: 'Add languages: Tesseract' }));
    const second = await screen.findByRole('dialog');
    await user.click(within(second).getByRole('button', { name: 'Download (1.1 MB)' }));
    await waitFor(async () => expect(await parts(shell, 'tesseract')).toEqual(['eng', 'hin']));

    await act(() => shell.core.models.download('ocria-nano', { parts: [], acceptLicence: true }));
    await user.click(await screen.findByRole('radio', { name: 'Use OCRia-nano' }));
    await waitFor(() => expect(using('OCRia-nano')).toBeChecked());
    expect(using('Tesseract')).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Delete OCRia-nano' }));
    const confirm = await screen.findByRole('dialog');
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(using('Tesseract')).toBeChecked());
    expect(await parts(shell, 'ocria-nano')).toEqual([]);
  });

  it('is linked from Storage once a model takes space', async () => {
    const shell = open('/settings/storage');
    await screen.findByRole('heading', { name: 'Space used' });
    expect(screen.queryByRole('button', { name: 'Manage models' })).not.toBeInTheDocument();
    await act(() => shell.core.models.download('tesseract', { parts: [] }));
    await shell.user.click(await screen.findByRole('button', { name: 'Manage models' }));
    expect(await screen.findByRole('heading', { name: 'Reading text' })).toBeInTheDocument();
  });
});
