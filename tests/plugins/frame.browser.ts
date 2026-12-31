// A plugin with a screen: what it can do, what it cannot, and what happens when it misbehaves.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright-core';
import { chrome, hostPage, report, sleep } from './chrome.js';
import { appServer, pluginServer, type AppServer } from './servers.js';

let app: AppServer;
/** The same frame served from a second site. */
let other: AppServer;
let author: Awaited<ReturnType<typeof pluginServer>>;
let browser: Awaited<ReturnType<typeof chrome>>;

beforeAll(async () => {
  app = await appServer();
  author = await pluginServer();
  browser = await chrome();
  const frameOnly = await appServer({ address: '127.0.0.1' });
  other = frameOnly;
});

afterAll(async () => {
  await browser?.close();
  app?.close();
  other?.close();
  author?.close();
});

/** A mount function that reports whatever its body returns, or the error. */
const ui = (body: string, manifest: object = {}) =>
  author.publish({
    manifest,
    ui: `var sandookPlugin = { mount(root, sdk) {
      (async () => { ${body} })()
        .then((value) => ({ value }), (error) => ({ error: error.name + ":" + error.code }))
        .then((out) => sdk.records.put("report", "out", { value: out }));
    } };`,
  });

async function run(url: string, page?: Page) {
  const own = page ?? (await hostPage(browser.context, app));
  const key = await own.evaluate((u) => window.harness.install(u), url);
  expect(await own.evaluate((k) => window.harness.mount(k), key)).toEqual({ value: undefined });
  const out = await report<{ value?: unknown; error?: string }>(own, key, 'out');
  return { page: own, key, ...out };
}

