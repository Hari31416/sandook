// Carries a plugin's data to its new URL. The plugins module saves the new plugin, calls `move`,
// then deletes the old one. A note, written with the new plugin and before any data is touched,
// lets the next start finish an interrupted move.
import type { FilesModule } from '../files/files.js';
import type { DurablePluginStore } from '../plugin-store.js';
import type { RecordStore } from '../store.js';

export interface MoveOptions {
  plugins: DurablePluginStore;
  store: Pick<RecordStore, 'moveApp'>;
  files: Pick<FilesModule, 'moveApp'>;
  locks: LockManager;
  name: string;
}

export function createMoves({ plugins, store, files, locks, name }: MoveOptions) {
  const exclusive = (run: () => Promise<void>) =>
    locks.request(`${name}:move`, run) as Promise<void>;
  const carry = async (from: string, to: string) => {
    await store.moveApp(from, to);
    await files.moveApp(from, to);
  };

  return {
    move: (from: string, to: string) =>
      exclusive(async () => {
        await plugins.beginMove({ from, to });
        try {
          await carry(from, to);
          await plugins.rememberMove({ from, to });
        } catch (error) {
          // The plugins module now removes the new plugin, so the data goes back. If this fails too,
          // the note stays and the next start moves it back.
          await carry(to, from);
          await plugins.endMove(from);
          throw error;
        }
      }),

    /** At start. Forward if the new plugin was saved, otherwise back. */
    recover: () =>
      exclusive(async () => {
        for (const { from, to } of await plugins.moves()) {
          if (await plugins.get(to)) {
            await carry(from, to);
            await plugins.rememberMove({ from, to });
            await plugins.delete(from);
          } else if (await plugins.get(from)) {
            await carry(to, from);
          }
          await plugins.endMove(from);
        }
      }),
  };
}
