import type { Jpeg, ShrinkJpeg, Source } from './pdf';

/** Enough to print an A4 page at about 210 dots per inch. */
const LONGEST = 2480;
const LEVELS = {
  light: { quality: 0.8, scale: 1 },
  medium: { quality: 0.6, scale: 0.7 },
  strong: { quality: 0.4, scale: 0.5 },
};

async function jpeg(bitmap: ImageBitmap, scale: number, quality: number): Promise<Jpeg> {
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not draw the picture.');
  // JPEG has no transparency, and would show it as black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** Drawing it also turns a phone photo the right way up, which a PDF would not. */
export async function pictureToJpeg({ name, data }: Source): Promise<Jpeg> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(data);
  } catch (error) {
    throw new Error(`${name} could not be read as a picture.`, { cause: error });
  }
  try {
    return await jpeg(bitmap, Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height)), 0.9);
  } finally {
    bitmap.close();
  }
}

export const shrinkJpeg: ShrinkJpeg = async (data, level) => {
  let bitmap: ImageBitmap;
  try {
    // A PDF ignores the direction stored in a photo, so it must not be applied here.
    bitmap = await createImageBitmap(data, { imageOrientation: 'none' });
  } catch {
    return undefined;
  }
  try {
    return await jpeg(bitmap, LEVELS[level].scale, LEVELS[level].quality);
  } finally {
    bitmap.close();
  }
};
