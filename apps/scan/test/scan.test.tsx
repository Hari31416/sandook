// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createFakeCore, fakeShellHooks, type FakeState } from '@sandook/core/testing';
import { parseManifest, SdkError, type Item, type OcrPage } from '@sandook/sdk';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import manifest from '../manifest.json';
import logic from '../src/logic';
import { ScanApp } from '../src/scan-app';
import { PAGES, parseRoute, SCANS, type PageData, type ScanData } from '../src/scans';

afterEach(cleanup);

const PAGES_READ: OcrPage[] = [
  { markdown: '# Invoice\n\nTotal: 1050', source: 'ocr' },
  { markdown: '| Item | Price |\n|---|---|\n| Oil can | 640 |', source: 'ocr' },
  { markdown: '', source: 'failed' },
  { markdown: '', source: 'ocr' },
];
const pdf = (name = 'invoice.pdf') => new File(['%PDF-'], name, { type: 'application/pdf' });

/** Runs on the fake `journal`, which has the permission that Scan has. */
async function setup(state: Partial<FakeState> = {}) {
  const sent: Item[][] = [];
  const shell = fakeShellHooks({
    pickFiles: async () => [{ kind: 'upload', file: pdf() }],
    chooseAction: async ({ items }) => void sent.push(items),
  });
  const core = createFakeCore(
    { pages: PAGES_READ, models: { downloaded: { tesseract: ['eng'] } }, ...state },
    shell,
  );
  const sdk = await core.apps.sdk('journal');
  for (const { id } of await sdk.files.list()) await sdk.files.remove(id);
  const records = async () => ({
    scans: (await sdk.records.list<ScanData>(SCANS)).items,
    pages: (await sdk.records.list<PageData>(PAGES)).items,
  });
  const scanOne = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Scan a file' }));
    return screen.findByRole('heading', { name: 'invoice.pdf' });
  };
  return { core, sdk, sent, records, scanOne, user: userEvent.setup() };
}

it('has a valid manifest', () => {
  expect(parseManifest(manifest)).toMatchObject({ ok: true, ignored: [] });
});

it('understands its routes', () => {
  expect(parseRoute('/')).toEqual({ view: 'list' });
  expect(parseRoute('/scan/a-1')).toEqual({ view: 'scan', id: 'a-1' });
  expect(parseRoute('/page/a-1%3A12')).toEqual({ view: 'scan', id: 'a-1', page: 12 });
  expect(parseRoute('/page/a-1')).toEqual({ view: 'list' });
  expect(parseRoute('/scan/%')).toEqual({ view: 'list' });
});

