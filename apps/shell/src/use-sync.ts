import type { AppKey, Core, SyncStatus } from '@sandook/core';
import { useEffect, useState } from 'react';
import { errorMessage } from './format';

export function useSyncStatus(core: Core) {
  const [status, setStatus] = useState<SyncStatus | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const next = await core.sync.status();
        if (stopped) return;
        setStatus(next);
        setError(undefined);
      } catch (err) {
        if (!stopped) setError(errorMessage(err, 'Could not load the sync status.'));
      }
    };
    void load();
    const stop = core.watch((topic) => {
      if (topic === 'sync') void load();
    });
    return () => {
      stopped = true;
      stop();
    };
  }, [core]);

  return { status, error };
}

/** Whether another device may hold this app's data, so clearing it has two meanings. */
export function useSyncs(core: Core, app: AppKey | undefined): boolean {
  const { status } = useSyncStatus(core);
  return Boolean(app && status && status.links.length > 0 && !status.paused.includes(app));
}
