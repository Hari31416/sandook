import { MODELS } from '@sandook/ai/models';
import type { Core } from '../core.js';
import type { FakeContext } from './fake-context.js';

const size = (records: unknown[]) => new TextEncoder().encode(JSON.stringify(records)).length;

export function fakeStorage({ apps, store, state, gate, changed }: FakeContext): Core['storage'] {
  return {
    usage: async () => {
      await gate();
      const installed = new Map(apps.map((a) => [a.key, a.manifest.name]));
      const keys = new Set([...installed.keys(), ...store.records.map((r) => r.app)]);
      const usage = [...keys].map((app) => {
        const records = store.records.filter((r) => r.app === app);
        return {
          app,
          name: installed.get(app) ?? app,
          installed: installed.has(app),
          records: records.length,
          recordBytes: size(records),
          fileBytes: store.files
            .filter((f) => f.apps.includes(app))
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
        modelBytes: MODELS.flatMap(({ id, parts }) =>
          parts.filter((part) => state.models.downloaded[id]?.includes(part.id)),
        )
          .flatMap(({ files }) => files)
          .reduce((sum, { bytes }) => sum + bytes, 0),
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