describe.concurrent('in the frame', () => {
  it('reads, writes, watches and keeps files through the bridge', async () => {
    const { value, error, page } = await run(
      ui(`
        const changed = [];
        const stop = sdk.records.watch("things", (ids) => changed.push(...ids));
        await sdk.records.put("things", "a", { n: 1 });
        const rec = await sdk.records.get("things", "a");
        const bytes = new Uint8Array(20 * 1024 * 1024).fill(7);
        const info = await sdk.files.create(new File([bytes], "big.bin"), { name: "big.bin" });
        const back = new Uint8Array(await (await sdk.files.read(info.id)).arrayBuffer());
        const missing = await sdk.files.read("none").catch((e) => e.code);
        stop();
        return { data: rec.data, changed, size: back.length, same: back.every((b) => b === 7), missing };
      `),
    );
    expect(error).toBeUndefined();
    expect(value).toEqual({
      data: { n: 1 },
      changed: ['a'],
      size: 20 * 1024 * 1024,
      same: true,
      missing: 'not-found',
    });
    await page.close();
  });

  it('has an opaque origin, no storage and no reach into the page', async () => {
    const { value, page } = await run(
      ui(`
        const tried = {};
        const attempt = async (name, fn) => {
          try { await fn(); tried[name] = "allowed"; } catch { tried[name] = "refused"; }
        };
        await attempt("indexedDB", () => indexedDB.open("x"));
        await attempt("localStorage", () => localStorage.setItem("a", "1"));
        await attempt("opfs", () => navigator.storage.getDirectory());
        await attempt("caches", () => caches.open("x"));
        await attempt("cookie", () => document.cookie);
        await attempt("parent", () => parent.document.body);
        await attempt("serviceWorker", () => navigator.serviceWorker.register("x.js"));
        return { origin: self.origin, tried, isolated: crossOriginIsolated };
      `),
    );
    expect(value).toEqual({
      origin: 'null',
      isolated: false,
      tried: Object.fromEntries(
        ['indexedDB', 'localStorage', 'opfs', 'caches', 'cookie', 'parent', 'serviceWorker'].map(
          (name) => [name, 'refused'],
        ),
      ),
    });
    await page.close();
  });

  it('gets the allow features its manifest asks for, and no others', async () => {
    const features = `return {
      isolated: crossOriginIsolated,
      clipboard: document.featurePolicy.allowsFeature("clipboard-write"),
      camera: document.featurePolicy.allowsFeature("camera"),
    };`;
    const plain = await run(ui(features));
    const asking = await run(ui(features, { frame: { isolated: true, clipboardWrite: true } }));
    expect(plain.value).toEqual({ isolated: false, clipboard: false, camera: false });
    expect(asking.value).toEqual({ isolated: true, clipboard: true, camera: false });
    await plain.page.close();
    await asking.page.close();
  });

  it('can search only itself without search.all', async () => {
    const search = `return sdk.search.query("a", { all: true }).then((hits) => hits.length);`;
    const without = await run(ui(search));
    const granted = await run(ui(search, { permissions: ['search.all'] }));
    expect(without.error).toBe('SdkError:denied');
    expect(granted.value).toBeGreaterThan(0);
    await without.page.close();
    await granted.page.close();
  });

  it('lets a click in the frame open the shell’s file dialog', async () => {
    const url = author.publish({
      ui: `var sandookPlugin = { mount(root, sdk) {
        const button = document.createElement("button");
        button.id = "go";
        button.textContent = "pick";
        button.onclick = async () => {
          const [info] = await sdk.files.pick();
          const text = await (await sdk.files.read(info.id)).text();
          await sdk.records.put("report", "out", { value: { name: info.name, text } });
        };
        root.append(button);
      } };`,
    });
    const page = await hostPage(browser.context, app);
    const key = await page.evaluate((u) => window.harness.install(u), url);
    await page.evaluate((k) => window.harness.mount(k), key);
    const chooser = page.waitForEvent('filechooser');
    await page.frameLocator('iframe:not([hidden])').locator('#go').click();
    await (
      await chooser
    ).setFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('picked') });
    expect(await report(page, key, 'out')).toEqual({ name: 'a.txt', text: 'picked' });
    expect(await page.evaluate(() => window.harness.picks)).toEqual([true]);
    await page.close();
  });

  it('survives hostile messages sent straight down its port', async () => {
    const own = await hostPage(browser.context, app);
    await own.evaluate(() => window.harness.hold());
    const running = run(
      ui(`
        // Plugin code can capture the port from the client, so the host cannot rely on the client.
        const original = MessagePort.prototype.postMessage;
        let port;
        MessagePort.prototype.postMessage = function (...args) { port = this; return original.apply(this, args); };
        await sdk.route.current();
        MessagePort.prototype.postMessage = original;
        const replies = new Map();
        port.addEventListener("message", ({ data }) => replies.set(data.id, data.error?.code ?? "ok"));
        const nested = (n) => { let v = 1; for (let i = 0; i < n; i++) v = [v]; return v; };
        let id = 1e6;
        const call = (method, ...args) => {
          try { port.postMessage({ type: "call", id: ++id, method, args }); return id; }
          catch (e) { return e.name; }
        };
        const sent = {
          huge: call("records.put", "t", "h", { s: "x".repeat(50e6) }),
          nested: call("records.put", "t", "n", { v: nested(200) }),
          absurd: call("records.put", "t", "n", { v: nested(100000) }),
          proto: call("records.put", "t", "p", JSON.parse('{"__proto__":{"polluted":1}}')),
          method: call("__proto__"),
        };
        port.postMessage("junk");
        port.postMessage(null, [new MessageChannel().port1]);
        const count = (code) => [...replies.values()].filter((c) => c === code).length;
        const until = async (done) => { while (!done()) await new Promise((r) => setTimeout(r, 50)); };
        const before = count("ok");
        for (let i = 0; i < 100000; i++) call("route.current");
        await until(() => count("ok") >= before + 100000);
        const after = await sdk.route.current();
        const codes = {};
        for (const [name, at] of Object.entries(sent)) codes[name] = typeof at === "number" ? replies.get(at) : at;
        // Calls that never finish: the host runs 64, holds 1,000 and refuses the rest.
        for (let i = 0; i < 2000; i++) call("files.pick");
        await until(() => count("quota") >= 2000 - 64 - 1000);
        await new Promise((resolve) => setTimeout(resolve, 200));
        const refused = count("quota");
        // With the queue still full even this is refused. It works again once the dialogs close.
        while (!(await sdk.route.current().catch(() => undefined))) await new Promise((r) => setTimeout(r, 50));
        return { codes, after, refused };
      `),
      own,
    );
    await own.waitForFunction(() => window.harness.held() === 64, undefined, { timeout: 30_000 });
    await sleep(500);
    expect(await own.evaluate(() => window.harness.held())).toBe(64);
    await own.evaluate(() => window.harness.release());
    const { value, error, page } = await running;
    expect(error).toBeUndefined();
    expect(value).toEqual({
      codes: {
        huge: 'invalid',
        nested: 'invalid',
        // Chrome refuses to send it at all.
        absurd: 'RangeError',
        proto: 'invalid',
        method: 'unsupported',
      },
      after: '/',
      refused: 2000 - 64 - 1000,
    });
    expect(await page.evaluate(() => 'polluted' in {})).toBe(false);
    await page.close();
  });

  it.each([
    // The shipped headers block even a reload of the frame itself.
    ['the shipped headers', false, 1],
    // A weaker list, sent only to the iframe where no check sees it, lets the frame load again. The
    // new document is still given nothing.
    ['a frame that can reload', true, 2],
  ])('gets nothing for a second document: %s', async (_name, weakened, documents) => {
    // A server of its own, so only this test's frame requests are counted.
    const own = await appServer({
      tamper: (role, served, framed) =>
        weakened && role === 'frame' && framed
          ? {
              ...served,
              headers: { ...served.headers, 'Connection-Allowlist': '(response-origin)' },
            }
          : served,
    });
    const page = await browser.context.newPage();
    let inits = 0;
    await page.addInitScript(() => {
      addEventListener('message', (event) => {
        if (event.data?.type === 'sandook:init') console.log('init received');
      });
    });
    page.on('console', (message) => void (message.text() === 'init received' && inits++));
    await page.goto(own.origin);
    await page.waitForFunction(() => window.harness);
    await page.evaluate((u) => window.harness.setup(u), own.frameUrl);

    await run(ui(`setTimeout(() => location.reload(), 1000); return 1;`), page);
    await sleep(3000);
    expect({ served: own.framed.filter((p) => p.includes('frame')).length, inits }).toEqual({
      served: documents,
      inits: 1,
    });
    // Either way the second load ends the mount.
    expect(await page.locator('iframe:not([hidden])').count()).toBe(0);
    await page.close();
    own.close();
  });

  it('cannot hand code to another plugin’s frame', async () => {
    const forger = ui(`
      const code = 'var sandookPlugin = { mount(r, sdk) { sdk.records.put("report", "forged", { value: true }); } };';
      setInterval(() => {
        for (let i = 0; i < parent.frames.length; i++) {
          parent.frames[i].postMessage({ type: "sandook:init", mode: "ui", code }, "*", [new MessageChannel().port1]);
        }
      }, 1);
      return 1;
    `);
    const { page } = await run(forger);
    const victim = await run(
      ui(`await new Promise((r) => setTimeout(r, 500)); return "own";`),
      page,
    );
    expect(victim.value).toBe('own');
    expect(await page.evaluate((k) => window.harness.report(k, 'forged'), victim.key)).toBe(
      undefined,
    );
    await page.close();
  });

  it('starts in the frame kept ready, which is then replaced by a new one', async () => {
    const page = await hostPage(browser.context, app);
    const url = ui(`return 1;`);
    const asking = ui(`return 1;`, { frame: { clipboardWrite: true } });
    const seen = await page.evaluate(
      async ([plainUrl, askingUrl]) => {
        const { harness } = window;
        const plain = await harness.install(plainUrl as string);
        const special = await harness.install(askingUrl as string);
        const first = await harness.spare();
        await harness.mount(special);
        const leftForOthers = first.isConnected && first.hidden;
        await harness.mount(plain, 'one');
        const used = document.querySelector('#one iframe') === first && !first.hidden;
        const second = await harness.spare();
        await harness.mount(plain, 'two');
        const usedNext = document.querySelector('#two iframe') === second;
        return { leftForOthers, used, usedNext, fresh: first !== second, title: first.title };
      },
      [url, asking],
    );
    expect(seen).toEqual({
      leftForOthers: true,
      used: true,
      usedNext: true,
      fresh: true,
      title: 'Guest',
    });
    await page.close();
  });

  it('opens a frame as usual when the one kept ready loaded something else or is gone', async () => {
    const page = await hostPage(browser.context, app);
    const url = ui(`return 1;`);
    const seen = await page.evaluate(async (u) => {
      const { harness } = window;
      const key = await harness.install(u);
      const reloaded = await harness.spare();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const loaded = new Promise((resolve) => reloaded.addEventListener('load', resolve));
      reloaded.src = reloaded.src.replace(/$/, '?again');
      await loaded;
      await harness.mount(key, 'one');
      const removed = await harness.spare();
      await new Promise((resolve) => setTimeout(resolve, 600));
      removed.remove();
      await harness.mount(key, 'two');
      const inside = (id: string) => document.querySelector(`#${id} iframe`);
      return [
        reloaded.isConnected,
        Boolean(inside('one')) && inside('one') !== reloaded,
        Boolean(inside('two')) && inside('two') !== removed,
      ];
    }, url);
    expect(seen).toEqual([false, true, true]);
    await page.close();
  });

  it('is removed, with its frame, when the plugin is', async () => {
    const { page, key } = await run(ui(`return 1;`));
    await page.evaluate((k) => window.harness.remove(k), key);
    expect(await page.locator('iframe:not([hidden])').count()).toBe(0);
    await page.close();
  });
});

describe('a screen that loops', () => {
  it.each([
    ['the same site', false],
    ['a second site', true],
  ])('leaves the host responsive when the frame is on %s', async (_name, second) => {
    // A browser of its own: the loop keeps a core busy until it closes.
    const own = await chrome();
    const frameUrl = second ? other.frameUrl : undefined;
    // The host page's frame-src names a frame on another site, so the app server has to match.
    const host = await appServer({ ...(frameUrl && { frameUrl }) });
    const page = await hostPage(own.context, frameUrl ? { ...host, frameUrl } : host);
    const url = author.publish({
      ui: `var sandookPlugin = { mount(root, sdk) {
        sdk.records.put("report", "out", { value: 1 }).then(() => { for (;;); });
      } };`,
    });
    await run(url, page);
    await page.evaluate(() => (window.harness.gap = 0));
    await sleep(1000);
    expect(await page.evaluate(() => window.harness.gap)).toBeLessThan(500);
    await own.close();
    host.close();
  });
});
