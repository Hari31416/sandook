// Runs a plugin's actions and migrations. Every job gets a fresh frame and worker, so killing a job
// cannot disturb another, and nothing a plugin leaves behind survives.
import {
  fromWireError,
  SdkError,
  type ActionResult,
  type Item,
  type Json,
  type Permission,
  type Sdk,
} from '@sandook/sdk';
import type { RunOptions } from '../core.js';
import { createBridge, type Bridge } from './bridge.js';
import { openFrame, type SandboxedFrame } from './frame-host.js';
import type { Job, JobReply } from './frame/messages.js';
import type { Limiter } from './limiter.js';
import { pausableTimer, type Clock } from './pausable-timer.js';
import { actionResult, checkValue } from './validate.js';

const ACTION_TIMEOUT_MS = 5 * 60_000;
const MIGRATION_TIMEOUT_MS = 30_000;
/** How long an aborted action may take to wind down before it is killed. */
const ABORT_GRACE_MS = 1000;

export interface LogicOptions {
  frameUrl: string;
  /** The logic entry. */
  code: string;
  allow?: string;
}

export interface Running<T> {
  result: Promise<T>;
  /** Stops the worker at once and rejects `result`. */
  kill(): void;
}

/** Waiting for a model is not the plugin's time. */
function untimed(sdk: Sdk, clock: Clock): Sdk {
  return {
    ...sdk,
    ai: {
      ocr: async (fileId, options) => {
        clock.pause();
        try {
          return await sdk.ai.ocr(fileId, options);
        } finally {
          clock.resume();
        }
      },
    },
  };
}

function start<T>(
  options: LogicOptions & {
    job: Job;
    bridge?: (port: MessagePort, clock: Clock) => Bridge;
    parse: (value: unknown) => T;
    timeoutMs: number;
  } & RunOptions,
): Running<T> {
  const { signal, onProgress } = options;
  let settle: (outcome: { value: T } | { error: unknown }) => void = () => {};

  const result = new Promise<T>((resolve, reject) => {
    const control = new MessageChannel();
    let frame: SandboxedFrame | undefined;
    let bridge: Bridge | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const clock = pausableTimer(options.timeoutMs, () =>
      settle({ error: new SdkError('cancelled', 'The plugin took too long.') }),
    );
    const cancelled = () => new SdkError('cancelled');
    const onAbort = () => {
      control.port1.postMessage({ type: 'abort' } satisfies Job);
      grace = setTimeout(() => settle({ error: cancelled() }), ABORT_GRACE_MS);
    };

    settle = (outcome) => {
      if (settled) return;
      settled = true;
      clock.stop();
      clearTimeout(grace);
      signal?.removeEventListener('abort', onAbort);
      control.port1.close();
      bridge?.close();
      frame?.remove();
      // An aborted action is cancelled, whatever it managed to return.
      if (signal?.aborted) reject(cancelled());
      else if ('value' in outcome) resolve(outcome.value);
      else reject(outcome.error);
    };

    if (signal?.aborted) return settle({ error: cancelled() });
    signal?.addEventListener('abort', onAbort);

    control.port1.onmessage = ({ data }: MessageEvent<JobReply | null>) => {
      try {
        if (data?.type === 'progress') {
          const { done, total } = data;
          if (typeof done !== 'number') return;
          onProgress?.(done, typeof total === 'number' ? total : undefined);
        } else if (data?.type === 'done') {
          settle({ value: options.parse(data.value) });
        } else if (data?.type === 'failed') {
          // The plugin chose this error, so an "internal" one gets the standard text.
          const error = fromWireError(data.error);
          settle({ error: error.code === 'internal' ? fromWireError(undefined) : error });
        }
      } catch (error) {
        settle({ error });
      }
    };

    openFrame({
      url: options.frameUrl,
      parent: document.body,
      hidden: true,
      verify: true,
      ...(options.allow && { allow: options.allow }),
    }).then(
      (opened) => {
        if (settled) return opened.remove();
        frame = opened;
        const ports = [control.port2];
        if (options.bridge) {
          const channel = new MessageChannel();
          bridge = options.bridge(channel.port1, clock);
          ports.push(channel.port2);
        }
        opened.post({ type: 'sandook:init', mode: 'logic', code: options.code }, ports);
        control.port1.postMessage(options.job);
      },
      (error: unknown) => settle({ error }),
    );
  });

  return { result, kill: () => settle({ error: new SdkError('cancelled') }) };
}

export function runAction(
  options: LogicOptions &
    RunOptions & {
      action: string;
      items: Item[];
      sdk: Sdk;
      permissions: readonly Permission[];
      limiter?: Limiter;
      timeoutMs?: number;
    },
): Running<ActionResult> {
  const { action, items, sdk, permissions, limiter } = options;
  return start({
    ...options,
    job: { type: 'run', action, items },
    bridge: (port, clock) =>
      createBridge({
        sdk: untimed(sdk, clock),
        port,
        permissions,
        ...(limiter && { limiter }),
      }),
    parse: actionResult,
    timeoutMs: options.timeoutMs ?? ACTION_TIMEOUT_MS,
  });
}

/** One step to `version`, for a list of records. Gives back one result per record, in order. */
export function runMigration(
  options: LogicOptions & {
    collection: string;
    version: number;
    data: Json[];
    timeoutMs?: number;
  },
): Running<Json[]> {
  const { collection, version, data } = options;
  return start({
    ...options,
    job: { type: 'migrate', collection, version, data },
    parse: (value) => {
      if (!Array.isArray(value) || value.length !== data.length) {
        throw new SdkError('invalid', 'The migration returned the wrong number of records.');
      }
      value.forEach((item) => checkValue(item));
      return value as Json[];
    },
    timeoutMs: options.timeoutMs ?? MIGRATION_TIMEOUT_MS,
  });
}
