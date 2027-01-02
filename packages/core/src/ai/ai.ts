// The SDK's `Ai`: who may ask, for which file, and with which model. The runtime does the work.
import type { ModelTask, Runtime } from '@sandook/ai';
import { matchesMime, SdkError, type Ai, type Files } from '@sandook/sdk';
import type { AppKey, ShellHooks } from '../core.js';
import { guard } from '../errors.js';
import type { ModelStore } from './model-store.js';

/** Running or waiting. */
const MAX_CALLS = 4;
const READABLE = ['application/pdf', 'image/*'];

export interface AiOptions {
  allowed(app: AppKey): boolean;
  files(app: AppKey): Pick<Files, 'info' | 'read'>;
  models: Pick<ModelStore, 'chosen'>;
  runtime: Pick<Runtime, 'ocr'>;
  shell: Pick<ShellHooks, 'needModel'>;
}

/** Rejects as soon as `signal` aborts, whatever `work` does. */
function until<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new SdkError('cancelled'));
    if (signal?.aborted) onAbort();
    signal?.addEventListener('abort', onAbort);
    work.then(resolve, reject).finally(() => signal?.removeEventListener('abort', onAbort));
  });
}

export function createAi({ allowed, files, models, runtime, shell }: AiOptions) {
  const calls = new Map<AppKey, number>();
  /** One dialog for all calls that wait for the same task. */
  const asking = new Map<
    ModelTask,
    { answer: Promise<boolean>; waiting: number; stop: AbortController }
  >();

  async function ask(app: AppKey, task: ModelTask, signal: AbortSignal | undefined) {
    let open = asking.get(task);
    if (!open) {
      const stop = new AbortController();
      const answer = shell.needModel({ app, task, signal: stop.signal });
      open = { answer, waiting: 0, stop };
      asking.set(task, open);
    }
    open.waiting++;
    try {
      return await until(open.answer, signal);
    } finally {
      // It was answered, or nobody needs it any more.
      if (--open.waiting === 0) {
        asking.delete(task);
        open.stop.abort();
      }
    }
  }

  async function modelFor(app: AppKey, task: ModelTask, signal: AbortSignal | undefined) {
    const ready = await models.chosen(task);
    if (ready) return ready;
    const found = (await ask(app, task, signal)) ? await models.chosen(task) : undefined;
    if (!found) throw new SdkError('cancelled', 'No model was downloaded.');
    return found;
  }

  return (app: AppKey): Ai => ({
    ocr: (fileId, { signal, onProgress } = {}) =>
      guard(async () => {
        if (!allowed(app)) {
          throw new SdkError('denied', 'reading files with AI needs the ai.ocr permission');
        }
        const running = calls.get(app) ?? 0;
        if (running >= MAX_CALLS) {
          throw new SdkError('quota', `An app can read ${MAX_CALLS} files at a time.`);
        }
        calls.set(app, running + 1);
        try {
          const info = await files(app).info(fileId);
          if (!info) throw new SdkError('not-found');
          if (!matchesMime(READABLE, info.mime)) {
            throw new SdkError('invalid', 'Only a PDF or a picture can be read.');
          }
          const file = await files(app).read(fileId);
          const model = await modelFor(app, 'ocr', signal);
          const pages = await runtime.ocr({
            model,
            file,
            ...(signal && { signal }),
            ...(onProgress && {
              onProgress: (done, total) => {
                try {
                  onProgress(done, total);
                } catch (error) {
                  // A mistake in the app must not fail the job.
                  console.error(error);
                }
              },
            }),
          });
          return { pages, model: model.name };
        } finally {
          calls.set(app, (calls.get(app) ?? 1) - 1);
        }
      }),
  });
}
