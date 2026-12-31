import { SdkError } from '@sandook/sdk';
import type { Core } from '../core.js';
import type { FakeContext } from './fake-context.js';
import { fileInfo } from './fake-sdk.js';

export function fakeFiles({ store, gate, nextId }: FakeContext): Core['files'] {
  return {
    list: async () => {
      await gate();
      return structuredClone(store.files);
    },
    unused: async () => {
      await gate();
      return structuredClone(store.files.filter((f) => f.apps.length === 0));
    },
    add: async (file) => {
      await gate();
      const stored = {
        id: nextId('file'),
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        createdAt: Date.now(),
        here: true,
        apps: [],
      };
      store.files.push(stored);
      store.content.set(stored.id, file);
      store.changed('files');
      return fileInfo(stored);
    },
    read: async (id) => {
      await gate();
      const found = store.files.find((f) => f.id === id);
      if (!found) throw new SdkError('not-found');
      if (!found.here) throw new SdkError('not-here');
      return store.content.get(id) ?? new Blob(['sample'], { type: found.mime });
    },
    deleteUnused: async (ids) => {
      await gate();
      if (ids.some((id) => !store.files.some((f) => f.id === id))) throw new SdkError('not-found');
      if (store.files.some((f) => ids.includes(f.id) && f.apps.length > 0)) {
        throw new SdkError('denied', 'A file is still in use.');
      }
      store.files.splice(0, Infinity, ...store.files.filter((f) => !ids.includes(f.id)));
      store.changed('files');
    },
  };
}
