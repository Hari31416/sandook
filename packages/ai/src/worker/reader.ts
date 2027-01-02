// Reads one page at a time. LiteParse opens the file, finds which pages are pictures, and writes the
// markdown. The model only recognises text.
import init, {
  LiteParse,
  OcriaNano,
  type LiteParseConfig,
  type LiteParseInit,
  type OcriaNanoRecognizer,
  type ParsedPage,
} from '@llamaindex/liteparse-wasm';
import liteparseUrl from '@llamaindex/liteparse-wasm/liteparse_wasm_bg.wasm?url';
import type { OcrPage } from '../protocol.js';
import { sidewaysBy } from './sideways.js';
import { loadTesseract, type Tesseract } from './tesseract.js';

/** The message is for the user. */
export class Unreadable extends Error {}

export interface OpenFile {
  bytes: Uint8Array;
  pages: number;
  /** The long side of a picture, in pixels. */
  picture?: number;
}

export interface Reader {
  /** Pages are numbered from 1. */
  read(file: OpenFile, number: number): Promise<OcrPage>;
}

type Options = Partial<LiteParseInit>;

const COMMON: LiteParseConfig = { outputFormat: 'markdown', quiet: true, imageMode: 'off' };
/** What a PDF page is drawn at to be read. */
const DPI = 300;
/** What LiteParse takes a picture to have, whatever its size. */
const PICTURE_DPI = 150;
/** The long side of an A4 page at `DPI`. */
const LONG_SIDE = 3508;
const MAX_SIDE = 6000;

/**
 * LiteParse puts spaces inside the words of Hindi and its neighbours when it takes them from the
 * PDF, so those pages are read from their picture.
 */
const INDIC = /[\u0900-\u0dff]/;

const isPdf = (bytes: Uint8Array) =>
  new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-');

/** Upright, as a camera meant it, and not larger than a model can use. */
async function picture(file: Blob): Promise<OpenFile> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Unreadable('This picture is damaged, or of a kind that cannot be read.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no canvas');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const png = await canvas.convertToBlob({ type: 'image/png' });
  return {
    bytes: new Uint8Array(await png.arrayBuffer()),
    pages: 1,
    picture: Math.max(width, height),
  };
}

export async function openFile(file: Blob): Promise<OpenFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPdf(bytes)) return picture(file);
  const parser = new LiteParse({ ...COMMON, ocrEnabled: false });
  try {
    const session = await parser.openBatchSession(bytes, 1);
    const pages = session.totalPages;
    session.free();
    return { bytes, pages };
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    throw new Unreadable(
      /password|encrypt/i.test(String(error))
        ? 'This PDF is locked with a password.'
        : 'This PDF is damaged and cannot be read.',
    );
  } finally {
    parser.free();
  }
}

/** Runs one page through LiteParse. */
async function parse(
  make: (options: Options) => LiteParse,
  file: OpenFile,
  number: number,
  options: Options = {},
) {
  const parser = make({ ...COMMON, ocrEnabled: true, targetPages: String(number), ...options });
  try {
    // It may keep or detach what it is given.
    const result = await parser.parse(file.bytes.slice());
    const [failure] = result.pageErrors;
    if (failure) throw new Error(failure.message);
    return result;
  } finally {
    parser.free();
  }
}

function toPage(page: ParsedPage | undefined): OcrPage {
  // Only what a model read has a confidence.
  const own = page?.textItems.some((item) => item.confidence === undefined);
  const read = page?.textItems.some((item) => item.confidence !== undefined);
  return { markdown: page?.markdown.trim() ?? '', source: own && !read ? 'text' : 'ocr' };
}

