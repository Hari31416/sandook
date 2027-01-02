/** Downloading, choosing and deleting models. */
import './helpers.js';
import type { ModelSpec } from '@sandook/ai';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it, vi } from 'vitest';
import type { CoreTopic } from '../src/core.js';
import { device, present, start, until, type Device } from './core-helpers.js';
import type { Directory } from './files-helpers.js';

const HOST = 'https://models.example.com/';
const contents: Record<string, string> = {
  'a.bin': 'the letters',
  'b.bin': 'the accents',
  'shared.bin': 'used by both',
  'c.bin': 'a larger model',
};
const file = (name: string, text = contents[name] as string) => ({
  name,
  url: HOST + name,
  bytes: text.length,
  sha256: bytesToHex(sha256(utf8ToBytes(text))),
});
const part = (id: string, required: boolean, ...files: string[]) => ({
  id,
  name: id,
  required,
  files: files.map((name) => file(name)),
});
const model = (id: string, parts: ModelSpec['parts'], accept?: string): ModelSpec => ({
  id,
  name: id,
  task: 'ocr',
  description: '',
  licence: { name: 'A licence', url: 'https://example.com', ...(accept && { accept }) },
  source: 'models.example.com',
  parts,
});
const small = model('small', [
  part('base', true, 'a.bin', 'shared.bin'),
  part('extra', false, 'b.bin'),
]);
const large = model('large', [part('base', true, 'c.bin', 'shared.bin')], 'Only for home use.');

/** A device and a model host. `answers` come first, and then the real files. */
function setup(specs = [small, large]) {
  const on = device();
  const requests: string[] = [];
  const inits: RequestInit[] = [];
  const answers: ((url: string, init: RequestInit) => Promise<Response> | Response)[] = [];
  on.env.models = specs;
  on.env.spawn = () => Promise.reject(new Error('no job runs here'));
  on.env.fetch = async (url, init) => {
    requests.push(url.replace(HOST, ''));
    inits.push(init);
    const answer = answers.shift();
    return answer ? answer(url, init) : new Response(contents[url.replace(HOST, '')]);
  };
  return { on, requests, inits, answers };
}
type Started = Awaited<ReturnType<typeof start>>['core'];
const get = async (core: Started, id: string) =>
  present((await core.models.list()).find((each) => each.id === id));
async function disk(on: Device) {
  const root = (await on.env.root()) as unknown as Directory;
  const names = (folder: string) => [
    ...(root.directories.get('models')?.directories.get(folder)?.files.keys() ?? []),
  ];
  return { blobs: names('blobs').length, tmp: names('tmp').length };
}
/** A download that never ends until it is aborted. */
const hangs = (_url: string, { signal }: RequestInit) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('the'));
        signal?.addEventListener('abort', () => controller.error(signal.reason));
      },
    }),
  );

