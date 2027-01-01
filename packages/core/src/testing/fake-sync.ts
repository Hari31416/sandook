import { SdkError } from '@sandook/sdk';
import type { Core, LinkInfo, SyncStatus } from '../core.js';
import type { FakeContext } from './fake-context.js';

/** The code the fake core shows, and the one it accepts. */
export const FAKE_CODE = 'ABCD-EFGH-JKMN-PQRS';

const IDLE = { waiting: 0, skipped: 0 };

/** The other device enters the code at once. */
export function fakeSync({
  state,
  gate,
  nextId,
  changed,
}: FakeContext): Omit<Core['sync'], 'exportFile'> {
  const add = (name: string): LinkInfo => {
    const link = { id: nextId('link'), name, lastSynced: Date.now() };
    state.sync.links.push({ ...link, state: 'up-to-date', ...IDLE });
    state.sync.enabled = true;
    changed('sync');
    return link;
  };
  const change = (edit: (sync: SyncStatus) => void) => async () => {
    await gate();
    edit(state.sync);
    changed('sync');
  };
  return {
    status: async () => {
      await gate();
      return structuredClone(state.sync);
    },
    setEnabled: (enabled) => change((sync) => void (sync.enabled = enabled))(),
    setDeviceName: async (text) => {
      const name = text.trim();
      if (!name) throw new SdkError('invalid', 'A name has 1 to 100 characters.');
      await change((sync) => void (sync.device.name = name))();
    },
    setPaused: (app, paused) =>
      change((sync) => {
        sync.paused = [...sync.paused.filter((key) => key !== app), ...(paused ? [app] : [])];
      })(),
    offerLink: async ({ signal, confirm }) => {
      await gate();
      const aborted = new Promise<never>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new SdkError('cancelled'))),
      );
      const linked = Promise.resolve().then(async () => {
        if (!(await confirm({ name: 'Safari on iPhone' }))) {
          throw new SdkError('denied', 'The other device refused the link.');
        }
        signal.throwIfAborted();
        return add('Safari on iPhone');
      });
      const done = Promise.race([linked, aborted]);
      aborted.catch(() => undefined);
      done.catch(() => undefined);
      return { code: FAKE_CODE, expiresAt: Date.now() + 10 * 60_000, done };
    },
    acceptLink: async (code, { signal }) => {
      await gate();
      if (signal.aborted) throw new SdkError('cancelled');
      if (code.trim().toUpperCase() !== FAKE_CODE) {
        throw new SdkError('denied', 'Could not find a device with this code.');
      }
      return add('Chrome on macOS');
    },
    unlink: (id) =>
      change((sync) => void (sync.links = sync.links.filter((link) => link.id !== id)))(),
  };
}
