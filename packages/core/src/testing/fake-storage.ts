import type { Core } from '../core.js';
import type { FakeContext } from './fake-context.js';

const size = (records: unknown[]) => new TextEncoder().encode(JSON.stringify(records)).length;

export function fakeStorage({ apps, store, state, gate, changed }: FakeContext): Core['storage'] {
  return {
    usage: async () => {
      await gate();
      const usage = apps.map((a) => {
        const records = store.records.filter((r) => r.app === a.key);
        return {
          app: a.key,
          name: a.manifest.name,
          installed: true,
          records: records.length,
          recordBytes: size(records),
          fileBytes: store.files
            .filter((f) => f.apps.includes(a.key))
            .reduce((sum, f) => sum + f.size, 0),
        };
      });
      const unusedFileBytes = store.files
        .filter((f) => f.apps.length === 0)
        .reduce((sum, f) => sum + f.size, 0);
      return {
        usedBytes: size(store.records) + store.files.reduce((sum, f) => sum + f.size, 0),
        quotaBytes: 2 * 1024 ** 3,
        apps: usage,
        unusedFileBytes,
      };
    },
    persistence: async () => {
      await gate();
      return state.persistence;
    },
    requestPersistence: async () => {
      await gate();
      if (state.persistence === 'not-persisted') {
        state.persistence = 'persisted';
        changed('storage');
      }
      return state.persistence;
    },
  };
}
