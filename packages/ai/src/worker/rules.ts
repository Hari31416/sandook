// Erases the lines of a table. Tesseract takes a grid for a picture and can leave out everything in
// it, without a word.

/** One byte for each pixel, 0 is black. */
export interface Grey {
  pixels: Uint8Array;
  width: number;
  height: number;
}

interface Run {
  /** The row, or the column for a line that goes down. */
  across: number;
  from: number;
  to: number;
}

interface Line {
  runs: Run[];
  from: number;
  to: number;
  area: number;
}

const DARK = 150;
/** Specks of light inside a line. */
const GAP = 3;
/** The long side of A4, in inches. Sizes are worked out as if the page were that large. */
const LONG_SIDE = 11.7;

/** `along` and `across` are the steps between pixels, so the same code finds lines both ways. */
function findLines(
  pixels: Uint8Array,
  size: { length: number; breadth: number; along: number; across: number },
  limits: { run: number; length: number; thickness: number },
): Line[] {
  const { length, breadth, along, across } = size;
  const done: Line[] = [];
  let open: Line[] = [];
  for (let row = 0; row < breadth; row++) {
    const runs: Run[] = [];
    let from = -1;
    let last = -1;
    for (let at = 0; at <= length; at++) {
      const dark = at < length && (pixels[row * across + at * along] as number) < DARK;
      if (dark) {
        if (from < 0) from = at;
        last = at;
      } else if (from >= 0 && (at - last > GAP || at === length)) {
        if (last - from >= limits.run) runs.push({ across: row, from, to: last });
        from = -1;
      }
    }
    // A tilted line is a staircase of runs, each touching the one before.
    const next: Line[] = [];
    for (const run of runs) {
      const touching = open.filter((line) => {
        const end = line.runs.at(-1) as Run;
        return end.from <= run.to + GAP && end.to >= run.from - GAP;
      });
      const line: Line = touching[0] ?? { runs: [], from: run.from, to: run.to, area: 0 };
      for (const other of touching.slice(1)) {
        line.runs.push(...other.runs);
        line.from = Math.min(line.from, other.from);
        line.to = Math.max(line.to, other.to);
        line.area += other.area;
        open = open.filter((each) => each !== other);
        if (next.includes(other)) next.splice(next.indexOf(other), 1);
      }
      line.runs.push(run);
      line.from = Math.min(line.from, run.from);
      line.to = Math.max(line.to, run.to);
      line.area += run.to - run.from + 1;
      if (!next.includes(line)) next.push(line);
    }
    done.push(...open.filter((line) => !next.includes(line)));
    open = next;
  }
  return [...done, ...open].filter((line) => {
    const extent = line.to - line.from + 1;
    return extent >= limits.length && line.area / extent <= limits.thickness;
  });
}

/**
 * Changes `pixels`. Only a grid goes, with lines both ways: a long word of Hindi has a line on top
 * that is part of its letters.
 */
export function eraseGrid({ pixels, width, height }: Grey): boolean {
  const inch = Math.max(width, height) / LONG_SIDE;
  const limits = { run: inch / 4, thickness: inch / 20 };
  const level = { length: width, breadth: height, along: 1, across: width };
  const upright = { length: height, breadth: width, along: width, across: 1 };
  const rows = findLines(pixels, level, { ...limits, length: inch * 1.5 });
  const columns = findLines(pixels, upright, { ...limits, length: inch / 2 });
  if (rows.length < 2 || columns.length < 2) return false;

  const edge = Math.ceil(inch / 100);
  for (const [lines, { breadth, along, across }] of [
    [rows, level],
    [columns, upright],
  ] as const) {
    for (const { runs } of lines) {
      for (const run of runs) {
        const first = Math.max(0, run.across - edge);
        const last = Math.min(breadth - 1, run.across + edge);
        for (let row = first; row <= last; row++) {
          for (let at = run.from; at <= run.to; at++) pixels[row * across + at * along] = 255;
        }
      }
    }
  }
  return true;
}
