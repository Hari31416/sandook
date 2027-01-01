import type { Core, Website } from '../core.js';
import { byName, checkWebsite } from '../websites.js';
import type { FakeContext } from './fake-context.js';

export function fakeWebsites({ gate, nextId, changed }: FakeContext): Core['websites'] {
  const sites = new Map<string, Website>();
  return {
    list: async () => {
      await gate();
      return structuredClone([...sites.values()].sort(byName));
    },
    save: async (site) => {
      await gate();
      const id = site.id ?? nextId('website');
      sites.set(id, { id, ...checkWebsite(site) });
      changed('websites');
      return id;
    },
    remove: async (id) => {
      await gate();
      sites.delete(id);
      changed('websites');
    },
  };
}
