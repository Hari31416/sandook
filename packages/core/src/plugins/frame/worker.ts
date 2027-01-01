// Runs a plugin's logic entry in a blob worker inside the sandboxed frame.
import type { ActionContext, LogicEntry, WireError } from '@sandook/sdk';
import { connect } from '@sandook/sdk/client';
import type { Job, JobReply } from './messages.js';

declare function importScripts(url: string): void;

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<string>) => void) | null;
  sandookPlugin?: LogicEntry | { default: LogicEntry };
};

/**
 * Chrome does not count a blob worker of an opaque origin as a secure context, so it has no
 * `randomUUID`. Plugins need it for the IDs of new records.
 */
function randomUUID(): ReturnType<Crypto['randomUUID']> {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Version 4 and the standard variant.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-') as ReturnType<
    Crypto['randomUUID']
  >;
}
if (!('randomUUID' in crypto)) Object.assign(crypto, { randomUUID });

/** The plugin bundles its own copy of `SdkError`, so this goes by name, not `instanceof`. */
function wire(error: unknown): WireError {
  const { name, code, message } = (error ?? {}) as Record<string, unknown>;
  return name === 'SdkError' && typeof code === 'string' && typeof message === 'string'
    ? { code: code as WireError['code'], message }
    : { code: 'internal', message: '' };
}

function load(code: string): LogicEntry {
  importScripts(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  const loaded = scope.sandookPlugin;
  const entry = loaded && 'default' in loaded ? loaded.default : loaded;
  if (!entry) throw new Error('no entry');
  return entry;
}

scope.onmessage = (event) => {
  scope.onmessage = null;
  const [control, sdkPort] = event.ports;
  if (!control) return;
  const reply = (message: JobReply) => control.postMessage(message);
  // Migrations get no port, because they may not call the SDK.
  const sdk = sdkPort && connect(sdkPort);
  const abort = new AbortController();
  let entry: LogicEntry | undefined;
  try {
    entry = load(event.data);
  } catch {
    entry = undefined;
  }

  async function run(job: Exclude<Job, { type: 'abort' }>): Promise<unknown> {
    if (job.type === 'migrate') {
      const migrate = entry?.migrations?.[job.collection]?.[job.version];
      if (!migrate) throw new Error('no migration');
      return job.data.map((item) => migrate(item));
    }
    const action = entry?.actions?.[job.action];
    if (!action || !sdk) throw new Error('no action');
    const context: ActionContext = {
      sdk,
      signal: abort.signal,
      progress: (done, total) =>
        reply({ type: 'progress', done, ...(total !== undefined && { total }) }),
    };
    return action(job.items, context);
  }

  control.onmessage = ({ data }: MessageEvent<Job>) => {
    if (data.type === 'abort') return abort.abort();
    run(data).then(
      (value) => {
        try {
          reply({ type: 'done', value });
        } catch (error) {
          reply({ type: 'failed', error: wire(error) });
        }
      },
      (error: unknown) => reply({ type: 'failed', error: wire(error) }),
    );
  };
};
