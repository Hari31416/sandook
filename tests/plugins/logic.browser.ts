// Actions and migrations in the worker.
import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chrome, hostPage, report, sleep } from './chrome.js';
import { appServer, pluginServer, type AppServer } from './servers.js';

let app: AppServer;
let author: Awaited<ReturnType<typeof pluginServer>>;
let browser: Awaited<ReturnType<typeof chrome>>;

beforeAll(async () => {
  app = await appServer();
  author = await pluginServer();
  browser = await chrome();
});

afterAll(async () => {
  await browser?.close();
  app?.close();
  author?.close();
});

const ACTIONS = `var sandookPlugin = {
  actions: {
    async echo(items, ctx) {
      ctx.progress(1, 2);
      await ctx.sdk.records.put("things", "from-action", { text: items[0].text });
      ctx.progress(2);
      return { items: [{ kind: "text", mime: "text/plain", text: items[0].text + "!" }], open: "/thing/1" };
    },
    async wait(items, ctx) {
      await ctx.sdk.records.put("report", "waiting", { value: true });
      await new Promise((resolve) => ctx.signal.addEventListener("abort", resolve));
      await ctx.sdk.records.put("report", "aborted", { value: true });
      return {};
    },
    async hang(items, ctx) {
      await ctx.sdk.records.put("report", "hanging", { value: true });
      for (;;);
    },
    async stale() { throw Object.assign(new Error("Old."), { name: "SdkError", code: "stale" }); },
    async crash() { throw new Error("secret detail"); },
    async ids() {
      const ids = Array.from({ length: 100 }, () => crypto.randomUUID());
      return { items: [{ kind: "text", mime: "text/plain", text: [typeof crypto.subtle, ...ids].join(" ") }] };
    },
    async junk() { return { items: [{ kind: "url", href: "x" }] }; },
  },
  migrations: {
    things: {
      2: (data) => ({ ...data, n: data.n * 2 }),
      3: () => { for (;;); },
    },
  },
};`;

const actions = ['echo', 'wait', 'hang', 'stale', 'crash', 'ids', 'junk', 'missing'].map((id) => ({
  id,
  title: id,
  accepts: ['text/plain'],
}));

async function installed(logic = ACTIONS) {
  const page = await hostPage(browser.context, app);
  const url = author.publish({ logic, manifest: { actions } });
  const key = await page.evaluate((u) => window.harness.install(u), url);
  const run = (action: string, timeout?: number) =>
    page.evaluate(
      ([k, a, t]) => window.harness.run(k as string, a as string, t as number),
      [key, action, timeout],
    );
  const migrate = (version: number, data: object[], timeout?: number) =>
    page.evaluate(
      ([k, v, d, t]) => window.harness.migrate(k as string, v as number, d as never[], t as number),
      [key, version, data, timeout] as const,
    );
  return { page, key, run, migrate };
}

/** No frame is left behind, so no worker is either. */
const frames = (page: Page) => page.locator('iframe').count();

describe.concurrent('actions', () => {
  it('can make IDs, which Chrome leaves out of a sandboxed worker', async () => {
    const { page, run } = await installed();
    const result = (await run('ids')) as { value: { items: { text: string }[] } };
    const [subtle, ...ids] = result.value.items[0]?.text.split(' ') ?? [];
    expect(new Set(ids).size).toBe(100);
    const version4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (const id of ids) expect(id).toMatch(version4);
    // The guide says so. If this changes, the guide and the worker's own version can go.
    expect(subtle).toBe('undefined');
    await page.close();
  });

  it('returns its result, reports progress and writes through its Sdk', async () => {
    const { page, key, run } = await installed();
    expect(await run('echo')).toEqual({
      value: { items: [{ kind: 'text', mime: 'text/plain', text: 'in!' }], open: '/thing/1' },
      progress: [[1, 2], [2]],
    });
    expect(await page.evaluate((k) => window.harness.records(k, 'things'), key)).toContainEqual({
      text: 'in',
    });
    expect(await frames(page)).toBe(0);
    await page.close();
  });

  it('hears an abort and is cancelled', async () => {
    const { page, key, run } = await installed();
    const running = run('wait');
    await report(page, key, 'waiting');
    await page.evaluate(() => window.harness.abort());
    expect(await running).toMatchObject({ code: 'cancelled' });
    expect(await frames(page)).toBe(0);
    await page.close();
  });

  it('keeps an SdkError code and hides everything else', async () => {
    const { page, run } = await installed();
    expect(await run('stale')).toMatchObject({ code: 'stale', message: 'Old.' });
    expect(await run('crash')).toMatchObject({
      code: 'internal',
      message: 'Something went wrong.',
    });
    expect(await run('junk')).toMatchObject({ code: 'invalid' });
    expect(await run('missing')).toMatchObject({ code: 'internal' });
    expect(await run('undeclared')).toMatchObject({ code: 'not-found' });
    await page.close();
  });

  it('fails when the code does not parse', async () => {
    const { page, run } = await installed('var sandookPlugin = {');
    expect(await run('echo')).toMatchObject({ code: 'internal' });
    await page.close();
  });

  it('is cancelled when the plugin is removed', async () => {
    const { page, key, run } = await installed();
    const running = run('wait');
    await report(page, key, 'waiting');
    await page.evaluate((k) => window.harness.remove(k), key);
    expect(await running).toMatchObject({ code: 'cancelled' });
    expect(await frames(page)).toBe(0);
    await page.close();
  });

  it('migrates records, and stops a migration that hangs', async () => {
    const { page, migrate } = await installed();
    expect(await migrate(2, [{ n: 1 }, { n: 2 }])).toEqual({ value: [{ n: 2 }, { n: 4 }] });
    expect(await migrate(3, [{ n: 1 }], 1500)).toMatchObject({ code: 'cancelled' });
    expect(await migrate(9, [{ n: 1 }])).toMatchObject({ code: 'internal' });
    expect(await frames(page)).toBe(0);
    await page.close();
  });
});

describe('a hung worker', () => {
  it('is killed, stops using the processor and never blocks the host', async () => {
    const session = await (browser.context.browser() as Browser).newBrowserCDPSession();
    /** Processor seconds used by the busiest renderer during one second. */
    const busiest = async () => {
      const times = async () => {
        const { processInfo } = await session.send('SystemInfo.getProcessInfo');
        return new Map(
          processInfo.filter((p) => p.type === 'renderer').map((p) => [p.id, p.cpuTime]),
        );
      };
      const before = await times();
      await sleep(1000);
      return Math.max(0, ...[...(await times())].map(([id, t]) => t - (before.get(id) ?? t)));
    };

    const { page, key, run } = await installed();
    await page.evaluate(() => (window.harness.gap = 0));
    const running = run('hang', 4000);
    await report(page, key, 'hanging');
    // The control for the measurement: while it runs, a core is busy.
    expect(await busiest()).toBeGreaterThan(0.5);
    expect(await running).toMatchObject({ code: 'cancelled' });
    await sleep(3000);
    expect(await busiest()).toBeLessThan(0.2);
    expect(await page.evaluate(() => window.harness.gap)).toBeLessThan(500);
    await page.close();
  });
});
