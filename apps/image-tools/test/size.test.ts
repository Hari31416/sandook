import { describe, expect, it } from 'vitest';
import { fitBytes, targetSize } from '../src/size';

describe('targetSize', () => {
  const original = { width: 400, height: 300 };
  it('keeps the proportions when one side is missing', () => {
    expect(targetSize(original, { width: 200 })).toEqual({ width: 200, height: 150 });
    expect(targetSize(original, { height: 30 })).toEqual({ width: 40, height: 30 });
  });
  it('takes both sides as given', () => {
    expect(targetSize(original, { width: 10, height: 10 })).toEqual({ width: 10, height: 10 });
  });
  it('never returns an empty side', () => {
    expect(targetSize({ width: 4000, height: 1 }, { width: 10 })).toEqual({ width: 10, height: 1 });
  });
  it('refuses a side Chrome cannot draw, also when it follows from the other', () => {
    expect(() => targetSize({ width: 1, height: 100 }, { width: 200 })).toThrow(/16384/);
  });
});

describe('fitBytes', () => {
  const encoder = (full: number) => async (quality: number, scale: number) =>
    new Blob([new Uint8Array(Math.round(full * quality * scale * scale))]);

  it('gets close to the limit without passing it', async () => {
    const { size } = await fitBytes(5000, encoder(10_000));
    expect(size).toBeLessThanOrEqual(5000);
    expect(size).toBeGreaterThan(4800);
  });
  it('makes the picture smaller when quality alone is not enough', async () => {
    const { size } = await fitBytes(1000, encoder(10_000));
    expect(size).toBeLessThanOrEqual(1000);
    expect(size).toBeGreaterThan(600);
  });
  it('gives up on an impossible size', async () => {
    await expect(fitBytes(10, async () => new Blob(['x'.repeat(50)]))).rejects.toThrow(/too small/);
  });
});
