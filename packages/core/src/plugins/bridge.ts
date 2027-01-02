import { SdkError, toWireError, type Permission, type Sdk, type Stop } from '@sandook/sdk';
import type { HostMessage } from '@sandook/sdk/client';
import { createLimiter, type Limiter } from './limiter.js';
import * as check from './validate.js';

/** "One file 200 MB for plugins". */
const MAX_FILE_BYTES = 200 * 1024 * 1024;
const MAX_WATCHES = 100;

export interface BridgeOptions {
  /** Already bound to one app. Nothing in a message can change which. */
  sdk: Sdk;
  port: MessagePort;
  permissions: readonly Permission[];
  /** Share one between the bridges of an app. */
  limiter?: Limiter;
}

export interface Bridge {
  /** Closes the port, ends every watch, aborts long calls and drops the calls that have not started. */
  close(): void;
}

interface Method {
  /** The most arguments it takes. */
  arity: number;
  /** Validates now, and returns the call to make when a slot is free. */
  prepare(args: unknown[]): (call: Call) => Promise<unknown>;
}

/** What a long call gets besides its arguments. */
interface Call {
  signal: AbortSignal;
  onProgress(done: number, total: number): void;
}

type Watch = (args: unknown[], emit: (value: unknown) => void) => Stop;

function methodsFor(sdk: Sdk, granted: ReadonlySet<Permission>): Map<string, Method> {
  const { records, files, actions, search, route, net, ai } = sdk;
  const method = (arity: number, prepare: Method['prepare']): Method => ({ arity, prepare });
  // A Map, so names such as "__proto__" or "toString" are simply unknown.
  return new Map<string, Method>([
    [
      'records.get',
      method(2, ([c, i]) => {
        const [collection, id] = [check.text(c), check.text(i)];
        return () => records.get(collection, id);
      }),
    ],
    [
      'records.list',
      method(2, ([c, q]) => {
        const [collection, query] = [check.text(c), check.query(q)];
        return () => records.list(collection, query);
      }),
    ],
    [
      'records.put',
      method(4, ([c, i, d, o]) => {
        const [collection, id] = [check.text(c), check.text(i)];
        const [data, options] = [check.data(d), check.putOptions(o)];
        return () => records.put(collection, id, data, options);
      }),
    ],
    [
      'records.update',
      method(3, ([c, i, f]) => {
        const [collection, id, fields] = [check.text(c), check.text(i), check.data(f)];
        return () => records.update(collection, id, fields);
      }),
    ],
    [
      'records.delete',
      method(3, ([c, i, o]) => {
        const [collection, id] = [check.text(c), check.text(i)];
        const options = check.writeOptions(o);
        return () => records.delete(collection, id, options);
      }),
    ],
    [
      'records.batch',
      method(1, ([w]) => {
        const writes = check.writes(w);
        return () => records.batch(writes);
      }),
    ],
    [
      'records.versions',
      method(2, ([c, i]) => {
        const [collection, id] = [check.text(c), check.text(i)];
        return () => records.versions(collection, id);
      }),
    ],
    [
      'files.create',
      method(2, ([data, info]) => {
        if (!(data instanceof Blob)) return check.invalid('A file is a Blob or a File.');
        if (data.size > MAX_FILE_BYTES) throw new SdkError('quota', 'A file is limited to 200 MB.');
        const name = check.text(check.shape(info, ['name']).name, 255);
        return () => files.create(data, { name });
      }),
    ],
    [
      'files.info',
      method(1, ([i]) => {
        const id = check.text(i);
        return () => files.info(id);
      }),
    ],
    [
      'files.read',
      method(1, ([i]) => {
        const id = check.text(i);
        return () => files.read(id);
      }),
    ],
    ['files.list', method(0, () => () => files.list())],
    [
      'files.remove',
      method(1, ([i]) => {
        const id = check.text(i);
        return () => files.remove(id);
      }),
    ],
    [
      'files.pick',
      method(1, ([o]) => {
        const options = check.pickOptions(o);
        return () => files.pick(options);
      }),
    ],
    [
      'files.export',
      method(1, ([i]) => {
        const id = check.text(i);
        return () => files.export(id);
      }),
    ],
    [
      'actions.send',
      method(1, ([i]) => {
        const items = check.items(i);
        return () => actions.send(items);
      }),
    ],
    [
      'search.query',
      method(2, ([t, o]) => {
        if (typeof t !== 'string' || t.length > 1024) return check.invalid('Expected a string.');
        const options = check.searchOptions(o);
        if (options?.all && !granted.has('search.all')) {
          throw new SdkError('denied', 'Searching every app needs the search.all permission.');
        }
        return () => search.query(t, options);
      }),
    ],
    [
      'net.fetch',
      method(2, ([u, o]) => {
        const [url, options] = [check.text(u, 8192), check.netOptions(o)];
        return () => net.fetch(url, options);
      }),
    ],
    [
      'ai.ocr',
      method(1, ([i]) => {
        const id = check.text(i);
        if (!granted.has('ai.ocr')) {
          throw new SdkError('denied', 'Reading files with AI needs the ai.ocr permission.');
        }
        return (call) => ai.ocr(id, call);
      }),
    ],
    ['route.current', method(0, () => () => route.current())],
    [
      'route.go',
      method(1, ([p]) => {
        const path = check.routePath(p);
        return () => route.go(path);
      }),
    ],
  ]);
}

