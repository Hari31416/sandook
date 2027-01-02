import { SdkError, type OcrOptions, type OcrResult, type Permission, type Sdk } from '@sandook/sdk';
import { connect, type HostMessage } from '@sandook/sdk/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridge, createLimiter, type Bridge } from '../../src/plugins/index.js';
import { createFakeCore, fakeShellHooks } from '../../src/testing/index.js';

const open: (Bridge | MessagePort)[] = [];
afterEach(() => open.splice(0).forEach((item) => item.close()));

async function fakeSdk(app = 'journal'): Promise<Sdk> {
  return createFakeCore({}, fakeShellHooks()).apps.sdk(app);
}

function serve(sdk: Sdk, permissions: Permission[] = [], limiter = createLimiter()) {
  const { port1, port2 } = new MessageChannel();
  const bridge = createBridge({ sdk, port: port1, permissions, limiter });
  open.push(bridge, port2);
  return { bridge, port: port2 };
}

const client = (sdk: Sdk, permissions?: Permission[]) => connect(serve(sdk, permissions).port);

/** Sends raw messages, as hostile plugin code would, and collects what comes back. */
function raw(sdk: Sdk, permissions?: Permission[]) {
  const { port, bridge } = serve(sdk, permissions);
  const replies: HostMessage[] = [];
  port.onmessage = (event) => replies.push(event.data as HostMessage);
  const send = async (message: unknown) => {
    port.postMessage(message);
    await settle();
    return replies.at(-1);
  };
  const call = (method: unknown, ...args: unknown[]) =>
    send({ type: 'call', id: replies.length + 1, method, args });
  return { port, bridge, replies, send, call };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const failed = (code: string) => ({ type: 'error', error: { code } });
const rejected = (code: string) => ({ name: 'SdkError', code });

describe('client over the bridge', () => {
  it('gives the same results as the direct Sdk', async () => {
    const direct = await fakeSdk();
    const remote = client(direct);
    expect(await remote.records.list('entries')).toEqual(await direct.records.list('entries'));
    expect(await remote.records.get('entries', 'e1')).toEqual(
      await direct.records.get('entries', 'e1'),
    );
    expect(await remote.records.get('entries', 'nope')).toBeUndefined();
    expect(await remote.files.list()).toEqual(await direct.files.list());
    expect(await remote.actions.send([{ kind: 'text', mime: 'text/plain', text: 'a' }])).toBe(
      undefined,
    );
    expect(await remote.route.current()).toBe('/');

    const put = await remote.records.put('entries', 'new', { title: 'Hello' });
    expect(put.data).toEqual({ title: 'Hello' });
    await remote.records.update<{ title: string }>('entries', 'new', { title: 'Hi' });
    await remote.records.batch([{ op: 'delete', collection: 'entries', id: 'new' }]);
    expect(await direct.records.get('entries', 'new')).toBeUndefined();
  });

  it('carries files as blobs', async () => {
    const remote = client(await fakeSdk());
    const info = await remote.files.create(new File(['hello'], 'a.txt', { type: 'text/plain' }), {
      name: 'a.txt',
    });
    expect(info).toMatchObject({ name: 'a.txt', mime: 'text/plain', size: 5 });
    expect(await (await remote.files.read(info.id)).text()).toBe('hello');
  });

  it('carries a request and its answer, and refuses unknown options', async () => {
    const sdk = await fakeSdk();
    const seen: unknown[] = [];
    sdk.net.fetch = async (...args) => {
      seen.push(args);
      return { status: 201, headers: { etag: 'x' }, body: new Blob(['made']) };
    };
    const remote = client(sdk);
    const options = { method: 'POST', headers: { accept: 'text/plain' }, body: 'hi' } as const;
    const answer = await remote.net.fetch('https://api.example.com/', options);
    expect(answer).toMatchObject({ status: 201, headers: { etag: 'x' } });
    expect(await answer.body.text()).toBe('made');
    await expect(
      remote.net.fetch('https://api.example.com/', { credentials: 'include' } as never),
    ).rejects.toMatchObject(rejected('invalid'));
    expect(seen).toEqual([['https://api.example.com/', options]]);
  });

  it('rejects with SdkError and keeps the code', async () => {
    const remote = client(await fakeSdk());
    await expect(remote.files.read('nope')).rejects.toBeInstanceOf(SdkError);
    await expect(remote.files.read('nope')).rejects.toMatchObject(rejected('not-found'));
    await expect(
      remote.records.put('entries', 'e1', { title: 'x' }, { base: 'old' }),
    ).rejects.toMatchObject(rejected('stale'));
    await expect(remote.records.put('entries', 'a', (() => 1) as never)).rejects.toMatchObject(
      rejected('invalid'),
    );
  });

  it('never sends the text of unexpected errors', async () => {
    const sdk = await fakeSdk();
    sdk.records.get = async () => {
      throw new Error('secret path /Users/someone');
    };
    sdk.records.list = async () => {
      throw new SdkError('internal', 'secret detail');
    };
    sdk.files.list = async () => [{ notCloneable: () => 1 } as never];
    const remote = client(sdk);
    for (const call of [
      remote.records.get('a', 'b'),
      remote.records.list('a'),
      remote.files.list(),
    ]) {
      const error = (await call.catch((e: unknown) => e)) as SdkError;
      expect([error.code, error.message]).toEqual(['internal', 'Something went wrong.']);
    }
  });

  it('carries the stale option, and the long base of a record with many versions', async () => {
    const remote = client(await fakeSdk());
    const read = await remote.records.put('drafts', 'd', { title: 'start' });
    const save = (title: string) =>
      remote.records.put('drafts', 'd', { title }, { base: read.base, stale: 'keep-both' });
    // Each save from the same old base adds one.
    for (let i = 0; i < 300; i++) await save(`version ${i}`);
    const all = await remote.records.versions('drafts', 'd');
    expect(all.items).toHaveLength(300);
    expect(all.base.length).toBeGreaterThan(1024);
    await remote.records.batch([
      { op: 'put', collection: 'drafts', id: 'd', data: { title: 'done' }, base: all.base },
    ]);
    expect((await remote.records.get('drafts', 'd'))?.conflict).toBe(false);

    await expect(
      remote.records.put('drafts', 'd', { title: 'x' }, { stale: 'merge' as never }),
    ).rejects.toMatchObject(rejected('invalid'));
    await expect(
      remote.records.delete('drafts', 'd', { stale: 'keep-both' } as never),
    ).rejects.toMatchObject(rejected('invalid'));
  });

  it('delivers watches until they are stopped', async () => {
    const direct = await fakeSdk();
    const remote = client(direct);
    const seen: string[][] = [];
    const paths: string[] = [];
    const stop = remote.records.watch('entries', (ids) => seen.push(ids));
    remote.route.watch((path) => paths.push(path));
    await settle();
    await direct.records.put('entries', 'w1', { title: 'a' });
    await direct.route.go('/entry/w1');
    await settle();
    stop();
    await settle();
    await direct.records.put('entries', 'w2', { title: 'b' });
    await settle();
    expect(seen).toEqual([['w1']]);
    expect(paths).toEqual(['/entry/w1']);
  });
});

describe('long calls', () => {
  /** An `Sdk` whose OCR goes on until the test, or an abort, ends it. */
  async function reading() {
    const sdk = await fakeSdk();
    const jobs: { options: OcrOptions; finish(result: OcrResult): void }[] = [];
    sdk.ai.ocr = (_id, options = {}) =>
      new Promise((resolve, reject) => {
        jobs.push({ options, finish: resolve });
        options.signal?.addEventListener('abort', () => reject(new SdkError('cancelled')));
      });
    return { sdk, jobs };
  }
  const result: OcrResult = { pages: [{ markdown: 'Hi', source: 'ocr' }], model: 'A model' };

  it('carry their progress and their result', async () => {
    const { sdk, jobs } = await reading();
    const progress: number[][] = [];
    const call = client(sdk, ['ai.ocr']).ai.ocr('f', { onProgress: (...at) => progress.push(at) });
    await settle();
    jobs[0]?.options.onProgress?.(1, 2);
    jobs[0]?.finish(result);
    expect(await call).toEqual(result);
    expect(progress).toEqual([[1, 2]]);
  });

  it('can be aborted, before and after they start', async () => {
    const { sdk, jobs } = await reading();
    const remote = client(sdk, ['ai.ocr']);
    const stop = new AbortController();
    const [first, second] = [remote.ai.ocr('f', { signal: stop.signal }), remote.ai.ocr('g')];
    await settle();
    stop.abort();
    await expect(first).rejects.toMatchObject(rejected('cancelled'));
    await expect(remote.ai.ocr('h', { signal: stop.signal })).rejects.toMatchObject(
      rejected('cancelled'),
    );
    expect(jobs).toHaveLength(2);
    expect(jobs[1]?.options.signal?.aborted).toBe(false);
    jobs[1]?.finish(result);
    expect(await second).toEqual(result);
  });

  it('end when the app closes', async () => {
    const { sdk, jobs } = await reading();
    const { bridge, call } = raw(sdk, ['ai.ocr']);
    await call('ai.ocr', 'f');
    expect(jobs[0]?.options.signal?.aborted).toBe(false);
    bridge.close();
    expect(jobs[0]?.options.signal?.aborted).toBe(true);
  });

  it('need the permission', async () => {
    const { sdk, jobs } = await reading();
    expect(await raw(sdk).call('ai.ocr', 'f')).toMatchObject(failed('denied'));
    expect(jobs).toEqual([]);
  });

  it('cannot share an ID', async () => {
    const { sdk, jobs } = await reading();
    const { send } = raw(sdk, ['ai.ocr']);
    await send({ type: 'call', id: 1, method: 'ai.ocr', args: ['f'] });
    expect(await send({ type: 'call', id: 1, method: 'ai.ocr', args: ['g'] })).toMatchObject(
      failed('invalid'),
    );
    await send({ type: 'cancel', id: 7 });
    expect(jobs).toHaveLength(1);
  });
});

describe('permissions and scope', () => {
  it('needs search.all to search every app', async () => {
    const sdk = await fakeSdk();
    await expect(client(sdk).search.query('a', { all: true })).rejects.toMatchObject(
      rejected('denied'),
    );
    const own = await client(sdk).search.query('a');
    expect(own.every((hit) => hit.app === 'journal')).toBe(true);
    const all = await client(sdk, ['search.all']).search.query('a', { all: true });
    expect(all.some((hit) => hit.app !== 'journal')).toBe(true);
  });

  it('cannot be pointed at another app', async () => {
    const core = createFakeCore();
    const tally = await core.apps.sdk('tally');
    await tally.records.put('counters', 'secret', { title: 'tally only' });
    const host = raw(await core.apps.sdk('journal'));
    expect(await host.call('records.get', 'counters', 'secret')).toMatchObject({
      type: 'result',
      value: undefined,
    });
    expect(await host.call('records.get', 'counters', 'secret', 'tally')).toMatchObject(
      failed('invalid'),
    );
    expect(
      await host.send({
        type: 'call',
        id: 9,
        method: 'records.get',
        args: ['counters', 'secret'],
        app: 'tally',
      }),
    ).toMatchObject({ type: 'result', value: undefined });
  });
});

describe('hostile messages', () => {
  it('ignores or refuses malformed ones and keeps working', async () => {
    const host = raw(await fakeSdk());
    for (const junk of [
      null,
      1,
      'x',
      [],
      {},
      { type: 'call' },
      { type: 'call', id: 1.5, method: 'files.list', args: [] },
      { type: 'result', id: 1 },
      { type: 'watch', id: 2, method: 'nope', args: [] },
      { type: 'watch', id: 3, method: 'records.watch', args: 'x' },
      { type: 'unwatch', id: 999 },
    ]) {
      await host.send(junk);
    }
    expect(host.replies).toEqual([]);
    for (const method of ['nope', '__proto__', 'toString', 'constructor', 5, undefined]) {
      expect(await host.call(method)).toMatchObject(failed('unsupported'));
    }
    expect(await host.send({ type: 'call', id: 50, method: 'files.list' })).toMatchObject(
      failed('invalid'),
    );
    expect(await host.call('files.list')).toMatchObject({ type: 'result' });
  });

  const nested = (depth: number) => {
    let value: unknown = 1;
    for (let i = 0; i < depth; i++) value = [value];
    return value;
  };
  const shared = () => {
    let value: unknown = 'x';
    for (let i = 0; i < 30; i++) value = [value, value];
    return value;
  };
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;

  it.each([
    ['a huge string', { a: 'x'.repeat(2_000_000) }],
    ['deep nesting', { a: nested(100) }],
    ['shared references', { a: shared() }],
    ['a cycle', cycle],
    ['a long sparse array', { a: new Array(50_000_000) }],
    ['a __proto__ key', JSON.parse('{"__proto__":{"polluted":true}}')],
    ['a constructor key', { constructor: 1 }],
    ['a prototype key', { a: { prototype: 1 } }],
    ['a Map', { a: new Map() }],
    ['a Blob', { a: new Blob(['x']) }],
    ['a BigInt', { a: 1n }],
    ['a list', [1]],
  ])('refuses a record holding %s', async (_name, data) => {
    const host = raw(await fakeSdk());
    expect(await host.call('records.put', 'entries', 'x', data)).toMatchObject(failed('invalid'));
    expect(await host.call('records.get', 'entries', 'x')).toMatchObject({ value: undefined });
    expect('polluted' in {}).toBe(false);
  });

  it('refuses bad arguments', async () => {
    const host = raw(await fakeSdk());
    const bad: [string, ...unknown[]][] = [
      ['records.get', '', 'a'],
      ['records.get', 'a', 'x'.repeat(2000)],
      ['records.get', { a: 1 }, 'a'],
      ['records.list', 'a', { limit: 1001 }],
      ['records.list', 'a', { where: 1 }],
      [
        'records.batch',
        Array.from({ length: 1001 }, () => ({ op: 'delete', collection: 'a', id: 'b' })),
      ],
      ['records.batch', [{ op: 'drop', collection: 'a', id: 'b' }]],
      ['records.batch', [{ op: 'delete', collection: 'a', id: 'b', data: {} }]],
      ['files.create', 'not a blob', { name: 'a' }],
      ['files.create', new Blob(), { name: 'a', app: 'tally' }],
      ['files.pick', { multiple: 'yes' }],
      ['actions.send', [{ kind: 'url', mime: 'a/b' }]],
      ['actions.send', [{ kind: 'text', mime: 'a/b', text: 'x'.repeat(2_000_000) }]],
      ['route.go', 'https://example.com'],
      ['route.go', '//example.com'],
      ['route.go', '/a\\b'],
    ];
    for (const [method, ...args] of bad) {
      expect(await host.call(method, ...args), method).toMatchObject(failed('invalid'));
    }
  });
});

describe('limits', () => {
  /** An Sdk whose `records.get` never answers until released. */
  async function slow() {
    const sdk = await fakeSdk();
    const release: (() => void)[] = [];
    sdk.records.get = () => new Promise((resolve) => release.push(() => resolve(undefined)));
    return { sdk, release };
  }

  it('runs 64 calls at once and queues the rest', async () => {
    const { sdk, release } = await slow();
    const remote = client(sdk);
    const calls = Array.from({ length: 200 }, (_, i) => remote.records.get('a', String(i)));
    await settle();
    expect(release).toHaveLength(64);
    while (release.length) {
      release.splice(0).forEach((done) => done());
      await settle();
    }
    await expect(Promise.all(calls)).resolves.toHaveLength(200);
  });

  it('bounds the queue against a flood', async () => {
    const { sdk, release } = await slow();
    const { port, replies } = raw(sdk);
    for (let id = 1; id <= 20_000; id++) {
      port.postMessage({ type: 'call', id, method: 'records.get', args: ['a', 'b'] });
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(release).toHaveLength(64);
    expect(replies).toHaveLength(20_000 - 64 - 1000);
    expect(replies[0]).toMatchObject(failed('quota'));
  });

  it('shares the limit between the bridges of one app and frees it on close', async () => {
    const { sdk, release } = await slow();
    const limiter = createLimiter();
    const first = serve(sdk, [], limiter);
    const second = serve(sdk, [], limiter);
    const a = connect(first.port);
    const b = connect(second.port);
    for (let i = 0; i < 64; i++) void a.records.get('a', 'b');
    await settle();
    void b.records.get('a', 'b');
    await settle();
    expect(release).toHaveLength(64);
    first.bridge.close();
    await settle();
    expect(release).toHaveLength(65);
  });

  it('bounds watches', async () => {
    const sdk = await fakeSdk();
    let live = 0;
    sdk.theme.watch = () => {
      live++;
      return () => void live--;
    };
    const host = raw(sdk);
    for (let id = 1; id <= 500; id++) {
      host.port.postMessage({ type: 'watch', id, method: 'theme.watch', args: [] });
    }
    await settle();
    expect(live).toBe(100);
    host.bridge.close();
    expect(live).toBe(0);
  });

  it('stops everything when closed', async () => {
    const { sdk, release } = await slow();
    let writes = 0;
    sdk.records.delete = async () => void writes++;
    const { bridge, port } = serve(sdk);
    const remote = connect(port);
    let answered = 0;
    for (let i = 0; i < 64; i++) void remote.records.get('a', 'b').then(() => answered++);
    void remote.records.delete('a', 'b');
    await settle();
    bridge.close();
    release.forEach((done) => done());
    await settle();
    expect([answered, writes]).toEqual([0, 0]);
  });
});
