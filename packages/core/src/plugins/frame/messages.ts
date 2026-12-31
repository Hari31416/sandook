// Between the host, the frame and the worker.
import type { Item, Json, WireError } from '@sandook/sdk';

export type FrameInit =
  | { type: 'sandook:init'; mode: 'ui'; code: string }
  | { type: 'sandook:init'; mode: 'logic'; code: string };

/** Host to worker, on the control port. One worker does one job. */
export type Job =
  | { type: 'run'; action: string; items: Item[] }
  | { type: 'migrate'; collection: string; version: number; data: Json[] }
  | { type: 'abort' };

/** Worker to host. The host treats every one of these as untrusted. */
export type JobReply =
  | { type: 'progress'; done: number; total?: number }
  | { type: 'done'; value: unknown }
  | { type: 'failed'; error: WireError };
