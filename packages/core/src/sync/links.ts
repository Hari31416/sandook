// What a device remembers about its links, in the `local` table: no backup or sync file holds it.
import type { AppChanges, Link } from '@sandook/sync';
import type { CoreDb } from '../records/db.js';

const LINK = 'link:';
const NAME = 'app-name:';
const ENABLED = 'sync';

export interface StoredLink extends Link {
  lastSynced?: number;
  received?: { at: number; apps: AppChanges[] };
}

/** Adds up the counts of each app. */
function addChanges(before: AppChanges[], changes: AppChanges[]): AppChanges[] {
  const apps = new Map(before.map((each) => [each.app, each]));
  for (const { app, added, changed, removed } of changes) {
    const old = apps.get(app);
    apps.set(app, {
      app,
      added: (old?.added ?? 0) + added,
      changed: (old?.changed ?? 0) + changed,
      removed: (old?.removed ?? 0) + removed,
    });
  }
  return [...apps.values()];
}

export function createLinks(db: CoreDb) {
  const { local } = db;
  const read = async () =>
    (await local.where('key').startsWith(LINK).toArray()).map(
      ({ value }) => JSON.parse(value) as StoredLink,
    );
  const put = (link: StoredLink) => local.put({ key: LINK + link.id, value: JSON.stringify(link) });

  return {
    list: read,
    /** Turns sync on. Returns the links this replaces, which were to the same device. */
    add: (link: Link): Promise<StoredLink[]> =>
      db.transaction('rw', local, async () => {
        const old = (await read()).filter(({ device }) => device === link.device);
        await local.bulkDelete(old.map(({ id }) => LINK + id));
        await put(link);
        await local.put({ key: ENABLED, value: 'on' });
        return old;
      }),
    /** Nothing if the link was removed meanwhile. */
    update: (id: string, changes: Partial<StoredLink>): Promise<void> =>
      db.transaction('rw', local, async () => {
        const row = await local.get(LINK + id);
        if (row) await put({ ...(JSON.parse(row.value) as StoredLink), ...changes });
      }),
    /** `first` starts the counts again. */
    receive: (id: string, changes: AppChanges[], at: number, first: boolean): Promise<void> =>
      db.transaction('rw', local, async () => {
        const row = await local.get(LINK + id);
        if (!row) return;
        const link = JSON.parse(row.value) as StoredLink;
        const before = first ? [] : (link.received?.apps ?? []);
        await put({ ...link, received: { at, apps: addChanges(before, changes) } });
      }),
    remove: (id: string) => local.delete(LINK + id),

    enabled: async () => (await local.get(ENABLED))?.value === 'on',
    setEnabled: async (enabled: boolean) =>
      void (await local.put({ key: ENABLED, value: enabled ? 'on' : 'off' })),

    /** What other devices call apps that may not be installed here. */
    saveNames: async (names: Record<string, string>) =>
      void (await local.bulkPut(
        Object.entries(names).map(([app, name]) => ({ key: NAME + app, value: name })),
      )),
    names: async () => {
      const rows = await local.where('key').startsWith(NAME).toArray();
      return new Map(rows.map(({ key, value }) => [key.slice(NAME.length), value]));
    },
  };
}

export type Links = ReturnType<typeof createLinks>;
