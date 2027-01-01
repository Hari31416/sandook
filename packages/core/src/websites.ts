// Addresses the user keeps beside the apps. Core stores them and never contacts them.
import { isCategory, SdkError, type Records } from '@sandook/sdk';
import { WEBSITES } from './core-data.js';
import type { Core, Website, WebsiteInput } from './core.js';

const MAX_NAME = 60;
const MAX_URL = 2000;
const MAX_ICON = 64 * 1024;
const ICON = /^data:image\/(svg\+xml|png)(;base64)?,/;

type Stored = Omit<Website, 'id'>;

const invalid = (message: string) => new SdkError('invalid', message);

/** The fields to store. Throws for the first one that is wrong. */
export function checkWebsite({ name: text, url: address, category, icon }: WebsiteInput): Stored {
  const name = text.trim();
  if (!name || name.length > MAX_NAME) throw invalid(`A name has 1 to ${MAX_NAME} characters.`);
  const url = URL.canParse(address.trim()) ? new URL(address.trim()) : undefined;
  if (!url || !/^https?:$/.test(url.protocol)) {
    throw invalid('The address must start with https:// or http://.');
  }
  if (url.href.length > MAX_URL) throw invalid('This address is too long.');
  if (icon && !ICON.test(icon)) throw invalid('The icon must be a PNG or SVG picture.');
  if (icon && icon.length > MAX_ICON) throw invalid('This icon is too large.');
  return {
    name,
    url: url.href,
    ...(isCategory(category) && { category }),
    ...(icon && { icon }),
  };
}

export const byName = (a: Website, b: Website) => a.name.localeCompare(b.name);

export function createWebsites(records: Records, newId: () => string): Core['websites'] {
  return {
    async list() {
      const found: Website[] = [];
      let cursor: string | undefined;
      do {
        const page = await records.list<Stored>(WEBSITES, cursor === undefined ? {} : { cursor });
        for (const { id, data } of page.items) {
          try {
            found.push({ id, ...checkWebsite(data) });
          } catch {
            // Another device may send anything that fits the schema.
          }
        }
        cursor = page.next;
      } while (cursor !== undefined);
      return found.sort(byName);
    },
    async save(site) {
      const id = site.id ?? newId();
      await records.put(WEBSITES, id, checkWebsite(site));
      return id;
    },
    remove: (id) => records.delete(WEBSITES, id),
  };
}
