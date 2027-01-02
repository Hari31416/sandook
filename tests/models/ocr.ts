import { afterAll, beforeAll, expect, it } from 'vitest';
import { bench } from './bench.js';
import { HINDI, INVOICE, TABLE } from './pages.js';

const spaces = (text: string) => text.replace(/\s+/g, ' ').trim();
/** What a person would read: no markdown and no lines around cells. */
const plain = (markdown: string) =>
  spaces(
    markdown
      .normalize('NFC')
      .replace(/^#+ /gm, '')
      .replace(/^\|[-| ]+\|$/gm, '')
      .replaceAll('|', ' '),
  );

/** The share of letters that have to change. */
export function errorRate(read: string, truth: string): number {
  const [a, b] = [[...plain(read)], [...spaces(truth.normalize('NFC'))]];
  let row = b.map((_, at) => at + 1);
  a.forEach((letter, i) => {
    let corner = i;
    let left = i + 1;
    row = b.map((other, j) => {
      const above = row[j] as number;
      left = Math.min(above + 1, left + 1, corner + (letter === other ? 0 : 1));
      corner = above;
      return left;
    });
  });
  return (row.at(-1) ?? 0) / b.length;
}

const invoice = INVOICE.join(' ');
const hindi = HINDI.join(' ');
const table = ['Parts list', ...TABLE.flat(), 'Prices are in rupees.'].join(' ');

export interface Limits {
  english: number;
  hindi: number;
  table: number;
}

/** The same checks for every model, each with its own limits. */
export function testModel(model: string, parts: string[], limits: Limits) {
  let own: Awaited<ReturnType<typeof bench>>;
  beforeAll(async () => void (own = await bench()));
  afterAll(() => own?.close());

  async function read(fixture: string, using = parts) {
    const result = await own.read(model, using, fixture);
    if (!('pages' in result)) throw new Error(`${result.code}: ${result.message}`);
    return result.pages.map(({ markdown, source }) => ({ markdown, source }));
  }
  /** Shows the text when it fails. */
  function close(page: { markdown: string } | undefined, truth: string, limit: number) {
    const rate = errorRate(page?.markdown ?? '', truth);
    expect(rate, `error rate of:\n${page?.markdown}`).toBeLessThanOrEqual(limit);
  }

  it('reads a scan page by page', async () => {
    const pages = await read('scan.pdf');
    expect(pages.map(({ source }) => source)).toEqual(['ocr', 'ocr', 'ocr', 'ocr']);
    close(pages[0], invoice, limits.english);
    close(pages[1], hindi, limits.hindi);
    expect(pages[2]?.markdown).toBe('');
    close(pages[3], table, limits.table);
  });

  it('reads a photo', async () => {
    const [page] = await read('photo.jpg');
    close(page, invoice, limits.english);
  });

  it('reads pages that lie on their side or head', async () => {
    const pages = await read('turned.pdf');
    close(pages[0], invoice, limits.english);
    close(pages[1], table, limits.table);
    close(pages[2], table, limits.table);
  });

  it('takes the text a PDF already has, and reads only the pictures', async () => {
    const pages = await read('mixed.pdf');
    expect(pages.map(({ source }) => source)).toEqual(['text', 'ocr']);
    close(pages[0], invoice, 0);
    close(pages[1], invoice, limits.english);
  });

  it('reads Hindi from the picture of the page, also when the PDF has text', async () => {
    const [page] = await read('hindi-text.pdf');
    expect(page?.source).toBe('ocr');
    close(page, hindi, limits.hindi);
  });

  it('says why it cannot read a file, and goes on with the next', async () => {
    expect(await own.read(model, parts, 'locked.pdf')).toEqual({
      code: 'invalid',
      message: 'This PDF is locked with a password.',
    });
    expect(await own.read(model, parts, 'damaged.pdf')).toMatchObject({ code: 'invalid' });
    expect(await own.read(model, parts, 'missing.pdf')).toMatchObject({ code: 'invalid' });
    close((await read('text.pdf'))[0], invoice, 0);
  });
}
