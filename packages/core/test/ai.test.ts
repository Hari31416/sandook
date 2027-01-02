/** `sdk.ai.ocr` and `files.watch`, asked of the real core and of the fake. The model is a stand-in. */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { ModelSpec, ModelWorker } from '@sandook/ai';
import { describe, expect, it, vi } from 'vitest';
import type { Core, ShellHooks } from '../src/core.js';
import { createFakeCore, fakeShellHooks } from '../src/testing/index.js';
import { device, present, start, until, type Device } from './core-helpers.js';

const spec = (id: string, text: string): ModelSpec => ({
  id,
  name: id,
  task: 'ocr',
  description: '',
  licence: { name: '', url: '' },
  source: 'models.example.com',
  parts: [
    {
      id: 'eng',
      name: 'English',
      required: true,
      files: [
        {
          name: 'x',
          url: `https://models.example.com/${text}`,
          bytes: text.length,
          sha256: bytesToHex(sha256(utf8ToBytes(text))),
        },
      ],
    },
  ],
});

/** Reads two pages in any file, unless a page is told to wait. */
function withModel(on: Device) {
  const workers: { ended: boolean; model?: string }[] = [];
  const held: (() => void)[] = [];
  const control = { hold: false, workers, held };
  on.env.models = [spec('tesseract', 'small'), spec('ocria-nano', 'large')];
  on.env.fetch = async (url) => new Response(url.split('/').at(-1));
  on.env.spawn = async () => {
    const own: (typeof workers)[number] = { ended: false };
    workers.push(own);
    const worker: ModelWorker = {
      onmessage: null,
      onerror: null,
      terminate: () => void (own.ended = true),
      postMessage: (request) => {
        if (request.type === 'load') own.model = request.model;
        const reply = () =>
          worker.onmessage?.({
            data:
              request.type === 'load'
                ? { type: 'loaded' }
                : request.type === 'open'
                  ? { type: 'opened', pages: 2 }
                  : { type: 'page', page: { markdown: `Page ${request.number}`, source: 'ocr' } },
          } as never);
        if (control.hold && request.type === 'page') held.push(reply);
        else queueMicrotask(reply);
      },
    };
    return worker;
  };
  return control;
}

async function real(shell: ShellHooks, on = device()) {
  const control = withModel(on);
  return { ...(await start(on, { shell })), control, on };
}

const pdf = () => new File(['%PDF-'], 'scan.pdf', { type: 'application/pdf' });
const code = (value: string) => ({ code: value });
type Ask = Parameters<ShellHooks['needModel']>[0];

const cores: [string, (shell: ShellHooks) => Promise<Core>][] = [
  ['the real core', async (shell) => (await real(shell)).core],
  [
    'the fake core',
    async (shell) =>
      createFakeCore(
        { pages: [1, 2].map((n) => ({ markdown: `Page ${n}`, source: 'ocr' as const })) },
        shell,
      ),
  ],
];

