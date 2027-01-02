import { describe, expect, it } from 'vitest';
import { readWords } from '../src/worker/tesseract-words.js';

const line = (y: number, height: number) => `4\t1\t1\t1\t1\t0\t0\t${y}\t500\t${height}\t-1\t`;
const word = (text: string, [x, y, w, h]: number[], confidence = 95) =>
  ['5', 1, 1, 1, 1, 1, x, y, w, h, confidence, text].join('\t');

describe('words from Tesseract', () => {
  it('gives the words of a line the same height', () => {
    const { words } = readWords(
      [line(100, 30), word('one', [0, 110, 50, 20]), word('Big', [60, 100, 50, 30])].join('\n'),
    );
    expect(words.map(({ bbox }) => bbox)).toEqual([
      [0, 100, 50, 130],
      [60, 100, 110, 130],
    ]);
  });

  it('drops the borders of a table and what it is not sure of', () => {
    const { words } = readWords(
      [
        line(0, 20),
        word('|', [0, 0, 5, 20]),
        word('Price|', [10, 0, 50, 20]),
        word('tem', [70, 0, 50, 20], 2),
        word('~', [70, 0, 50, 20], 25),
        word(' ', [130, 0, 50, 20]),
      ].join('\n'),
    );
    expect(words.map(({ text }) => text)).toEqual(['Price']);
  });

  it('keeps the surer of two words in one place', () => {
    const { words } = readWords(
      [
        line(0, 80),
        word('lantem', [0, 0, 110, 86], 40),
        line(30, 23),
        word('lantern', [5, 31, 94, 23], 97),
      ].join('\n'),
    );
    expect(words.map(({ text }) => text)).toEqual(['lantern']);
  });

  it('keeps words that the box of another one covers', () => {
    const { words } = readWords(
      [
        line(0, 80),
        word('बच्चों', [0, 0, 300, 80], 97),
        word('की', [120, 0, 40, 80], 60),
        word('फीस', [180, 0, 80, 80], 60),
      ].join('\n'),
    );
    expect(words.map(({ text, bbox }) => [text, bbox[2]])).toEqual([
      ['बच्चों', 104],
      ['की', 160],
      ['फीस', 260],
    ]);
  });

  it('scores a page lower when its words run up the page', () => {
    const upright = readWords([line(0, 20), word('warranty', [0, 0, 90, 20])].join('\n'));
    const turned = readWords([line(0, 90), word('warranty', [0, 0, 20, 90])].join('\n'));
    expect(upright.sureness).toBeCloseTo(0.95);
    expect(turned.sureness).toBe(0);
  });

  it('finds nothing on a blank page', () => {
    expect(readWords('')).toEqual({ words: [], score: 0, sureness: 0 });
  });
});
