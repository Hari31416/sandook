// What crosses between the runtime and the worker that holds a model. The runtime sends one request
// at a time and waits for its answer.

export type PageSource = 'text' | 'ocr' | 'failed';

export interface OcrPage {
  markdown: string;
  source: PageSource;
}

/** The first message, which has no reply: where the WASM files are. */
export interface Setup {
  type: 'setup';
  liteparse: string;
  tesseract: string;
}

export type Request =
  | { type: 'load'; model: string; files: Map<string, Blob> }
  | { type: 'open'; file: Blob }
  /** Numbered from 1. */
  | { type: 'page'; number: number };

export type Reply =
  | { type: 'loaded' }
  | { type: 'opened'; pages: number }
  | { type: 'page'; page: OcrPage }
  /** The file cannot be read at all. The message is for the user. */
  | { type: 'unreadable'; message: string }
  /** The code inside is broken, and the worker has to be replaced. */
  | { type: 'broken'; message: string };
