// `Core['storage']`.
import type { Core, Persistence } from './core.js';
import { guard } from './errors.js';
import type { FilesModule } from './files/files.js';
import type { RecordStore } from './store.js';

export type Manager = Partial<Pick<StorageManager, 'estimate' | 'persisted' | 'persist'>>;

export function createStorage(
  store: RecordStore,
  files: Pick<FilesModule, 'usage'>,
  manager: Manager | undefined = globalThis.navigator?.storage,
  /** Of apps that other devices have. */
  otherNames: () => Promise<Map<string, string>> = async () => new Map(),
  modelBytes: () => Promise<number> = async () => 0,
): Core['storage'] {
  const persistence = async (
    ask: ((this: StorageManager) => Promise<boolean>) | undefined,
  ): Promise<Persistence> => {
    if (!ask) return 'unsupported';
    return (await ask.call(manager as StorageManager)) ? 'persisted' : 'not-persisted';
  };

  return {
    usage: () =>
      guard(async () => {
        const [records, stored, others, models, estimate] = await Promise.all([
          store.usage(),
          files.usage(),
          otherNames(),
          modelBytes(),
          manager?.estimate?.(),
        ]);
        const installed = new Map(store.installed().map(({ app, name }) => [app, name]));
        const byApp = new Map(records.map((each) => [each.app, each]));
        const keys = new Set([...installed.keys(), ...byApp.keys(), ...stored.apps.keys()]);
        const apps = [...keys].map((app) => ({
          app,
          name: installed.get(app) ?? others.get(app) ?? app,
          installed: installed.has(app),
          records: byApp.get(app)?.records ?? 0,
          recordBytes: byApp.get(app)?.bytes ?? 0,
          fileBytes: stored.apps.get(app) ?? 0,
        }));
        const counted =
          stored.content + models + records.reduce((sum, each) => sum + each.bytes, 0);
        return {
          usedBytes: estimate?.usage ?? counted,
          quotaBytes: estimate?.quota ?? 0,
          apps,
          unusedFileBytes: stored.unused,
          modelBytes: models,
        };
      }),
    persistence: () => guard(() => persistence(manager?.persisted)),
    requestPersistence: () => guard(() => persistence(manager?.persist)),
  };
}
