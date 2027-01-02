import { describe, expect, it } from 'vitest';
import { eraseGrid, type Grey } from '../src/worker/rules.js';

const page = (): Grey => ({
  pixels: new Uint8Array(1170 * 800).fill(240),
  width: 800,
  height: 1170,
});
function draw({ pixels, width }: Grey, x: number, y: number, w: number, h: number, tilt = 0) {
  for (let row = 0; row < h; row++) {
    for (let at = 0; at < w; at++) {
      const shift = w > h ? [0, Math.round(at * tilt)] : [Math.round(row * tilt), 0];
      pixels[(y + row + (shift[1] as number)) * width + x + at + (shift[0] as number)] = 10;
    }
  }
}
const dark = ({ pixels }: Grey) =>
  pixels.reduce((count, value) => count + (value < 150 ? 1 : 0), 0);

function grid(tilt: number) {
  const grey = page();
  for (const y of [100, 160, 220]) draw(grey, 100, y, 400, 3, tilt);
  for (const x of [100, 300, 497]) draw(grey, x, 100, 3, 123, -tilt);
  return grey;
}

describe('table lines', () => {
  it.each([0, 0.01, 0.03])('erases a grid tilted by %s', (tilt) => {
    const grey = grid(tilt);
    expect(eraseGrid(grey)).toBe(true);
    expect(dark(grey)).toBe(0);
  });

  it('keeps the text in the cells', () => {
    const grey = grid(0);
    draw(grey, 150, 120, 12, 20);
    eraseGrid(grey);
    expect(dark(grey)).toBe(240);
  });

  it('leaves a page without a grid alone', () => {
    const grey = page();
    // Two underlines, and a dark photo.
    draw(grey, 100, 100, 400, 3);
    draw(grey, 100, 200, 400, 3);
    draw(grey, 100, 400, 300, 300);
    const before = dark(grey);
    expect(eraseGrid(grey)).toBe(false);
    expect(dark(grey)).toBe(before);
  });
});
