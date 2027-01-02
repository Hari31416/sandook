import { MODELS } from '@sandook/ai/models';
import { SdkError } from '@sandook/sdk';
import type { Core, ModelState } from '../core.js';
import type { FakeContext } from './fake-context.js';

const STEPS = 20;

/** The real list of models, and downloads that fetch nothing. */
export function fakeModels({ state, gate, changed }: FakeContext): Core['models'] {
  const running = new Map<string, AbortController>();

  function find(id: string) {
    const found = MODELS.find((spec) => spec.id === id);
    if (!found) throw new SdkError('not-found');
    return found;
  }

  function list(): ModelState[] {
    const { downloaded, chosen } = state.models;
    const ready = MODELS.filter(({ id }) => downloaded[id]?.length).map(({ id }) => id);
    const used = ready.find((id) => id === chosen) ?? ready[0];
    return MODELS.map((spec): ModelState => {
      const parts = spec.parts.map(({ files, ...part }) => ({
        ...part,
        bytes: files.reduce((sum, file) => sum + file.bytes, 0),
      }));
      const here = downloaded[spec.id] ?? [];
      return {
        ...spec,
        parts,
        status: running.has(spec.id) ? 'downloading' : here.length ? 'ready' : 'none',
        downloaded: [...here],
        bytes: parts
          .filter(({ id }) => here.includes(id))
          .reduce((sum, { bytes }) => sum + bytes, 0),
        chosen: spec.id === used,
        loaded: false,
      };
    });
  }

  return {
    list: async () => {
      await gate();
      return list();
    },
    download: async (id, { parts, acceptLicence, signal, onProgress }) => {
      await gate();
      const spec = find(id);
      if (parts.some((part) => !spec.parts.some((known) => known.id === part))) {
        throw new SdkError('invalid');
      }
      const before = state.models.downloaded[id] ?? [];
      if (spec.licence.accept && !acceptLicence && before.length === 0) {
        throw new SdkError('denied');
      }
      const wanted = spec.parts.filter(
        (part) => part.required || parts.includes(part.id) || before.includes(part.id),
      );
      const total = wanted.flatMap(({ files }) => files).reduce((sum, { bytes }) => sum + bytes, 0);
      const stop = new AbortController();
      running.set(id, stop);
      changed('models');
      try {
        for (let step = 0; step <= STEPS; step++) {
          if (signal?.aborted || stop.signal.aborted) throw new SdkError('cancelled');
          onProgress?.(Math.round((total * step) / STEPS), total);
          if (state.downloadMs) {
            await new Promise((resolve) => setTimeout(resolve, state.downloadMs / STEPS));
          }
        }
        state.models.downloaded[id] = wanted.map((part) => part.id);
        state.models.chosen ??= id;
      } finally {
        running.delete(id);
        changed('models', 'storage');
      }
    },
    remove: async (id, parts) => {
      await gate();
      const spec = find(id);
      running.get(id)?.abort();
      const all = !parts || spec.parts.some((part) => part.required && parts.includes(part.id));
      state.models.downloaded[id] = all
        ? []
        : (state.models.downloaded[id] ?? []).filter((part) => !parts.includes(part));
      changed('models', 'storage');
    },
    choose: async (task, id) => {
      await gate();
      if (find(id).task !== task || !state.models.downloaded[id]?.length) {
        throw new SdkError('invalid');
      }
      state.models.chosen = id;
      changed('models');
    },
  };
}
