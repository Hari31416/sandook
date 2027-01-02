// What crosses the message channel between plugin code and the host that serves its `Sdk`.
import type { WireError } from '../errors.js';

/** Calls in flight per app. The client holds back the rest, and the host enforces it. */
export const MAX_IN_FLIGHT = 64;

export type ClientMessage =
  | { type: 'call'; id: number; method: string; args: unknown[] }
  | { type: 'watch'; id: number; method: string; args: unknown[] }
  | { type: 'unwatch'; id: number }
  /** Aborts a call, which then fails with `cancelled`. */
  | { type: 'cancel'; id: number };

export type HostMessage =
  | { type: 'result'; id: number; value: unknown }
  | { type: 'error'; id: number; error: WireError }
  | { type: 'event'; id: number; value: unknown }
  | { type: 'progress'; id: number; done: number; total: number };
