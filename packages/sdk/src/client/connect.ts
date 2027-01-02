import { fromWireError, SdkError } from '../errors.js';
import type { OcrOptions, Records, Sdk, Stop } from '../types.js';
import { MAX_IN_FLIGHT, type ClientMessage, type HostMessage } from './protocol.js';

interface Pending {
  resolve(value: unknown): void;
  reject(error: SdkError): void;
  onProgress?: OcrOptions['onProgress'];
}

/** An `Sdk` that forwards every call over `port`. Callbacks stay on this side. */
export function connect(port: MessagePort): Sdk {
  const pending = new Map<number, Pending>();
  const watchers = new Map<number, (value: never) => void>();
  const waiting: (() => void)[] = [];
  let inFlight = 0;
  let lastId = 0;

  const send = (message: ClientMessage) => port.postMessage(message);

  /** `signal` and `onProgress` stay here, and messages stand in for them. */
  function long<T>(
    { signal, onProgress }: OcrOptions,
    method: string,
    ...args: unknown[]
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        if (signal?.aborted) return reject(new SdkError('cancelled'));
        const id = ++lastId;
        try {
          send({ type: 'call', id, method, args });
        } catch {
          reject(new SdkError('invalid', 'The value cannot be copied.'));
          return;
        }
        inFlight++;
        const cancel = () => send({ type: 'cancel', id });
        signal?.addEventListener('abort', cancel);
        const settled = () => signal?.removeEventListener('abort', cancel);
        pending.set(id, {
          resolve: (value) => (settled(), resolve(value as T)),
          reject: (error) => (settled(), reject(error)),
          onProgress,
        });
      };
      // Behind earlier waiting calls, so calls start in the order they were made.
      if (inFlight < MAX_IN_FLIGHT && waiting.length === 0) start();
      else waiting.push(start);
    });
  }

  const call = <T>(method: string, ...args: unknown[]) => long<T>({}, method, ...args);

  function watch(method: string, fn: (value: never) => void, ...args: unknown[]): Stop {
    const id = ++lastId;
    watchers.set(id, fn);
    try {
      send({ type: 'watch', id, method, args });
    } catch {
      watchers.delete(id);
      throw new SdkError('invalid', 'The value cannot be copied.');
    }
    return () => {
      if (watchers.delete(id)) send({ type: 'unwatch', id });
    };
  }

  port.onmessage = ({ data }: MessageEvent<HostMessage>) => {
    if (data.type === 'event') return watchers.get(data.id)?.(data.value as never);
    const call = pending.get(data.id);
    if (!call) return;
    if (data.type === 'progress') return call.onProgress?.(data.done, data.total);
    pending.delete(data.id);
    inFlight--;
    while (inFlight < MAX_IN_FLIGHT && waiting.length) waiting.shift()?.();
    if (data.type === 'result') call.resolve(data.value);
    else call.reject(fromWireError(data.error));
  };

  return {
    records: {
      get: (collection, id) => call('records.get', collection, id),
      list: (collection, query) => call('records.list', collection, query),
      put: (collection, id, data, options) => call('records.put', collection, id, data, options),
      update: (collection, id, fields) => call('records.update', collection, id, fields),
      delete: (collection, id, options) => call('records.delete', collection, id, options),
      batch: (writes) => call('records.batch', writes),
      versions: (collection, id) => call('records.versions', collection, id),
      watch: (collection, fn) => watch('records.watch', fn, collection),
    } satisfies Records,
    files: {
      create: (data, info) => call('files.create', data, info),
      info: (id) => call('files.info', id),
      read: (id) => call('files.read', id),
      list: () => call('files.list'),
      remove: (id) => call('files.remove', id),
      pick: (options) => call('files.pick', options),
      export: (id) => call('files.export', id),
      watch: (fn) => watch('files.watch', fn),
    },
    actions: { send: (items) => call('actions.send', items) },
    search: { query: (text, options) => call('search.query', text, options) },
    route: {
      current: () => call('route.current'),
      go: (path) => call('route.go', path),
      watch: (fn) => watch('route.watch', fn),
    },
    theme: { watch: (fn) => watch('theme.watch', fn) },
    net: { fetch: (url, options) => call('net.fetch', url, options) },
    ai: { ocr: (fileId, options = {}) => long(options, 'ai.ocr', fileId) },
  };
}
