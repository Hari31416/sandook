import type { Core, ModelState } from '@sandook/core';
import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from './format';

/** The models the shell offers, kept up to date. */
export function useModels(core: Core) {
  const [models, setModels] = useState<ModelState[] | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      setModels(await core.models.list());
      setError(undefined);
    } catch (err) {
      setError(errorMessage(err, 'Could not load the models.'));
    }
  }, [core]);

  useEffect(() => {
    void load();
    return core.watch((topic) => {
      if (topic === 'models') void load();
    });
  }, [core, load]);

  return { models, error, load };
}
