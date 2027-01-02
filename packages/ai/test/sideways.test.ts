import { describe, expect, it } from 'vitest';
import { sidewaysBy } from '../src/worker/sideways.js';

const line = (x: number, text = 'some words') => ({ text, x, width: 10, height: 80 });

describe('a page on its side', () => {
  it('leaves an upright page alone', () => {
    const upright = { text: 'some words', x: 5, width: 80, height: 10 };
    expect(sidewaysBy([upright, upright, line(5, 'I')])).toBe(0);
    expect(sidewaysBy([line(5, '1'), line(20, '2')])).toBe(0);
    expect(sidewaysBy([])).toBe(0);
    expect(sidewaysBy(undefined)).toBe(0);
  });

  it('knows from the order of the lines which side is up', () => {
    expect(sidewaysBy([line(90), line(70), line(50)])).toBe(90);
    expect(sidewaysBy([line(50), line(70), line(90)])).toBe(270);
  });

  it('is not misled by cells of one line, or by a second column', () => {
    expect(sidewaysBy([line(90), line(92), line(70), line(73), line(50)])).toBe(90);
    expect(sidewaysBy([line(90), line(70), line(50), line(90), line(70), line(50)])).toBe(90);
  });
});
