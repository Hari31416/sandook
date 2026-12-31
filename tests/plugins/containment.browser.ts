// The checks that run before any plugin does, including against a server that gets it wrong.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRAME_CSP } from '../../packages/core/src/plugins/headers.js';
import { chrome, hostPage, report } from './chrome.js';
import { appServer, pluginServer, type AppServer, type Page, type Role } from './servers.js';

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

/** Changes one header of one document. Undefined removes it. */
const header =
  (wanted: Role, name: string, value?: string) =>
  (role: Role, page: Page): Page => {
    if (role !== wanted) return page;
    const others = Object.entries(page.headers).filter(([known]) => known !== name);
    const headers = Object.fromEntries(value === undefined ? others : [...others, [name, value]]);
    return { ...page, headers };
  };

const REPORTS = `var sandookPlugin = { mount(r, sdk) { sdk.records.put("report", "out", { value: 1 }); } };`;

/** Mounts a plugin that reports as soon as it runs, and says how that went. */
async function attempt(app: AppServer, page?: import('playwright-core').Page) {
  const own = page ?? (await hostPage(browser.context, app));
  const key = await own.evaluate((u) => window.harness.install(u), author.publish({ ui: REPORTS }));
  const outcome = await own.evaluate((k) => window.harness.mount(k), key);
  return { page: own, key, outcome };
}

type Tamper = Parameters<typeof appServer>[0] extends infer O
  ? O extends { tamper?: infer T }
    ? NonNullable<T>
    : never
  : never;

const WEAK_CSP = FRAME_CSP.replace('connect-src blob: data:', 'connect-src *');

/** What the host's own checks catch, before any iframe is pointed at the frame. */
const refusedEarly: Record<string, [expected: string, tamper: Tamper]> = {
  'the frame has no Connection-Allowlist': [
    'wrong-headers',
    header('frame', 'Connection-Allowlist'),
  ],
  'the frame’s Connection-Allowlist is weakened': [
    'wrong-headers',
    header('frame', 'Connection-Allowlist', '(response-origin)'),
  ],
  'the frame allows WebRTC': [
    'wrong-headers',
    header('frame', 'Connection-Allowlist', '();webrtc=allow'),
  ],
  'the frame has no CSP': ['wrong-headers', header('frame', 'Content-Security-Policy')],
  'the frame’s CSP is weakened': [
    'wrong-headers',
    header('frame', 'Content-Security-Policy', WEAK_CSP),
  ],
  // What a browser that ignores the header looks like.
  'the header is ignored': ['not-enforced', header('probe', 'Connection-Allowlist')],
  // Without CORP the request fails under COEP even with nothing blocking it.
  'the control request fails too': [
    'inconclusive',
    header('target', 'Cross-Origin-Resource-Policy'),
  ],
  'a probe is missing': ['inconclusive', (role, page) => (role === 'probe' ? undefined : page)],
};

/** The host's fetch sees good headers here. The iframe gets bad ones, and has to notice itself. */
const onlyInTheIframe = (change: (role: Role, page: Page) => Page): Tamper => {
  return (role, page, framed) => (framed ? change(role, page) : page);
};
const refusedByTheFrame: Record<string, Tamper> = {
  'without Connection-Allowlist': onlyInTheIframe(header('frame', 'Connection-Allowlist')),
  'with WebRTC allowed': onlyInTheIframe(
    header('frame', 'Connection-Allowlist', '();webrtc=allow'),
  ),
  'without CSP': onlyInTheIframe(header('frame', 'Content-Security-Policy')),
  'with a weakened CSP': onlyInTheIframe(header('frame', 'Content-Security-Policy', WEAK_CSP)),
};

describe.concurrent('containment check', () => {
  it('passes here, with the control request as the only one to arrive', async () => {
    const app = await appServer();
    const { page, key } = await attempt(app);
    await page.evaluate((k) => window.harness.mount(k, 'two'), key);
    await report(page, key, 'out');
    const asked = (part: string) => app.framed.filter((path) => path.includes(part)).length;
    // Two mounts, one check. The frame itself is cached after the first.
    expect(asked('probe-control')).toBe(1);
    expect(asked('probe')).toBe(2);
    expect(app.requests.filter((r) => r.startsWith('/sandook-probe-target'))).toHaveLength(1);
    await page.close();
    app.close();
  });

  it.each(Object.entries(refusedEarly))(
    'runs nothing when %s',
    async (_name, [expected, tamper]) => {
      const app = await appServer({ tamper });
      const page = await hostPage(browser.context, app);
      expect(await page.evaluate((u) => window.harness.probe(u, 3000), app.frameUrl)).toBe(
        expected,
      );
      const { outcome } = await attempt(app, page);
      expect(outcome).toMatchObject({ code: 'unsupported' });
      expect(app.framed.filter((path) => path.includes('frame'))).toEqual([]);
      await page.close();
      app.close();
    },
  );

  it.each(Object.entries(refusedByTheFrame))(
    'gives no code to a frame that arrives %s',
    async (_name, tamper) => {
      const app = await appServer({ tamper });
      const { page, key, outcome } = await attempt(app);
      expect(outcome).toMatchObject({
        code: 'unsupported',
        message: 'The plugin frame arrived without its protection.',
      });
      expect(await page.locator('iframe').count()).toBe(0);
      expect(await page.evaluate((k) => window.harness.report(k, 'out'), key)).toBeUndefined();
      await page.close();
      app.close();
    },
  );

  // The limit of both checks, written down as a test: nothing inside the frame can read the list.
  it('cannot see a weaker list that only the iframe is sent', async () => {
    const app = await appServer({
      tamper: onlyInTheIframe(header('frame', 'Connection-Allowlist', '(response-origin)')),
    });
    const { page, key, outcome } = await attempt(app);
    expect(outcome).toEqual({ value: undefined });
    await report(page, key, 'out');
    await page.close();
    app.close();
  });

  it('never lets a remembered proof overrule a browser that lets the request through', async () => {
    let ignored = false;
    const app = await appServer({
      tamper: (role, page) =>
        ignored ? header('probe', 'Connection-Allowlist')(role, page) : page,
    });
    // A context of its own, because clearing the cache and reading the proof are per profile.
    const own = await chrome();
    const page = await hostPage(own.context, app);
    const url = author.publish({ ui: REPORTS });
    const key = await page.evaluate((u) => window.harness.install(u), url);
    await page.evaluate((k) => window.harness.mount(k), key);
    const proof = () => page.evaluate(() => localStorage.getItem('sandook.containment'));
    expect(await proof()).not.toBeNull();

    ignored = true;
    const session = await own.context.newCDPSession(page);
    await session.send('Network.clearBrowserCache');
    const again = await hostPage(own.context, app);
    const { outcome } = await attempt(app, again);
    expect(outcome).toMatchObject({ code: 'unsupported' });
    expect(await proof()).toBeNull();
    await own.close();
    app.close();
  });
});