describe('downloading a model', () => {
  it('contacts nobody until asked, then fetches, checks and chooses', async () => {
    const { on, requests, inits } = setup();
    const { core } = await start(on);
    expect(await get(core, 'small')).toMatchObject({ status: 'none', chosen: false, bytes: 0 });
    expect(requests).toEqual([]);

    const topics = new Set<CoreTopic>();
    core.watch((topic) => topics.add(topic));
    const progress: [number, number][] = [];
    await core.models.download('small', {
      parts: [],
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(requests).toEqual(['a.bin', 'shared.bin']);
    expect(inits[0]).toMatchObject({
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect(progress[0]).toEqual([0, 23]);
    expect(progress.at(-1)).toEqual([23, 23]);
    expect(await get(core, 'small')).toMatchObject({
      status: 'ready',
      downloaded: ['base'],
      bytes: 23,
      chosen: true,
    });
    expect((await core.storage.usage()).modelBytes).toBe(23);
    expect([...topics]).toEqual(expect.arrayContaining(['models', 'storage']));
    expect(await disk(on)).toEqual({ blobs: 2, tmp: 0 });
  });

  it('stays after a restart, and a part can be added and removed', async () => {
    const { on, requests } = setup();
    const first = await start(on);
    await first.core.models.download('small', { parts: [] });
    first.close();
    const { core } = await start(on);
    await core.models.download('small', { parts: ['extra'] });
    expect(requests).toEqual(['a.bin', 'shared.bin', 'b.bin']);
    expect((await get(core, 'small')).downloaded).toEqual(['base', 'extra']);
    await core.models.remove('small', ['extra']);
    expect(await get(core, 'small')).toMatchObject({ status: 'ready', downloaded: ['base'] });
    expect((await disk(on)).blobs).toBe(2);
  });

  it('fetches a damaged file once more, and then gives up', async () => {
    const { on, requests, answers } = setup();
    const { core } = await start(on);
    answers.push(() => new Response('not letters'));
    await core.models.download('small', { parts: [] });
    expect(requests).toEqual(['a.bin', 'a.bin', 'shared.bin']);
    await core.models.remove('small');

    answers.push(
      () => new Response('not letters'),
      () => new Response('much longer than the file should be'),
    );
    await expect(core.models.download('small', { parts: [] })).rejects.toMatchObject({
      code: 'network',
      message: expect.stringContaining('damaged'),
    });
    expect(await get(core, 'small')).toMatchObject({ status: 'none', bytes: 0 });
    expect(await disk(on)).toEqual({ blobs: 0, tmp: 0 });
  });

  it('goes on after a break with the files that are complete', async () => {
    const { on, requests, answers } = setup();
    const first = await start(on);
    answers.push(
      () => new Response(contents['a.bin']),
      () => Promise.reject(new TypeError('offline')),
    );
    await expect(first.core.models.download('small', { parts: [] })).rejects.toMatchObject({
      code: 'network',
    });
    expect(await get(first.core, 'small')).toMatchObject({ status: 'none', bytes: 11 });
    first.close();

    const { core } = await start(on);
    await until(async () => (await disk(on)).tmp === 0);
    requests.length = 0;
    await core.models.download('small', { parts: [] });
    expect(requests).toEqual(['shared.bin']);
  });

  it('throws everything away when the user cancels', async () => {
    const { on, answers } = setup();
    const { core } = await start(on);
    const stop = new AbortController();
    answers.push(() => new Response(contents['a.bin']), hangs);
    const download = core.models.download('small', { parts: [], signal: stop.signal });
    const failed = expect(download).rejects.toMatchObject({ code: 'cancelled' });
    await until(async () => (await disk(on)).blobs === 1 && answers.length === 0);
    expect((await get(core, 'small')).status).toBe('downloading');
    stop.abort();
    await failed;
    expect(await disk(on)).toEqual({ blobs: 0, tmp: 0 });
    expect((await get(core, 'small')).status).toBe('none');
  });

  it('gives up on a connection that went quiet', async () => {
    const { on, answers } = setup();
    const { core } = await start(on);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      answers.push(hangs);
      const failed = expect(core.models.download('small', { parts: [] })).rejects.toMatchObject({
        code: 'network',
      });
      await vi.waitFor(async () => {
        expect(answers).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(31_000);
      });
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so when the disk is full', async () => {
    const { on } = setup();
    const { core } = await start(on);
    const root = (await on.env.root()) as unknown as Directory;
    const tmp = await (await root.getDirectoryHandle('models')).getDirectoryHandle('tmp');
    tmp.getFileHandle = async () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    await expect(core.models.download('small', { parts: [] })).rejects.toMatchObject({
      code: 'quota',
    });
  });

  it('refuses a model or a part that does not exist', async () => {
    const { core } = await start(setup().on);
    await expect(core.models.download('other', { parts: [] })).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(core.models.download('small', { parts: ['other'] })).rejects.toMatchObject({
      code: 'invalid',
    });
  });
});

describe('licences and updates', () => {
  it('needs agreement once, and again when the text changes', async () => {
    const { on, requests } = setup();
    const first = await start(on);
    const { models } = first.core;
    await expect(models.download('large', { parts: [] })).rejects.toMatchObject({ code: 'denied' });
    expect(requests).toEqual([]);
    await models.download('large', { parts: [], acceptLicence: true });
    await models.download('large', { parts: [] });
    first.close();

    on.env.models = [small, model('large', large.parts, 'Not even for home use.')];
    const { core } = await start(on);
    requests.length = 0;
    expect((await get(core, 'large')).status).toBe('outdated');
    await expect(core.models.download('large', { parts: [] })).rejects.toMatchObject({
      code: 'denied',
    });
    await core.models.download('large', { parts: [], acceptLicence: true });
    expect((await get(core, 'large')).status).toBe('ready');
    expect(requests).toEqual([]);
  });

  it('marks a model as outdated, and fetches only what changed', async () => {
    const { on, requests } = setup();
    const first = await start(on);
    await first.core.models.download('small', { parts: ['extra'] });
    first.close();

    const newer = { ...file('b.bin', 'newer accents'), name: 'b.bin' };
    on.env.models = [
      model('small', [
        part('base', true, 'a.bin', 'shared.bin'),
        { id: 'extra', name: 'extra', required: false, files: [newer] },
      ]),
    ];
    const { core } = await start(on);
    expect(await get(core, 'small')).toMatchObject({ status: 'outdated', chosen: false });
    requests.length = 0;
    contents['b.bin'] = 'newer accents';
    try {
      await core.models.download('small', { parts: [] });
    } finally {
      contents['b.bin'] = 'the accents';
    }
    expect(requests).toEqual(['b.bin']);
    expect(await get(core, 'small')).toMatchObject({
      status: 'ready',
      downloaded: ['base', 'extra'],
      chosen: true,
    });
    expect((await disk(on)).blobs).toBe(3);
  });
});

describe('choosing and deleting', () => {
  it('uses the choice, and another model once that is gone', async () => {
    const { on } = setup();
    const { core } = await start(on);
    await expect(core.models.choose('ocr', 'small')).rejects.toMatchObject({ code: 'invalid' });
    await core.models.download('small', { parts: [] });
    await core.models.download('large', { parts: [], acceptLicence: true });
    expect((await get(core, 'small')).chosen).toBe(true);
    await core.models.choose('ocr', 'large');
    expect((await get(core, 'small')).chosen).toBe(false);
    expect((await get(core, 'large')).chosen).toBe(true);

    await core.models.remove('large');
    expect((await get(core, 'small')).chosen).toBe(true);
    // The file that both use stays.
    expect(await get(core, 'small')).toMatchObject({ status: 'ready' });
    expect((await disk(on)).blobs).toBe(2);
    await core.models.remove('small');
    expect((await disk(on)).blobs).toBe(0);
  });
});

describe('two tabs', () => {
  it('download the same model once, and both see it', async () => {
    const { on, requests } = setup();
    const [a, b] = [await start(on), await start(on)];
    const topics = new Set<CoreTopic>();
    b.core.watch((topic) => topics.add(topic));
    await Promise.all([
      a.core.models.download('small', { parts: [] }),
      b.core.models.download('small', { parts: [] }),
    ]);
    expect(requests).toEqual(['a.bin', 'shared.bin']);
    expect((await get(b.core, 'small')).status).toBe('ready');
    await until(async () => topics.has('models'));
  });

  it('deleting in one ends the download in the other', async () => {
    const { on, answers } = setup();
    const [a, b] = [await start(on), await start(on)];
    answers.push(() => new Response(contents['a.bin']), hangs);
    const failed = expect(a.core.models.download('small', { parts: [] })).rejects.toMatchObject({
      code: 'cancelled',
    });
    await until(async () => (await disk(on)).blobs === 1 && answers.length === 0);
    await b.core.models.remove('small');
    await failed;
    await until(async () => (await disk(on)).tmp === 0);
    expect(await disk(on)).toEqual({ blobs: 0, tmp: 0 });
  });
});
