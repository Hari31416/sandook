import {
  EncryptedPDFError,
  PDFArray,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFDict,
} from 'pdf-lib';
import { parsePages } from './pages';

export interface Source {
  name: string;
  data: Blob;
}

/** Makes a smaller JPEG, or returns undefined if the picture cannot be read. */
export type ShrinkJpeg = (jpeg: Blob, level: Level) => Promise<Jpeg | undefined>;
export interface Jpeg {
  bytes: Uint8Array;
  width: number;
  height: number;
}
export type Level = 'light' | 'medium' | 'strong';

/** The long side of an A4 page, in points. */
const LONG_SIDE = 842;
const SMALLEST = 100;

async function load({ name, data }: Source): Promise<PDFDocument> {
  const bytes = await data.arrayBuffer();
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (error instanceof EncryptedPDFError) {
      throw new Error(`${name} is locked with a password.`, { cause: error });
    }
    throw new Error(`${name} could not be read as a PDF.`, { cause: error });
  }
}

async function save(pdf: PDFDocument): Promise<Blob> {
  // A copy, because the type of the bytes allows a shared buffer, which a Blob does not take.
  return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' });
}

export async function mergePdfs(sources: Source[]): Promise<Blob> {
  const merged = await PDFDocument.create();
  for (const source of sources) {
    const pdf = await load(source);
    const pages = await merged.copyPages(pdf, pdf.getPageIndices());
    pages.forEach((page) => merged.addPage(page));
  }
  return save(merged);
}

export async function takePages(source: Source, pages: string): Promise<Blob> {
  const pdf = await load(source);
  const taken = await PDFDocument.create();
  const copies = await taken.copyPages(pdf, parsePages(pages, pdf.getPageCount()));
  copies.forEach((page) => taken.addPage(page));
  return save(taken);
}

/** One page for each picture, as long as an A4 page and shaped like the picture. */
export async function picturesToPdf(pictures: Jpeg[]): Promise<Blob> {
  const pdf = await PDFDocument.create();
  for (const { bytes, width, height } of pictures) {
    const scale = LONG_SIDE / Math.max(width, height);
    const size = { width: width * scale, height: height * scale };
    const page = pdf.addPage([size.width, size.height]);
    page.drawImage(await pdf.embedJpg(bytes), { x: 0, y: 0, ...size });
  }
  return save(pdf);
}

/** Makes the photos in a PDF smaller. Text and drawings stay as they are. */
export async function shrinkPdf(source: Source, level: Level, shrink: ShrinkJpeg): Promise<Blob> {
  const pdf = await load(source);
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || !isPlainPhoto(object.dict)) continue;
    const before = object.getContents();
    const after = await shrink(new Blob([new Uint8Array(before)], { type: 'image/jpeg' }), level);
    if (!after || after.bytes.length >= before.length) continue;

    const { dict } = object;
    dict.set(PDFName.of('Width'), PDFNumber.of(after.width));
    dict.set(PDFName.of('Height'), PDFNumber.of(after.height));
    // The canvas always writes RGB, also for a grey photo.
    dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
    dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    dict.delete(PDFName.of('DecodeParms'));
    pdf.context.assign(ref, PDFRawStream.of(dict, after.bytes));
  }
  const result = await save(pdf);
  if (result.size >= source.data.size) {
    throw new Error(`${source.name} has no photos that can be made smaller at this setting.`);
  }
  return result;
}

/** A JPEG in RGB or grey. Others, such as CMYK, would come back with the wrong colours. */
function isPlainPhoto(dict: PDFDict): boolean {
  const get = (key: string) => dict.lookup(PDFName.of(key));
  if (get('Subtype') !== PDFName.of('Image')) return false;
  const filter = get('Filter');
  const jpeg = PDFName.of('DCTDecode');
  const isJpeg =
    filter === jpeg ||
    (filter instanceof PDFArray && filter.size() === 1 && filter.lookup(0) === jpeg);
  // A decode array or a colour-key mask refers to the original colour values.
  if (!isJpeg || get('Decode') || get('Mask') instanceof PDFArray) return false;
  const [width, height] = [get('Width'), get('Height')];
  if (!(width instanceof PDFNumber) || !(height instanceof PDFNumber)) return false;
  if (width.asNumber() < SMALLEST && height.asNumber() < SMALLEST) return false;

  const space = get('ColorSpace');
  if (space === PDFName.of('DeviceRGB') || space === PDFName.of('DeviceGray')) return true;
  if (!(space instanceof PDFArray) || space.lookup(0) !== PDFName.of('ICCBased')) return false;
  const profile = space.lookup(1);
  const channels =
    profile instanceof PDFRawStream ? profile.dict.lookup(PDFName.of('N')) : undefined;
  return channels instanceof PDFNumber && [1, 3].includes(channels.asNumber());
}
