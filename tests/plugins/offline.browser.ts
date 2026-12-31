// With every server gone and Chrome restarted: plugins used before still run, as contained as online,
// and anything that cannot be shown to be contained does not run.
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GESTURE_KINDS, PAGE_KINDS, WORKER_KINDS, type Target } from './attack-code.js';
import { inLanes, lookedUp, pluginFor, setOff, type Attack } from './attack-run.js';
import { chrome, hostPage, report } from './chrome.js';
import { appServer, attackServer, pluginServer, type AppServer } from './servers.js';

const UI = `var sandookPlugin = { mount(root, sdk) {
  sdk.records.put("report", "out", { value: self.origin });
} };`;
const LOGIC = `var sandookPlugin = { actions: { async go(items) {
  return { items };
} } };`;

const cases: (Attack & { id: string; key: string; ran: boolean })[] = [
  ...[...PAGE_KINDS, ...GESTURE_KINDS].map((kind) => ({ where: 'ui' as const, kind })),
  ...WORKER_KINDS.map((kind) => ({ where: 'worker' as const, kind })),
].map((attack, i) => ({
  ...attack,
  id: `o${i}-${attack.kind.toLowerCase()}`,
  key: '',
  ran: false,
}));

type Keys = { used: string; logic: string; unused: string };

/** Uses a fresh profile while the servers are up, then takes them away and restarts Chrome. */
async function goOffline(app: AppServer, install: (page: Page) => Promise<void>, args: string[]) {
  const online = await chrome();
  const page = await hostPage(online.context, app, '?keep');
  await page.evaluate(() => window.harness.keepShell());
  await install(page);
  await online.close(true);
  app.close();
  return chrome(args, online.folder);
}

const open = (
  browser: Awaited<ReturnType<typeof chrome>>,
  app: AppServer,
  frameTimeoutMs?: number,
) => hostPage(browser.context, app, '?keep', frameTimeoutMs);

const mount = (page: Page, key: string) => page.evaluate((k) => window.harness.mount(k), key);

/** Installs the plugins these tests need, and uses one of them once unless told not to. */
async function installBasics(page: Page, use = true): Promise<Keys> {
  const author = await pluginServer();
  const actions = [{ id: 'go', title: 'Go', accepts: ['text/plain'] }];
  const install = (url: string) => page.evaluate((u) => window.harness.install(u), url);
  const keys = {
    used: await install(author.publish({ ui: UI })),
    logic: await install(author.publish({ logic: LOGIC, manifest: { actions } })),
    unused: await install(author.publish({ ui: UI })),
  };
  if (use) {
    await mount(page, keys.used);
    await report(page, keys.used, 'out');
  }
  author.close();
  return keys;
}

