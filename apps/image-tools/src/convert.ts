import { fitBytes, targetSize, type Size } from './size';

export type Format = 'image/jpeg' | 'image/png' | 'image/webp';
export interface Source {
  name: string;
  data: Blob;
}
export interface Result {
  name: string;
  data: Blob;
}

const EXTENSION: Record<Format, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const QUALITY = 0.92;

const rename = (name: string, suffix: string, format: Format) =>
  `${name.replace(/\.[^.]+$/, '')}${suffix}.${EXTENSION[format]}`;

/** Decoding turns a phone photo the right way up. */
async function withBitmap<T>({ name, data }: Source, use: (bitmap: ImageBitmap) => Promise<T>) {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(data);
  } catch (error) {
    throw new Error(`${name} could not be read as a picture.`, { cause: error });
  }
  try {
    return await use(bitmap);
  } finally {
    bitmap.close();
  }
}

async function encode(
  bitmap: ImageBitmap,
  { width, height }: Size,
  format: Format,
  quality = QUALITY,
): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not draw the picture.');
  if (format === 'image/jpeg') {
    // JPEG has no transparency, and would show it as black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.convertToBlob({ type: format, quality });
}

export function resize(source: Source, wanted: Partial<Size>): Promise<Result> {
  const kept = source.data.type;
  // A canvas cannot write the other types.
  const format = kept in EXTENSION ? (kept as Format) : 'image/png';
  return withBitmap(source, async (bitmap) => {
    const size = targetSize(bitmap, wanted);
    return {
      data: await encode(bitmap, size, format),
      name: rename(source.name, `-${size.width}x${size.height}`, format),
    };
  });
}

export function shrink(
  source: Source,
  bytes: number,
  format: 'image/jpeg' | 'image/webp',
): Promise<Result> {
  if (source.data.size <= bytes) throw new Error(`${source.name} is already that small.`);
  return withBitmap(source, async (bitmap) => ({
    data: await fitBytes(bytes, (quality, scale) =>
      encode(
        bitmap,
        targetSize(bitmap, { width: Math.max(1, bitmap.width * scale) }),
        format,
        quality,
      ),
    ),
    name: rename(source.name, '-small', format),
  }));
}

export function convert(source: Source, format: Format): Promise<Result> {
  return withBitmap(source, async (bitmap) => ({
    data: await encode(bitmap, bitmap, format),
    name: rename(source.name, '', format),
  }));
}
