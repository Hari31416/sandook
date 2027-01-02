// Loaded with import() for the first job, so the shell does not download model code before that.
import type { ModelWorker } from '../runtime.js';

export const spawn = async (): Promise<ModelWorker> =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'sandook-ocr' });
