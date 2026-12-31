// The check that runs before any plugin does, including against a server that gets it wrong.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chrome, hostPage, report } from './chrome.js';
import { appServer, pluginServer, type Page } from './servers.js';

let author: Awaited<ReturnType<typeof pluginServer>>;
let browser: Awaited<ReturnType<typeof chrome>>;

beforeAll(async () => {
  author = await pluginServer();
  browser = await chrome();
});

afterAll(async () => {
  await browser?.close();
  author?.close();
});

type Tamper = (path: string, page: Page) => Page | undefined;

/** A server that sends the probes' answers to the wrong place. */
const broken: Record<string, [expected: string, tamper: Tamper]> = {
  // What a browser that ignores the header looks like.
  'the header is ignored': [
    'not-enforced',
    (path, page) => {
      if (path !== '/sandook-probe.html') return page;
      const headers = { ...page.headers };
      delete headers['Connection-Allowlist'];
      return { ...page, headers };
    },
  ],
  // Without CORP the request fails under COEP even with nothing blocking it.
  'the control request fails too': [
    'inconclusive',
    (path, page) =>
      path === '/sandook-probe-target'
        ? { ...page, headers: { 'Content-Type': 'text/plain' } }
        : page,
  ],
  'a probe is missing': [
    'inconclusive',
    (path, page) => (path === '/sandook-probe.html' ? undefined : page),
  ],
};

describe.concurrent('containment check', () => {
  it('passes here, with the control request as the only one to arrive', async () => {
    const app = await appServer();
    const page = await hostPage(browser.context, app.origin);
    const url = author.publish({
      ui: `var sandookPlugin = { mount(r, sdk) { sdk.records.put("report", "out", { value: 1 }); } };`,
    });
    const key = await page.evaluate((u) => window.harness.install(u), url);
    await page.evaluate((k) => window.harness.mount(k, 'one'), key);
    await page.evaluate((k) => window.harness.mount(k, 'two'), key);
    await report(page, key, 'out');
    const asked = (path: string) => app.requests.filter((r) => r.startsWith(path)).length;
    // Two mounts, one check.
    expect(asked('/sandook-probe.html')).toBe(1);
    expect(asked('/sandook-probe-target')).toBe(1);
    expect(asked('/frame.html')).toBe(2);
    await page.close();
    app.close();
  });

  it.each(Object.entries(broken))('runs nothing when %s', async (_name, [expected, tamper]) => {
    const app = await appServer({ tamper });
    const page = await hostPage(browser.context, app.origin);
    const frameUrl = `${app.origin}/frame.html`;
    expect(await page.evaluate((u) => window.harness.probe(u, 3000), frameUrl)).toBe(expected);

    const url = author.publish({ ui: 'var sandookPlugin = { mount() {} };' });
    const key = await page.evaluate((u) => window.harness.install(u), url);
    expect(await page.evaluate((k) => window.harness.mount(k), key)).toMatchObject({
      code: 'unsupported',
    });
    expect(app.requests).not.toContain('/frame.html');
    await page.close();
    app.close();
  });
});