/** What both models share. `indic` says whether the model knows those scripts. */
function pageReader(
  readPage: (file: OpenFile, number: number) => Promise<ParsedPage | undefined>,
  indic: boolean,
): Reader {
  return {
    async read(file, number) {
      const page = await readPage(file, number);
      const ownIndic = page?.textItems.some(
        ({ text, confidence }) => confidence === undefined && INDIC.test(text),
      );
      if (!indic || !ownIndic) return toPage(page);
      const { screenshots } = await parse((options) => new LiteParse(options), file, number, {
        ocrEnabled: false,
        extractScreenshots: true,
        dpi: DPI,
      });
      const shot = screenshots[0];
      if (!shot) return toPage(page);
      const drawn: OpenFile = {
        bytes: new Uint8Array(shot.imageBytes),
        pages: 1,
        picture: Math.max(shot.width, shot.height),
      };
      return toPage(await readPage(drawn, 1));
    },
  };
}

function dpiFor({ picture: side }: OpenFile): number {
  if (side === undefined) return DPI;
  return Math.round(PICTURE_DPI * Math.min(2, Math.max(1, LONG_SIDE / side)));
}

function tesseractPages(tesseract: Tesseract) {
  return async (file: OpenFile, number: number): Promise<ParsedPage | undefined> => {
    let turned = 0;
    const dpi = dpiFor(file);
    const first = await parse((options) => new LiteParse(options), file, number, {
      dpi,
      ocrEngine: {
        recognize: async (png) => {
          const result = await tesseract.recognize(png);
          turned = result.turned;
          return result.words;
        },
      },
    });
    if (!turned) return first.pages[0];
    // The layout has to be worked out again on the upright page.
    const upright = await parse((options) => new LiteParse(options), file, number, {
      dpi,
      pageOrientationCorrections: [{ page: number, angle: 360 - turned }],
      ocrEngine: { recognize: (png) => tesseract.recognizeUpright(png) },
    });
    return upright.pages[0];
  };
}

function ocriaPages(ocria: OcriaNano) {
  const make = (options: Options) => LiteParse.withOcriaNano(options, ocria);
  return async (file: OpenFile, number: number) => {
    const first = (await parse(make, file, number)).pages[0];
    const turned = sidewaysBy(first?.textItems.filter((item) => item.confidence !== undefined));
    if (!turned) return first;
    // It reads the words, but the layout has to be worked out again on the upright page.
    const pageOrientationCorrections = [{ page: number, angle: turned }];
    return (await parse(make, file, number, { pageOrientationCorrections })).pages[0];
  };
}

async function bytesOf(files: Map<string, Blob>): Promise<Map<string, Uint8Array>> {
  const entries = [...files].map(
    async ([name, blob]) => [name, new Uint8Array(await blob.arrayBuffer())] as const,
  );
  return new Map(await Promise.all(entries));
}

function loadOcria(files: Map<string, Uint8Array>): OcriaNano {
  const need = (name: string) => {
    const bytes = files.get(name);
    if (!bytes) throw new Error(`the model has no ${name}`);
    return bytes;
  };
  const recognizer = (script: string): OcriaNanoRecognizer => ({
    onnx: need(`rec_${script}.onnx`),
    charset: need(`rec_${script}.charset.json`),
    meta: need(`rec_${script}.meta.json`),
  });
  return OcriaNano.load({
    det: need('det.onnx'),
    detMeta: need('det.meta.json'),
    router: need('router.onnx'),
    recLatin: recognizer('latin'),
    recWorld: recognizer('world'),
    ...(files.has('rec_cjk.onnx') && { recCjk: recognizer('cjk') }),
    ...(files.has('rec_rtl.onnx') && { recRtl: recognizer('rtl') }),
    tablenet: need('tablenet.onnx'),
    tablenetAxial: need('tablenet_axial.bin'),
  });
}

export async function createReader(model: string, files: Map<string, Blob>): Promise<Reader> {
  const [bytes] = await Promise.all([bytesOf(files), init({ module_or_path: liteparseUrl })]);
  if (model === 'tesseract') {
    const tesseract = await loadTesseract(bytes);
    return pageReader(tesseractPages(tesseract), bytes.has('hin.traineddata'));
  }
  if (model === 'ocria-nano') return pageReader(ocriaPages(loadOcria(bytes)), true);
  throw new Error(`no code for the model ${model}`);
}
