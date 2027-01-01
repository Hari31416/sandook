export interface Size {
  width: number;
  height: number;
}

/** As large as Chrome draws on one side. */
export const MAX_SIDE = 16_384;
const LOW = 0.3;
const HIGH = 0.95;

/** A missing side follows from the other, so the proportions stay. */
export function targetSize(original: Size, wanted: Partial<Size>): Size {
  const ratio = original.width / original.height;
  const width = wanted.width ?? (wanted.height ?? original.height) * ratio;
  const height = wanted.height ?? width / ratio;
  const size = {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
  if (Math.max(size.width, size.height) > MAX_SIDE) {
    throw new Error(`A picture can be at most ${MAX_SIDE} pixels on a side.`);
  }
  return size;
}

/**
 * The best quality that fits in `bytes`. If the lowest quality is still too large, the picture gets
 * smaller too. `encode` takes a quality and a scale.
 */
export async function fitBytes(
  bytes: number,
  encode: (quality: number, scale: number) => Promise<Blob>,
): Promise<Blob> {
  for (let scale = 1; scale > 0.02; scale *= 0.8) {
    let best = await encode(LOW, scale);
    if (best.size > bytes) continue;
    let [low, high] = [LOW, HIGH];
    for (let i = 0; i < 6; i += 1) {
      const quality = (low + high) / 2;
      const tried = await encode(quality, scale);
      if (tried.size <= bytes) [best, low] = [tried, quality];
      else high = quality;
    }
    return best;
  }
  throw new Error('That size is too small for this picture.');
}
