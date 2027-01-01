import type { AppKey } from '@sandook/core';
import type { Category } from '@sandook/sdk';
import type { Tile } from './websites';

/** On the home screen. Below this many apps, shelves would mostly hold one app each. */
const SHELVES_FROM = 8;

export const CATEGORY_LABELS: Record<Category, string> = {
  writing: 'Writing',
  tracking: 'Tracking',
  documents: 'Documents',
  media: 'Pictures and sound',
  converters: 'Converters',
  developer: 'Developer',
  games: 'Games',
  learning: 'Learning',
};

export interface Shelf {
  id: string;
  /** Missing when there is only one shelf, which needs no name. */
  label: string | undefined;
  /** One of many shelves, so its apps are shown small. */
  compact: boolean;
  apps: Tile[];
}

/** Pinned apps first, then the rest: together below `from` apps, otherwise by category. */
export function shelve(
  apps: readonly Tile[],
  pinned: readonly AppKey[],
  from = SHELVES_FROM,
): Shelf[] {
  const pinnedApps = pinned.flatMap((key) => apps.find((app) => app.key === key) ?? []);
  const rest = apps.filter((app) => !pinned.includes(app.key));
  const shelves: Shelf[] = [];
  if (pinnedApps.length > 0)
    shelves.push({ id: 'pinned', label: 'Pinned', compact: false, apps: pinnedApps });

  if (apps.length < from) {
    if (rest.length > 0) {
      const label = pinnedApps.length > 0 ? 'Everything else' : undefined;
      shelves.push({ id: 'rest', label, compact: false, apps: rest });
    }
    return shelves;
  }

  for (const [category, label] of Object.entries(CATEGORY_LABELS)) {
    const found = rest.filter((app) => app.manifest.category === category);
    if (found.length > 0) shelves.push({ id: category, label, compact: true, apps: found });
  }
  const other = rest.filter((app) => !app.manifest.category);
  if (other.length > 0) shelves.push({ id: 'other', label: 'Other', compact: true, apps: other });
  return shelves;
}