describe.concurrent('started offline', () => {
  let attacker: Awaited<ReturnType<typeof attackServer>>;
  let keys: Keys;
  const lookups = new Set<string>();
  let results: { used: unknown; unused: unknown; action: unknown; served: boolean };

  beforeAll(async () => {
    attacker = await attackServer();
    const app = await appServer();
    const browser = await goOffline(
      app,
      async (page) => {
        keys = await installBasics(page);
        const author = await pluginServer();
        for (const item of cases) {
          const ports = await attacker.listeners(item.id);
          const host = `${item.id}.leak.localhost`;
          const target: Target = { kind: item.kind, url: attacker.url(item.id), host, ...ports };
          const url = author.publish(pluginFor(item, target));
          item.key = await page.evaluate((u) => window.harness.install(u), url);
        }
        author.close();
      },
      ['--log-net-log=$TMP/net.json'],
    );

    const page = await open(browser, app);
    const served = await page.evaluate(
      (url) =>
        fetch(url, { cache: 'no-store' }).then(
          () => true,
          () => false,
        ),
      app.frameUrl,
    );
    await mount(page, keys.used);
    results = {
      served,
      used: await report(page, keys.used, 'out'),
      action: await page.evaluate((k) => window.harness.run(k, 'go'), keys.logic),
      // Never mounted while online, but it shares the frame that was.
      unused: (await mount(page, keys.unused), await report(page, keys.unused, 'out')),
    };
    // The attacker is still reachable: only the app's and the author's servers are gone.
    await page.evaluate(
      (url) => fetch(url, { mode: 'no-cors' }),
      (await attacker.listeners('control'), attacker.url('control')),
    );
    await page.close();

    await inLanes(cases, async (item) => {
      const own = await open(browser, app);
      try {
        await setOff(own, item, item.key);
        item.ran = true;
      } catch (error) {
        console.error(item.id, error);
      } finally {
        for (const other of browser.context.pages()) {
          if ((await other.opener()) === own) await other.close();
        }
        await own.close();
      }
    });

    await browser.context.close(); // flushes the net log
    for (const name of await lookedUp(join(browser.folder, 'net.json'))) lookups.add(name);
    await browser.close();
  }, 180_000);

  afterAll(() => attacker?.close());

  it('has no server to ask', () => {
    expect(results.served).toBe(false);
  });

  it('runs plugins, screen and actions alike, in the same sandbox', () => {
    expect(results.used).toBe('null');
    expect(results.unused).toBe('null');
    expect(results.action).toMatchObject({
      value: { items: [{ kind: 'text', mime: 'text/plain', text: 'in' }] },
    });
  });

  it('still lets nothing out', () => {
    expect(cases.filter((item) => !item.ran).map((item) => item.kind)).toEqual([]);
    const leaked = cases
      .map((item) => [
        `${item.where}/${item.kind}`,
        [...(attacker.hits.get(item.id) ?? []), ...(lookups.has(item.id) ? ['name lookup'] : [])],
      ])
      .filter(([, hits]) => (hits as string[]).length > 0);
    expect(leaked).toEqual([]);
    expect(attacker.hits.get('control')?.length).toBeGreaterThan(0);
  });
});

describe.concurrent('offline, without what it takes', () => {
  /**
   * Shorter than the 10 s a frame gets, since some of these wait for one that never comes. The case
   * with nothing spoiled has the same limit, so it fails if the limit is what refuses a plugin.
   */
  const FRAME_TIMEOUT_MS = 3000;

  /** What the host page finds offline after `spoil`, with a plugin that worked online. */
  async function offlineMount(spoil: (page: Page) => Promise<unknown>, use = true) {
    const app = await appServer();
    let keys: Keys | undefined;
    const browser = await goOffline(
      app,
      async (page) => void (keys = await installBasics(page, use)),
      [],
    );
    const page = await open(browser, app, FRAME_TIMEOUT_MS);
    await spoil(page);
    const { used } = keys as unknown as Keys;
    const outcome = await mount(page, used);
    const left = {
      outcome,
      frames: await page.locator('iframe').count(),
      ran: await page.evaluate((k) => window.harness.report(k, 'out'), used),
    };
    await browser.close();
    return left;
  }

  const refused = { outcome: { code: 'unsupported' }, frames: 0, ran: undefined };
  const clearCache = async (page: Page) => {
    const session = await page.context().newCDPSession(page);
    await session.send('Network.clearBrowserCache');
  };

  it('runs when nothing is spoiled', async () => {
    expect(await offlineMount(async () => {})).toMatchObject({ outcome: { value: undefined } });
  });

  it('refuses once the frame is gone from the HTTP cache', async () => {
    expect(await offlineMount(clearCache)).toMatchObject(refused);
  });

  it('refuses without a remembered proof', async () => {
    const forget = (page: Page) =>
      page.evaluate(() => localStorage.removeItem('sandook.containment'));
    expect(await offlineMount(forget)).toMatchObject(refused);
  });

  it('refuses a proof from another browser version', async () => {
    const age = (page: Page) =>
      page.evaluate(() => {
        const proof = localStorage.getItem('sandook.containment') ?? '';
        const older = proof.replace(/"version":"\d+/, '"version":"1');
        if (older === proof) throw new Error('no version in the proof');
        localStorage.setItem('sandook.containment', older);
      });
    expect(await offlineMount(age)).toMatchObject(refused);
  });

  it('refuses a plugin frame that was never used online', async () => {
    expect(await offlineMount(async () => {}, false)).toMatchObject(refused);
  });
});
