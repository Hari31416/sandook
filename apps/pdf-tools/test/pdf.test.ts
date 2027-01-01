// @vitest-environment node
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { parsePages } from '../src/pages';
import { mergePdfs, shrinkPdf, takePages } from '../src/pdf';

/** A PDF whose pages have these widths, which tells them apart. */
async function pdf(name: string, widths: number[]) {
  const made = await PDFDocument.create();
  widths.forEach((width) => made.addPage([width, 100]));
  return { name, data: new Blob([new Uint8Array(await made.save())]) };
}
const widths = async (data: Blob) =>
  (await PDFDocument.load(await data.arrayBuffer())).getPages().map((page) => page.getWidth());

describe('parsePages', () => {
  it('reads pages and ranges in the order given', () => {
    expect(parsePages('1-3, 5', 5)).toEqual([0, 1, 2, 4]);
    expect(parsePages('3 - 1,2,', 3)).toEqual([2, 1, 0, 1]);
  });
  it.each(['', ' , ', 'a', '1-', '1-2-3', '0', '4', '2-4', '1-999999999', '1.5'])(
    'refuses "%s" of 3 pages',
    (text) => expect(() => parsePages(text, 3)).toThrow(/page/),
  );
});

describe('PDFs', () => {
  it('merges in order', async () => {
    const merged = await mergePdfs([await pdf('b', [30]), await pdf('a', [10, 20])]);
    expect(await widths(merged)).toEqual([30, 10, 20]);
  });
  it('takes out pages', async () => {
    expect(await widths(await takePages(await pdf('a', [10, 20, 30]), '3,1'))).toEqual([30, 10]);
  });
  it('names a file it cannot read', async () => {
    const bad = { name: 'bad.pdf', data: new Blob(['hello']) };
    await expect(mergePdfs([bad])).rejects.toThrow('bad.pdf could not be read as a PDF.');
  });
});

describe('shrinkPdf', () => {
  async function withPhoto(extra: Record<string, unknown>) {
    const made = await PDFDocument.create();
    made.addPage();
    const dict = made.context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 400,
      Height: 300,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
      ...extra,
    } as Parameters<typeof made.context.obj>[0]);
    made.context.register(PDFRawStream.of(dict as never, new Uint8Array(20_000).fill(7)));
    return { name: 'photo.pdf', data: new Blob([new Uint8Array(await made.save())]) };
  }
  const smaller = () =>
    vi.fn(async () => ({ bytes: new Uint8Array(500).fill(1), width: 200, height: 150 }));

  it('replaces a grey photo and says it is RGB now', async () => {
    const source = await withPhoto({});
    const result = await shrinkPdf(source, 'medium', smaller());
    expect(result.size).toBeLessThan(source.data.size);
    const read = await PDFDocument.load(await result.arrayBuffer());
    const photo = read.context
      .enumerateIndirectObjects()
      .map(([, object]) => object)
      .find((object) => object instanceof PDFRawStream && object.contents.length === 500);
    const dict = (photo as PDFRawStream).dict;
    expect(dict.get(PDFName.of('ColorSpace'))).toBe(PDFName.of('DeviceRGB'));
    expect(dict.get(PDFName.of('Width'))).toEqual(PDFNumber.of(200));
  });
  it.each([
    ['CMYK', { ColorSpace: 'DeviceCMYK' }],
    ['a decode array', { Decode: [1, 0] }],
    ['a colour-key mask', { Mask: [0, 1] }],
    ['another compression', { Filter: 'JPXDecode' }],
  ])('leaves a photo with %s alone', async (_name, extra) => {
    const shrink = smaller();
    await expect(shrinkPdf(await withPhoto(extra), 'medium', shrink)).rejects.toThrow(/no photos/);
    expect(shrink).not.toHaveBeenCalled();
  });
  it('says so when nothing got smaller', async () => {
    const source = await withPhoto({});
    await expect(shrinkPdf(source, 'light', async () => undefined)).rejects.toThrow(/no photos/);
  });
});