describe('a scan', () => {
  it('reads a file, and shows each page with what went wrong', async () => {
    const { sdk, user, records, scanOne } = await setup();
    render(<ScanApp sdk={sdk} />);
    await scanOne(user);
    const page = (number: number) => screen.findByRole('region', { name: `Page ${number}` });
    expect(await page(1)).toHaveTextContent('Total: 1050');
    expect(within(await page(2)).getByRole('cell', { name: 'Oil can' })).toBeInTheDocument();
    expect(await page(3)).toHaveTextContent('This page could not be read.');
    expect(await page(4)).toHaveTextContent('There is no text on this page.');

    const { scans, pages } = await records();
    expect(scans).toMatchObject([
      { data: { name: 'invoice.pdf', pageCount: 4, model: 'Tesseract' } },
    ]);
    expect(pages.map(({ id }) => id)).toEqual([1, 2, 3, 4].map((n) => `${scans[0]?.id}:${n}`));
    expect(pages[1]?.data.title).toBe('invoice.pdf, page 2');
  });

  it('shows progress, and cancelling keeps nothing', async () => {
    const { sdk, user, records } = await setup({ pageMs: 40 });
    render(<ScanApp sdk={sdk} />);
    await user.click(await screen.findByRole('button', { name: 'Scan a file' }));
    expect(await screen.findByText('Page 2 of 4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Reading invoice.pdf')).not.toBeInTheDocument());
    expect(await records()).toEqual({ scans: [], pages: [] });
    await waitFor(async () => expect(await sdk.files.list()).toEqual([]));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('stops when the app closes', async () => {
    const { sdk, user, records } = await setup({ pageMs: 20 });
    const { unmount } = render(<ScanApp sdk={sdk} />);
    await user.click(await screen.findByRole('button', { name: 'Scan a file' }));
    await screen.findByText('Page 1 of 4');
    unmount();
    await waitFor(async () => expect(await sdk.files.list()).toEqual([]));
    expect(await records()).toEqual({ scans: [], pages: [] });
  });

  it('says why a file cannot be read', async () => {
    const { sdk, user } = await setup();
    sdk.ai.ocr = async () => {
      throw new SdkError('invalid', 'This PDF is locked with a password.');
    };
    render(<ScanApp sdk={sdk} />);
    await user.click(await screen.findByRole('button', { name: 'Scan a file' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('locked with a password');
  });

  it('sends its text, as a file when it is long', async () => {
    const { sdk, user, sent, scanOne, core } = await setup();
    render(<ScanApp sdk={sdk} />);
    await scanOne(user);
    await screen.findByText('Total: 1050');
    await user.click(screen.getByRole('button', { name: 'Send to...' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const text = `${PAGES_READ[0]?.markdown}\n\n${PAGES_READ[1]?.markdown}`;
    expect(sent[0]).toEqual([{ kind: 'text', mime: 'text/markdown', text }]);

    core.set({ pages: [{ markdown: 'long '.repeat(250_000), source: 'text' }] });
    await user.click(screen.getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(screen.queryByText('Total: 1050')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Send to...' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject([{ kind: 'file', mime: 'text/markdown' }]);
    // Its own access to that file ends.
    await waitFor(async () =>
      expect((await sdk.files.list()).map(({ name }) => name)).toEqual(['invoice.pdf']),
    );
  });

  it('can be read again, which replaces its pages', async () => {
    const { core, sdk, user, records, scanOne } = await setup();
    render(<ScanApp sdk={sdk} />);
    await scanOne(user);
    const before = await records();
    core.set({
      pages: PAGES_READ.map((page, at) => ({ ...page, markdown: `Better ${at + 1}` })),
      models: { downloaded: { 'ocria-nano': ['base'] } },
    });
    await user.click(screen.getByRole('button', { name: 'Read again' }));
    expect(await screen.findByText('Better 2')).toBeInTheDocument();
    expect(screen.getByText(/Read with OCRia-nano/)).toBeInTheDocument();
    const after = await records();
    expect(after.scans).toHaveLength(1);
    expect(after.pages.map(({ id }) => id)).toEqual(before.pages.map(({ id }) => id));
    expect(after.scans[0]?.data.createdAt).toBe(before.scans[0]?.data.createdAt);
  });

  it('is deleted with its pages and its file', async () => {
    const { sdk, user, records, scanOne } = await setup();
    render(<ScanApp sdk={sdk} />);
    await scanOne(user);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }),
    );
    expect(await screen.findByText(/its text will show up here/)).toBeInTheDocument();
    expect(await records()).toEqual({ scans: [], pages: [] });
    expect(await sdk.files.list()).toEqual([]);
  });

  it('waits for a file from another device', async () => {
    const { sdk, user, scanOne } = await setup();
    const { info } = sdk.files;
    let here = false;
    let tell: (ids: string[]) => void = () => {};
    sdk.files.info = async (id) => {
      const found = await info(id);
      return found && { ...found, here };
    };
    sdk.files.watch = (fn) => ((tell = fn), () => {});
    render(<ScanApp sdk={sdk} />);
    await scanOne(user);
    expect(await screen.findByText(/still on your other device/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read again' })).toBeDisabled();
    const [file] = await sdk.files.list();
    here = true;
    act(() => tell([file?.id ?? '']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Read again' })).toBeEnabled());
  });

  it('opens at the page that search found', async () => {
    const { sdk, user, scanOne, records } = await setup();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = function () {
      scrolled(this.getAttribute('aria-label'));
    };
    render(<ScanApp sdk={sdk} />);
    await scanOne(user);
    const { pages } = await records();
    await act(() => sdk.route.go(`/page/${encodeURIComponent(pages[1]?.id ?? '')}`));
    await waitFor(() => expect(scrolled).toHaveBeenCalledWith('Page 2'));
  });
});

describe('the action', () => {
  async function run(names: string[], signal = new AbortController().signal) {
    const ctx = await setup();
    const files = await Promise.all(names.map((name) => ctx.sdk.files.create(pdf(name), { name })));
    const progress: unknown[][] = [];
    const result = logic.actions?.['extract-text']?.(
      files.map(({ id, mime }) => ({ kind: 'file', fileId: id, mime })),
      { sdk: ctx.sdk, signal, progress: (...at) => progress.push(at) },
    );
    return { ...ctx, result, progress };
  }

  it('stores a scan, gives back the text and opens it', async () => {
    const { result, progress, records } = await run(['a.pdf']);
    const { items, open } = (await result) ?? {};
    const { scans, pages } = await records();
    expect(open).toBe(`/scan/${scans[0]?.id}`);
    expect(items).toMatchObject([{ kind: 'text', mime: 'text/markdown' }]);
    expect(pages).toHaveLength(4);
    expect(progress.at(-1)).toEqual([4, 4]);
  });

  it('takes several files, and opens the list', async () => {
    const { result, records, progress } = await run(['a.pdf', 'b.pdf']);
    expect((await result)?.open).toBe('/');
    expect((await records()).scans).toHaveLength(2);
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it('writes nothing when it is cancelled', async () => {
    const stop = new AbortController();
    stop.abort();
    const { result, records } = await run(['a.pdf'], stop.signal);
    await expect(result).rejects.toMatchObject({ code: 'cancelled' });
    expect(await records()).toEqual({ scans: [], pages: [] });
  });
});
