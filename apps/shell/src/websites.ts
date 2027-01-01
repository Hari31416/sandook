import type { AppInfo, Website } from '@sandook/core';
import { isCategory, type Manifest } from '@sandook/sdk';

/** What the home screen, the sidebar and the palette show: an app, or a website beside them. */
export type Tile = Pick<AppInfo, 'key' | 'iconUrl' | 'state'> & {
  manifest: Pick<Manifest, 'id' | 'name' | 'description' | 'category'>;
  /** A website's address. Apps have none. */
  url?: string;
};

export function websiteTile({ id, name, url, category, icon }: Website): Tile {
  return {
    key: `website:${id}`,
    state: { status: 'ready' },
    url,
    ...(icon && { iconUrl: icon }),
    manifest: { id, name, description: new URL(url).host, ...(category && { category }) },
  };
}

/** For every link to a website, so it cannot tell who opened it or reach back. */
export const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;

export function openWebsite(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** The form's values from an address such as `/settings/websites#name=...&url=...`. */
export function readWebsiteHash(hash: string): Omit<Website, 'id'> | undefined {
  const values = new URLSearchParams(hash.replace(/^#/, ''));
  const url = values.get('url');
  if (!url) return undefined;
  const category = values.get('category');
  const icon = values.get('icon');
  return {
    name: values.get('name') ?? '',
    url,
    ...(isCategory(category) && { category }),
    ...(icon && { icon }),
  };
}

const ICON_SIZE = 128;

/** Any picture the browser can show, as a small square PNG. */
export async function shrinkPicture(file: File): Promise<string> {
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no canvas');
    // An SVG may state no size of its own.
    const width = image.naturalWidth || ICON_SIZE;
    const height = image.naturalHeight || ICON_SIZE;
    const scale = ICON_SIZE / Math.max(width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(
      image,
      (ICON_SIZE - width * scale) / 2,
      (ICON_SIZE - height * scale) / 2,
      width * scale,
      height * scale,
    );
    return canvas.toDataURL('image/png');
  } catch (error) {
    throw new Error(`${file.name} could not be read as a picture.`, { cause: error });
  } finally {
    URL.revokeObjectURL(source);
  }
}