function watchesFor(sdk: Sdk): Map<string, Watch> {
  const none = (args: unknown[]) => args.length === 0 || check.invalid('Too many arguments.');
  return new Map<string, Watch>([
    [
      'records.watch',
      (args, emit) => {
        if (args.length !== 1) check.invalid('Expected a collection.');
        return sdk.records.watch(check.text(args[0]), emit);
      },
    ],
    ['files.watch', (args, emit) => (none(args), sdk.files.watch(emit))],
    ['route.watch', (args, emit) => (none(args), sdk.route.watch(emit))],
    ['theme.watch', (args, emit) => (none(args), sdk.theme.watch(emit))],
  ]);
}

/** Serves one app's `Sdk` on one port. */
export function createBridge({
  sdk,
  port,
  permissions,
  limiter = createLimiter(),
}: BridgeOptions): Bridge {
  const methods = methodsFor(sdk, new Set(permissions));
  const watches = watchesFor(sdk);
  const stops = new Map<number, Stop>();
  const calls = new Map<number, AbortController>();
  const owner = {};
  let closed = false;

  function post(message: HostMessage) {
    if (closed) return;
    try {
      port.postMessage(message);
    } catch {
      // Only a result that cannot be copied gets here.
      port.postMessage({ type: 'error', id: message.id, error: toWireError(undefined) });
    }
  }

  const fail = (id: number, error: unknown) =>
    post({ type: 'error', id, error: toWireError(error) });

  function call(id: number, name: unknown, args: unknown) {
    try {
      const method = typeof name === 'string' ? methods.get(name) : undefined;
      if (!method) throw new SdkError('unsupported', 'Unknown method.');
      if (!Array.isArray(args) || args.length > method.arity) check.invalid('Bad arguments.');
      if (calls.has(id)) check.invalid('This ID is in use.');
      const run = method.prepare(args as unknown[]);
      const stop = new AbortController();
      const onProgress = (done: number, total: number) =>
        post({ type: 'progress', id, done, total });
      const queued = limiter.add(owner, async () => {
        try {
          post({ type: 'result', id, value: await run({ signal: stop.signal, onProgress }) });
        } catch (error) {
          fail(id, error);
        } finally {
          calls.delete(id);
        }
      });
      if (!queued) throw new SdkError('quota', 'Too many calls are waiting.');
      calls.set(id, stop);
    } catch (error) {
      fail(id, error);
    }
  }

  function watch(id: number, name: unknown, args: unknown) {
    try {
      const start = typeof name === 'string' ? watches.get(name) : undefined;
      if (!start || !Array.isArray(args) || stops.has(id) || stops.size >= MAX_WATCHES) return;
      stops.set(
        id,
        start(args, (value) => post({ type: 'event', id, value })),
      );
    } catch {
      // A watch has no reply to fail, so a refused one stays silent.
    }
  }

  function stop(id: number) {
    const end = stops.get(id);
    stops.delete(id);
    try {
      end?.();
    } catch {
      // Ending one watch must not stop the others from ending.
    }
  }

  port.onmessage = (event: MessageEvent) => {
    event.ports.forEach((extra) => extra.close());
    const message = event.data as Record<string, unknown> | null;
    if (closed || typeof message !== 'object' || message === null) return;
    const { type, id, method, args } = message;
    if (!Number.isSafeInteger(id)) return;
    if (type === 'call') call(id as number, method, args);
    else if (type === 'watch') watch(id as number, method, args);
    else if (type === 'unwatch') stop(id as number);
    else if (type === 'cancel') calls.get(id as number)?.abort();
  };

  return {
    close() {
      if (closed) return;
      closed = true;
      port.onmessage = null;
      port.close();
      limiter.drop(owner);
      calls.forEach((running) => running.abort());
      [...stops.keys()].forEach(stop);
    },
  };
}