describe.each(cores)('%s', (_name, make) => {
  async function open(answer: (core: Core, ask: Ask) => Promise<boolean>) {
    const asked: Ask[] = [];
    const shell = fakeShellHooks({
      needModel: async (ask) => {
        asked.push(ask);
        return answer(core, ask);
      },
    });
    const core: Core = await make(shell);
    const sdk = await core.apps.sdk('journal');
    const file = await sdk.files.create(pdf(), { name: 'scan.pdf' });
    return { core, sdk, file, asked };
  }
  const download = async (core: Core) => {
    await core.models.download('tesseract', { parts: [] });
    return true;
  };

  it('asks for a model once, and then reads page by page', async () => {
    const { sdk, file, asked } = await open(download);
    const progress: number[][] = [];
    const result = await sdk.ai.ocr(file.id, { onProgress: (...at) => progress.push(at) });
    expect(result.model.toLowerCase()).toBe('tesseract');
    expect(result.pages).toEqual([
      { markdown: 'Page 1', source: 'ocr' },
      { markdown: 'Page 2', source: 'ocr' },
    ]);
    expect(progress).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
    await sdk.ai.ocr(file.id);
    expect(asked).toMatchObject([{ app: 'journal', task: 'ocr' }]);
  });

  it('is cancelled when the user closes the dialog', async () => {
    const { sdk, file } = await open(async () => false);
    await expect(sdk.ai.ocr(file.id)).rejects.toMatchObject(code('cancelled'));
  });

  it('shows one dialog to calls that come together, and closes it when all give up', async () => {
    const { sdk, file, asked } = await open(
      (_core, { signal }) =>
        new Promise((resolve) => signal.addEventListener('abort', () => resolve(false))),
    );
    const stops = [new AbortController(), new AbortController()];
    const calls = stops.map(({ signal }) => sdk.ai.ocr(file.id, { signal }));
    const ends = calls.map((call) => expect(call).rejects.toMatchObject(code('cancelled')));
    await until(async () => asked.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    stops[0]?.abort();
    await ends[0];
    expect(asked).toHaveLength(1);
    expect(asked[0]?.signal.aborted).toBe(false);
    stops[1]?.abort();
    await ends[1];
    expect(asked[0]?.signal.aborted).toBe(true);
  });

  it('needs the permission, a file it can reach, and a readable type', async () => {
    const { core, sdk, asked } = await open(download);
    const other = await core.apps.sdk('tally');
    const own = await other.files.create(pdf(), { name: 'own.pdf' });
    await expect(other.ai.ocr(own.id)).rejects.toMatchObject(code('denied'));
    await expect(sdk.ai.ocr(own.id)).rejects.toMatchObject(code('not-found'));
    const text = await sdk.files.create(new File(['a'], 'a.txt', { type: 'text/plain' }), {
      name: 'a.txt',
    });
    await expect(sdk.ai.ocr(text.id)).rejects.toMatchObject(code('invalid'));
    expect(asked).toEqual([]);
  });

  it('allows four calls for each app', async () => {
    const { sdk, file } = await open(download);
    const calls = await Promise.allSettled([1, 2, 3, 4, 5].map(() => sdk.ai.ocr(file.id)));
    expect(calls.map(({ status }) => status)).toEqual([
      ...Array<string>(4).fill('fulfilled'),
      'rejected',
    ]);
    expect(calls[4]).toMatchObject({ reason: { code: 'quota' } });
    await sdk.ai.ocr(file.id);
  });

  it('tells an app which of its files changed', async () => {
    const { core, sdk, file } = await open(download);
    const seen: string[][] = [];
    const stop = sdk.files.watch((ids) => seen.push(ids));
    await sdk.files.list();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const other = await core.apps.sdk('tally');
    await other.files.create(pdf(), { name: 'not yours.pdf' });
    const added = await sdk.files.create(pdf(), { name: 'new.pdf' });
    await until(async () => seen.flat().includes(added.id));
    await sdk.files.remove(file.id);
    await until(async () => seen.flat().includes(file.id));
    expect(new Set(seen.flat())).toEqual(new Set([added.id, file.id]));
    stop();
    const count = seen.length;
    await sdk.files.remove(added.id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toHaveLength(count);
  });
});

describe('the model in memory', () => {
  async function ready(on = device()) {
    const made = await real(fakeShellHooks(), on);
    const sdk = await made.core.apps.sdk('journal');
    const file = await sdk.files.create(pdf(), { name: 'scan.pdf' });
    return { ...made, sdk, file };
  }
  const loaded = async (core: Core) =>
    (await core.models.list()).filter((model) => model.loaded).map(({ id }) => id);

  it('changes with the choice', async () => {
    const { core, sdk, file, control } = await ready();
    await core.models.download('tesseract', { parts: [] });
    await core.models.download('ocria-nano', { parts: [] });
    await sdk.ai.ocr(file.id);
    expect(await loaded(core)).toEqual(['tesseract']);
    await core.models.choose('ocr', 'ocria-nano');
    expect((await sdk.ai.ocr(file.id)).model).toBe('ocria-nano');
    expect(control.workers).toEqual([
      { model: 'tesseract', ended: true },
      { model: 'ocria-nano', ended: false },
    ]);
  });

  it('goes when the model is deleted, with the job it runs', async () => {
    const { core, sdk, file, control } = await ready();
    await core.models.download('tesseract', { parts: [] });
    control.hold = true;
    const failed = expect(sdk.ai.ocr(file.id)).rejects.toMatchObject(code('cancelled'));
    await until(async () => control.held.length > 0);
    await core.models.remove('tesseract');
    await failed;
    expect(control.workers[0]?.ended).toBe(true);
    expect((await core.storage.usage()).modelBytes).toBe(0);
  });

  it('is in one tab at a time, and goes when another tab deletes it', async () => {
    const on = device();
    const a = await ready(on);
    const b = await ready(on);
    await a.core.models.download('tesseract', { parts: [] });
    await a.sdk.ai.ocr(a.file.id);
    expect(await loaded(a.core)).toEqual(['tesseract']);
    await b.sdk.ai.ocr(b.file.id);
    expect(await loaded(a.core)).toEqual([]);
    expect(await loaded(b.core)).toEqual(['tesseract']);

    await a.core.models.remove('tesseract');
    await until(async () => (await loaded(b.core)).length === 0);
  });

  it('survives a mistake in the app’s progress callback', async () => {
    const { core, sdk, file } = await ready();
    await core.models.download('tesseract', { parts: [] });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onProgress = () => {
      throw new Error('a mistake');
    };
    expect(present((await sdk.ai.ocr(file.id, { onProgress })).pages[1]).markdown).toBe('Page 2');
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
