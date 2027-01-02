// A page with the runtime and the real worker, and no core.
import { createRuntime, MODELS, type OcrPage } from '../../../packages/ai/src/index.js';
import { spawn } from '../../../packages/ai/src/worker/spawn.js';

const runtime = createRuntime({
  spawn,
  turn: { take: async () => () => {}, onWanted: () => {} },
});

export type Result = { pages: OcrPage[]; ms: number } | { code: string; message: string };

async function read(model: string, parts: string[], fixture: string): Promise<Result> {
  const spec = MODELS.find(({ id }) => id === model);
  const files = (spec?.parts ?? [])
    .filter(({ id }) => parts.includes(id))
    .flatMap((part) => part.files);
  const blob = async (path: string) => (await fetch(path)).blob();
  const start = performance.now();
  try {
    const pages = await runtime.ocr({
      model: {
        id: model,
        key: [model, ...parts].join(),
        files: async () =>
          new Map(
            await Promise.all(
              files.map(async (file) => [file.name, await blob(`/models/${file.sha256}`)] as const),
            ),
          ),
      },
      file: await blob(`/fixtures/${fixture}`),
    });
    return { pages, ms: performance.now() - start };
  } catch (error) {
    const { code = 'none', message = '' } = error as { code?: string; message?: string };
    return { code, message };
  }
}

declare global {
  interface Window {
    read: typeof read;
  }
}
window.read = read;
