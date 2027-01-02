// Scans and their pages: what is stored, and how text gets in and out.
import type { FileInfo, Item, Json, OcrOptions, Query, Rec, Sdk, Write } from '@sandook/sdk';

export const SCANS = 'scans';
export const PAGES = 'pages';
export const ACCEPT = ['application/pdf', 'image/*'];

/** A text item is limited to 1 MB. */
const MAX_TEXT_ITEM = 1_000_000;

export interface ScanData {
  name: string;
  sourceFile: string;
  pageCount: number;
  /** The name of the model that read it. */
  model: string;
  createdAt: number;
}

export interface PageData {
  scan: string;
  /** From 1. */
  number: number;
  /** What search shows. */
  title: string;
  /** Markdown. */
  text: string;
  source: 'text' | 'ocr' | 'failed';
}

export type Scan = ScanData & { id: string };

/** The same every time, so reading again replaces the pages. */
const pageId = (scan: string, number: number) => `${scan}:${number}`;

export async function listAll<T>(
  { records }: Pick<Sdk, 'records'>,
  collection: string,
  query: Query,
): Promise<Rec<T>[]> {
  const items: Rec<T>[] = [];
  let cursor: string | undefined;
  do {
    const page = await records.list<T>(collection, { ...query, ...(cursor && { cursor }) });
    items.push(...page.items);
    cursor = page.next;
  } while (cursor);
  return items;
}

export async function loadPages(sdk: Sdk, scan: string): Promise<PageData[]> {
  const found = await listAll<PageData>(sdk, PAGES, { index: 'scan', equals: scan });
  return found.map(({ data }) => data).sort((a, b) => a.number - b.number);
}

/** Reads a file, and returns what to write. Writing it all at once is up to the caller. */
export async function readFile(
  sdk: Sdk,
  file: Pick<FileInfo, 'id' | 'name'>,
  options: OcrOptions,
  /** When reading again. */
  before?: Scan,
): Promise<{ id: string; pages: PageData[]; writes: Write[] }> {
  const result = await sdk.ai.ocr(file.id, options);
  const id = before?.id ?? crypto.randomUUID();
  const scan: ScanData = {
    name: file.name,
    sourceFile: file.id,
    pageCount: result.pages.length,
    model: result.model,
    createdAt: before?.createdAt ?? Date.now(),
  };
  const pages = result.pages.map(({ markdown, source }, at): PageData => {
    const number = at + 1;
    return { scan: id, number, title: `${file.name}, page ${number}`, text: markdown, source };
  });
  const put = (collection: string, key: string, data: object): Write => ({
    op: 'put',
    collection,
    id: key,
    data: data as Json,
  });
  return {
    id,
    pages,
    writes: [
      put(SCANS, id, scan),
      ...pages.map((page) => put(PAGES, pageId(id, page.number), page)),
    ],
  };
}

export const textOf = (pages: readonly PageData[]) =>
  pages
    .map(({ text }) => text.trim())
    .filter(Boolean)
    .join('\n\n');

/** The text as an item, or as a file when it is too long for one. */
export async function toItem(sdk: Sdk, name: string, text: string): Promise<Item> {
  const mime = 'text/markdown';
  const data = new Blob([text], { type: mime });
  if (data.size <= MAX_TEXT_ITEM) return { kind: 'text', mime, text };
  const { id } = await sdk.files.create(data, { name: `${name.replace(/\.[^.]+$/, '')}.md` });
  return { kind: 'file', mime, fileId: id };
}

export async function sendText(sdk: Sdk, name: string, text: string): Promise<void> {
  const item = await toItem(sdk, name, text);
  try {
    await sdk.actions.send([item]);
  } finally {
    // The other app has access of its own by now.
    if (item.kind === 'file') await sdk.files.remove(item.fileId);
  }
}

export async function deleteScan(sdk: Sdk, { id, sourceFile }: Scan): Promise<void> {
  const pages = await listAll<PageData>(sdk, PAGES, { index: 'scan', equals: id });
  await sdk.records.batch([
    { op: 'delete', collection: SCANS, id },
    ...pages.map((page): Write => ({ op: 'delete', collection: PAGES, id: page.id })),
  ]);
  // The same file can be behind another scan.
  const others = await listAll<ScanData>(sdk, SCANS, {});
  if (others.some(({ data }) => data.sourceFile === sourceFile)) return;
  if (await sdk.files.info(sourceFile)) await sdk.files.remove(sourceFile);
}

export type Route = { view: 'list' } | { view: 'scan'; id: string; page?: number };

export const scanRoute = (id: string) => `/scan/${encodeURIComponent(id)}`;

export function parseRoute(path: string): Route {
  const [, kind, raw] = /^\/(scan|page)\/([^/?#]+)/.exec(path) ?? [];
  if (!raw) return { view: 'list' };
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return { view: 'list' };
  }
  if (kind === 'scan') return { view: 'scan', id };
  const [, scan, page] = /^(.+):(\d+)$/.exec(id) ?? [];
  return scan ? { view: 'scan', id: scan, page: Number(page) } : { view: 'list' };
}
