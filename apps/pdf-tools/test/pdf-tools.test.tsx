// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createFakeCore, fakeShellHooks } from '@sandook/core/testing';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PDFDocument } from 'pdf-lib';
import { afterEach, expect, it } from 'vitest';
import logic from '../src/logic';
import { PdfTools } from '../src/pdf-tools';

afterEach(cleanup);

async function setup(route = '/') {
  const shell = fakeShellHooks();
  shell.route = { ...shell.route, current: () => route, watch: () => () => {} };
  const core = createFakeCore({}, shell);
  const sdk = await core.apps.sdk('journal');
  for (const { id } of await sdk.files.list()) await sdk.files.remove(id);
  const addPdf = async (name: string, pages: number) => {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < pages; i += 1) pdf.addPage();
    const data = new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' });
    return sdk.files.create(data, { name });
  };
  return { core, sdk, addPdf, user: userEvent.setup() };
}

it('merges the chosen PDFs into a new file', async () => {
  const { sdk, addPdf, user } = await setup();
  await addPdf('one.pdf', 1);
  await addPdf('two.pdf', 2);
  render(<PdfTools sdk={sdk} />);

  await user.click(await screen.findByRole('checkbox', { name: 'two.pdf' }));
  expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: 'one.pdf' }));
  await user.click(screen.getByRole('button', { name: 'Merge' }));

  expect(await screen.findByText('two-merged.pdf')).toBeInTheDocument();
  const merged = (await sdk.files.list()).find((file) => file.name === 'two-merged.pdf');
  const read = await PDFDocument.load(await (await sdk.files.read(merged?.id ?? '')).arrayBuffer());
  expect(read.getPageCount()).toBe(3);
});

it('shows a wrong page and stores nothing', async () => {
  const { sdk, addPdf, user } = await setup();
  await addPdf('one.pdf', 1);
  render(<PdfTools sdk={sdk} />);
  await user.click(await screen.findByRole('checkbox', { name: 'one.pdf' }));
  await user.click(screen.getByRole('tab', { name: 'Take out pages' }));
  await user.type(screen.getByLabelText('Pages'), '4{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('There is no page 4. This PDF has 1.');
  expect(await sdk.files.list()).toHaveLength(1);
});

it('selects what another app sent, in order', async () => {
  const { sdk, addPdf } = await setup();
  const [a, b] = [await addPdf('a.pdf', 1), await addPdf('b.pdf', 1)];
  const items = [b, a].map((file) => ({ kind: 'file', mime: file.mime, fileId: file.id }) as const);
  const result = await logic.actions?.open?.(items, {
    sdk,
    signal: new AbortController().signal,
    progress: () => {},
  });
  cleanup();
  const routed = { ...sdk, route: { ...sdk.route, current: async () => result?.open ?? '/' } };
  render(<PdfTools sdk={routed} />);
  expect(await screen.findByRole('checkbox', { name: 'b.pdf' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'a.pdf' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'b.pdf' }).closest('label')).toHaveTextContent(/^1/);
});

it('removes a file from the app', async () => {
  const { sdk, addPdf, user } = await setup();
  await addPdf('one.pdf', 1);
  render(<PdfTools sdk={sdk} />);
  await user.click(await screen.findByRole('button', { name: 'Remove one.pdf' }));
  expect(await screen.findByText('Add PDFs or pictures to start.')).toBeInTheDocument();
  expect(await sdk.files.list()).toEqual([]);
});
