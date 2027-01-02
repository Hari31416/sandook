// Tesseract, called directly. `tesseract.js` would start a worker of its own and keep the language
// files in IndexedDB.
import createTesseract from 'tesseract.js-core/tesseract-core-simd-lstm.js';
import wasmUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm?url';
import { eraseGrid, type Grey } from './rules.js';
import { readWords, type Word } from './tesseract-words.js';

/** Degrees the page has to turn clockwise to be upright. */
export type Turned = 0 | 90 | 180 | 270;

export interface Tesseract {
  recognize(png: Uint8Array): Promise<{ words: Word[]; turned: Turned }>;
  /** For a page that was already turned. */
  recognizeUpright(png: Uint8Array): Promise<Word[]>;
}

const LSTM_ONLY = 1;
/** Finds columns and blocks by itself. */
const AUTOMATIC_LAYOUT = '3';
const EXIF: Record<Turned, number> = { 0: 1, 90: 6, 180: 3, 270: 8 };
/** Below this, the page may be lying on its side. */
const SURE = 0.7;

async function greyOf(png: Uint8Array): Promise<Grey> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(png)], { type: 'image/png' }));
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no canvas');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = context.getImageData(0, 0, width, height);
  const pixels = new Uint8Array(width * height);
  for (let at = 0; at < pixels.length; at++) {
    const [red, green, blue] = [data[at * 4], data[at * 4 + 1], data[at * 4 + 2]] as number[];
    pixels[at] = ((red as number) * 77 + (green as number) * 150 + (blue as number) * 29) >> 8;
  }
  return { pixels, width, height };
}

/** The simplest kind of picture that Tesseract reads. */
function pgm({ pixels, width, height }: Grey): Uint8Array {
  const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
  const bytes = new Uint8Array(head.length + pixels.length);
  bytes.set(head);
  bytes.set(pixels, head.length);
  return bytes;
}

export async function loadTesseract(languages: Map<string, Uint8Array>): Promise<Tesseract> {
  const core = await createTesseract({
    locateFile: () => wasmUrl,
    TesseractProgress: () => {},
    print: () => {},
    printErr: () => {},
  });
  for (const [name, bytes] of languages) core.FS.writeFile(name, bytes);
  const codes = [...languages.keys()].map((name) => name.replace('.traineddata', ''));
  const api = new core.TessBaseAPI();
  if (api.Init(null, codes.join('+'), LSTM_ONLY) !== 0) {
    throw new Error('Tesseract did not start');
  }
  api.SetVariable('tessedit_pageseg_mode', AUTOMATIC_LAYOUT);

  function read(turned: Turned) {
    api.SetImageFile(EXIF[turned], 0);
    api.Recognize(null);
    return { ...readWords(api.GetTSVText(0)), turned };
  }

  async function show(png: Uint8Array) {
    const grey = await greyOf(png);
    eraseGrid(grey);
    core.FS.writeFile('/input', pgm(grey));
  }

  return {
    async recognize(png) {
      await show(png);
      let best = read(0);
      if (best.words.length > 0 && best.sureness < SURE) {
        for (const turned of [90, 180, 270] as const) {
          const other = read(turned);
          if (other.score > best.score * 1.2) best = other;
        }
      }
      return best;
    },
    async recognizeUpright(png) {
      await show(png);
      return read(0).words;
    },
  };
}
