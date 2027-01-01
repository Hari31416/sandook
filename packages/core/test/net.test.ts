import type { NetworkAccess } from '@sandook/sdk';
import { describe, expect, it } from 'vitest';
import { createNet, type NetOptions } from '../src/net.js';

const HOST = 'api.example.com';
const URL_A = `https://${HOST}/rates?base=EUR`;
const code = (code: string) => ({ name: 'SdkError', code });
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(
  answer: (init: RequestInit) => Response | Promise<Response> = () => new Response('ok'),
  over: Partial<NetOptions> = {},
) {
  let allowed: NetworkAccess[] | undefined = [{ host: HOST, why: 'Gets rates' }];
  const requests: { url: string; init: RequestInit }[] = [];
  const net = createNet({
    allowed: () => allowed,
    fetch: async (url, init) => {
      requests.push({ url, init });
      return answer(init);
    },
    ...over,
  });
  return { net, requests, revoke: () => (allowed = undefined) };
}

describe('net.fetch', () => {
  it('sends the request without cookies, referrer, cache or redirects', async () => {
    const { net, requests } = setup(
      () =>
        new Response('{"a":1}', { status: 404, headers: { 'Content-Type': 'application/json' } }),
    );
    const headers = { Authorization: 'Bearer x' };
    const answer = await net.fetch(URL_A, { method: 'POST', headers, body: 'hi' });
    expect(answer).toMatchObject({ status: 404, headers: { 'content-type': 'application/json' } });
    expect(JSON.parse(await answer.body.text())).toEqual({ a: 1 });
    expect(requests).toMatchObject([
      {
        url: URL_A,
        init: {
          method: 'POST',
          headers: [['Authorization', 'Bearer x']],
          body: 'hi',
          mode: 'cors',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        },
      },
    ]);
  });

  it('answers with an empty body when there is none', async () => {
    const { net } = setup(() => new Response(null, { status: 204 }));
    expect((await net.fetch(URL_A, { method: 'DELETE' })).body.size).toBe(0);
  });

  it.each([
    `http://${HOST}/`,
    `https://${HOST}:8443/`,
    `https://user:pass@${HOST}/`,
    `https://${HOST}./`,
    `https://${HOST}.evil.example/`,
    `https://${HOST}@evil.example/`,
    `https://evil.example\\@${HOST}/`,
    'https://example.com/',
    'https://sub.api.example.com/',
    'data:text/plain,x',
  ])('refuses %s', async (url) => {
    const { net, requests } = setup();
    await expect(net.fetch(url)).rejects.toMatchObject(code('denied'));
    expect(requests).toEqual([]);
  });

  it.each([
    ['a relative address', '/rates', {}],
    ['another method', URL_A, { method: 'TRACE' }],
    ['a body on GET', URL_A, { body: 'x' }],
    ['a body of another type', URL_A, { method: 'POST', body: {} }],
    ['a header that is not text', URL_A, { headers: { a: 1 } }],
    ['a header with a line break', URL_A, { headers: { a: 'b\nc' } }],
    ['too many headers', URL_A, { headers: { a: 'x'.repeat(20_000) } }],
  ])('refuses %s', async (_name, url, options) => {
    const { net, requests } = setup();
    await expect(net.fetch(url, options as never)).rejects.toMatchObject(code('invalid'));
    expect(requests).toEqual([]);
  });

  it('allows nothing without hosts in the manifest', async () => {
    const { net, revoke } = setup();
    revoke();
    await expect(net.fetch(URL_A)).rejects.toMatchObject(code('denied'));
  });

  it('limits both bodies to 50 MB', async () => {
    const chunk = new Uint8Array(20 * 1024 * 1024);
    let cancelled = false;
    const endless = () =>
      new Response(
        new ReadableStream({
          pull: (controller) => controller.enqueue(chunk),
          cancel: () => void (cancelled = true),
        }),
      );
    const { net, requests } = setup(endless);
    await expect(net.fetch(URL_A)).rejects.toMatchObject(code('quota'));
    expect(cancelled).toBe(true);
    requests.length = 0;
    const body = new Blob([chunk, chunk, chunk]);
    await expect(net.fetch(URL_A, { method: 'PUT', body })).rejects.toMatchObject(code('quota'));
    expect(requests).toEqual([]);
  });

  it('tells no answer from a slow one, and hides the browser’s own text', async () => {
    const offline = setup(() => Promise.reject(new TypeError('secret')));
    const error = (await offline.net.fetch(URL_A).catch((e: unknown) => e)) as Error;
    expect(error).toMatchObject(code('network'));
    expect(error.message).not.toContain('secret');

    const hangs = ({ signal }: RequestInit) =>
      new Promise<Response>((_, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason as Error)),
      );
    const slow = setup(hangs, { timeoutMs: 10 });
    await expect(slow.net.fetch(URL_A)).rejects.toMatchObject(code('cancelled'));
  });

  it('runs 6 at once, holds 26, and checks the manifest again when a turn comes', async () => {
    const release: (() => void)[] = [];
    const { net, requests, revoke } = setup(
      () => new Promise((resolve) => release.push(() => resolve(new Response('ok')))),
    );
    const outcome = (run: Promise<unknown>) =>
      run.then(
        () => 'ok',
        (error: { code: string }) => error.code,
      );
    const all = Array.from({ length: 33 }, () => outcome(net.fetch(URL_A)));
    await turn();
    expect(requests).toHaveLength(6);
    expect(await all[32]).toBe('quota');
    revoke();
    release.forEach((go) => go());
    const results = await Promise.all(all);
    expect(results.filter((result) => result === 'ok')).toHaveLength(6);
    expect(results.filter((result) => result === 'denied')).toHaveLength(26);
    expect(requests).toHaveLength(6);
  });
});
