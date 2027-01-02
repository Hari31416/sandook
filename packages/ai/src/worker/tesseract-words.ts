// Turns Tesseract's table of boxes into words that LiteParse can lay out.

type Box = [x0: number, y0: number, x1: number, y1: number];

export interface Word {
  text: string;
  bbox: Box;
  /** 0 to 1. */
  confidence: number;
}

/** Below this, Tesseract has mostly read specks. A word it doubts is better than a missing one. */
const minConfidence = (text: string) => (/[\p{L}\p{N}]{2}/u.test(text) ? 10 : 30);

/** How much of the smaller box the other one covers. */
function overlap(a: Box, b: Box): number {
  const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (width <= 0 || height <= 0) return 0;
  const area = ([x0, y0, x1, y1]: Box) => (x1 - x0) * (y1 - y0);
  return (width * height) / Math.min(area(a), area(b));
}

/** Two readings of the same word, such as "lantem" and "lantern", or "61050" and "1050". */
function alike(a: string, b: string): boolean {
  if (a.includes(b) || b.includes(a)) return true;
  const pairs = (text: string) =>
    new Set([...text].map((letter, at) => letter + (text[at + 1] ?? '')));
  const [first, second] = [pairs(a), pairs(b)];
  const shared = [...first].filter((pair) => second.has(pair)).length;
  return shared * 2 >= Math.min(first.size, second.size);
}

/**
 * `score` is higher for a page read the right way up: sure words, written across. Tesseract also
 * reads lines that run up or down the page, so confidence alone does not show a turned one.
 */
export function readWords(tsv: string): { words: Word[]; score: number; sureness: number } {
  const found: (Word & { own: Box })[] = [];
  let line: [top: number, bottom: number] = [0, 0];
  for (const row of tsv.split('\n')) {
    const cells = row.split('\t');
    const [x = 0, y = 0, width = 0, height = 0, confidence = 0] = cells.slice(6, 11).map(Number);
    if (cells[0] === '4') line = [y, y + height];
    if (cells[0] !== '5') continue;
    // A table's border next to a word becomes part of it.
    const text = (cells[11] ?? '').trim().replace(/^[|¦_]+|[|¦_]+$/g, '');
    if (!text || confidence < minConfidence(text)) continue;
    found.push({
      text,
      own: [x, y, x + width, y + height],
      // The height of the whole line, or a word without tall letters would seem to sit on another.
      bbox: [x, line[0], x + width, line[1]],
      confidence: confidence / 100,
    });
  }

  // Around a table, Tesseract reads some words twice.
  const kept: typeof found = [];
  for (const word of [...found].sort((a, b) => b.confidence - a.confidence)) {
    const twice = kept.some(
      (other) => overlap(other.own, word.own) > 0.5 && alike(other.text, word.text),
    );
    if (!twice) kept.push(word);
  }
  const words = found.filter((word) => kept.includes(word));

  // A box in Hindi can reach over the words after it, which would hide them.
  words.forEach((word, at) => {
    const next = words[at + 1];
    const sameLine = next?.bbox[1] === word.bbox[1] && next.bbox[3] === word.bbox[3];
    if (next && sameLine && next.bbox[0] > word.bbox[0]) {
      const space = (word.bbox[3] - word.bbox[1]) / 5;
      word.bbox[2] = Math.max(word.bbox[0] + 1, Math.min(word.bbox[2], next.bbox[0] - space));
    }
  });

  let letters = 0;
  let score = 0;
  for (const { text, own, confidence } of words) {
    letters += text.length;
    const across = text.length < 3 || own[2] - own[0] > own[3] - own[1];
    if (across) score += confidence * text.length;
  }
  return {
    words: words.map(({ text, bbox, confidence }) => ({ text, bbox, confidence })),
    score,
    sureness: letters ? score / letters : 0,
  };
}
