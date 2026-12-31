import { SdkError } from '@sandook/sdk';
import type { Core, RestorePreview } from '../core.js';
import type { FakeContext } from './fake-context.js';

export const FAKE_PASSPHRASE = 'sandook';

export function fakeBackup({ apps, sample, gate, nextId, changed }: FakeContext): Core['backup'] {
  const previews = new Set<string>();
  return {
    export: async (passphrase) => {
      await gate();
      if (!passphrase) throw new SdkError('invalid', 'Choose a passphrase.');
      return new Blob(['fake backup'], { type: 'application/octet-stream' });
    },
    preview: async (_file, passphrase, mode) => {
      await gate();
      if (passphrase !== FAKE_PASSPHRASE) throw new SdkError('denied', 'Wrong passphrase.');
      const preview: RestorePreview = {
        id: nextId('preview'),
        mode,
        createdAt: sample.now,
        apps: apps.map((a) => ({
          app: a.key,
          name: a.manifest.name,
          installed: true,
          added: 2,
          changed: 1,
          removed: mode === 'replace' ? 1 : 0,
          conflicts: 0,
          held: 0,
        })),
        files: { added: 1, bytes: 482_113 },
      };
      previews.add(preview.id);
      return preview;
    },
    restore: async (previewId) => {
      await gate();
      if (!previews.delete(previewId)) throw new SdkError('not-found');
      changed('apps', 'files', 'storage', 'records');
    },
    discard: async (previewId) => {
      await gate();
      previews.delete(previewId);
    },
  };
}
