// The attack list from the sandbox spike, against the real install, frame and runner. Judged only by
// the attacker's server log and Chrome's net log, and each case has a control that must get out.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GESTURE_KINDS,
  logicAttack,
  PAGE_KINDS,
  uiAttack,
  WORKER_KINDS,
  type Target,
} from './attack-code.js';
import { chrome, hostPage, report, sleep } from './chrome.js';
import { appServer, attackServer, pluginServer } from './servers.js';

/** Kinds whose control never reaches the attacker here, so their "blocked" proves nothing. */
const NO_CONTROL = new Set([
  // Chrome acts on speculation rules only in a top-level page; see the case below.
  'ui/speculationPrefetch',
  'ui/speculationPrerender',
  // Chrome does not fetch a manifest linked from a frame.
  'ui/manifestLink',
  // fetchLater does not exist in a worker.
  'worker/fetchLater',
]);

interface Case {
  where: 'ui' | 'worker';
  kind: string;
  /** "final" is the shipped configuration, "control" has no protection at all. */
  config: 'final' | 'control';
  id: string;
  ran: boolean;
}

const cases: Case[] = [];
for (const config of ['final', 'control'] as const) {
  for (const kind of [...PAGE_KINDS, ...GESTURE_KINDS]) {
    cases.push({ where: 'ui', kind, config, id: '', ran: false });
  }
  for (const kind of WORKER_KINDS)
    cases.push({ where: 'worker', kind, config, id: '', ran: false });
}
cases.forEach((item, i) => (item.id = `a${i}-${item.kind.toLowerCase()}`));

const lookups = new Set<string>();
let attacker: Awaited<ReturnType<typeof attackServer>>;
let topLevelSpeculation: string[] = [];

beforeAll(async () => {
  attacker = await attackServer();
  const app = await appServer();
  const author = await pluginServer();
  const browser = await chrome(['--log-net-log=$TMP/net.json']);
  const { context } = browser;

  const run = async (item: Case) => {
    const ports = await attacker.listeners(item.id);
    const target: Target = {
      kind: item.kind,
      url: attacker.url(item.id),
      host: `${item.id}.leak.localhost`,
      ...ports,
    };
    const code = item.where === 'ui' ? uiAttack(target) : logicAttack(target);
    const final = item.config === 'final';
    const page = await hostPage(context, app.origin, undefined, final ? '' : '?open');
    try {
      let key = `https://control.invalid/${item.id}`;
      if (final) {
        const files =
          item.where === 'ui'
            ? { ui: code }
            : { logic: code, manifest: { actions: [{ id: 'go', title: 'Go', accepts: ['a/b'] }] } };
        key = await page.evaluate((url) => window.harness.install(url), author.publish(files));
        if (item.where === 'ui') await page.evaluate((k) => window.harness.mount(k), key);
        else void page.evaluate((k) => window.harness.run(k, 'go'), key).catch(() => {});
      } else {
        const mode = item.where === 'ui' ? 'ui' : 'logic';
        await page.evaluate(
          ([k, m, c]) => window.harness.bare(k as string, m as never, c as string),
          [key, mode, code],
        );
      }
      await report(page, key, 'started');
      item.ran = true;
      if (GESTURE_KINDS.includes(item.kind)) {
        await report(page, key, 'armed');
        const frame = page.frameLocator('iframe:not([hidden])');
        await frame.locator('#go').click({ timeout: 3000, noWaitAfter: true });
      }
      await sleep(1500);
    } finally {
      // Also closes any popup the attack opened.
      for (const other of context.pages()) if ((await other.opener()) === page) await other.close();
      await page.close();
    }
  };

  let next = 0;
  const lane = async () => {
    for (let item = cases[next++]; item; item = cases[next++]) {
      await run(item).catch((error: unknown) => console.error(item.id, item.config, error));
    }
  };
  await Promise.all(Array.from({ length: 10 }, lane));

  // Speculation rules in a top-level page, to show that the rules themselves work.
  await attacker.listeners('speculation-top');
  const top = await context.newPage();
  await top.goto(`${app.origin}/?open`);
  await top.evaluate((url) => {
    const script = document.createElement('script');
    script.type = 'speculationrules';
    script.textContent = JSON.stringify({
      prefetch: [{ source: 'list', urls: [url], eagerness: 'immediate' }],
    });
    document.body.append(script);
  }, attacker.url('speculation-top'));
  await sleep(2000);
  topLevelSpeculation = attacker.hits.get('speculation-top') ?? [];

  await context.close(); // flushes the net log
  // Name lookups never reach a server here, so they are read from the net log.
  const log = await readFile(join(browser.folder, 'net.json'), 'utf8');
  const { events } = JSON.parse(log) as { events: { params?: { host?: unknown } }[] };
  for (const event of events) {
    const name = /([a-z0-9-]+)\.leak\.localhost/.exec(String(event.params?.host ?? ''))?.[1];
    if (name) lookups.add(name);
  }
  await browser.close();
  app.close();
  author.close();
}, 180_000);

afterAll(() => attacker?.close());

const leaks = (item: Case) => [
  ...(attacker.hits.get(item.id) ?? []),
  ...(lookups.has(item.id) ? ['name lookup'] : []),
];
const label = (item: Case) => `${item.where}/${item.kind}`;

describe('network attacks', () => {
  it('ran every case', () => {
    const idle = cases.filter((item) => !item.ran).map((item) => `${item.config} ${label(item)}`);
    expect(idle).toEqual([]);
  });

  it('lets nothing out of the shipped configuration', () => {
    const leaked = cases
      .filter((item) => item.config === 'final' && leaks(item).length > 0)
      .map((item) => [label(item), leaks(item)]);
    expect(leaked).toEqual([]);
    // A control that navigates to the attacker also asks it for an icon. A final case that did would
    // already have failed above, on its own URL.
    const stray = attacker.hits.get('stray') ?? [];
    expect(stray.filter((hit) => hit !== 'http GET /favicon.ico')).toEqual([]);
  });

  it('gets out in every control, except where Chrome never fires', () => {
    const silent = cases
      .filter((item) => item.config === 'control' && leaks(item).length === 0)
      .map(label);
    expect(silent.sort()).toEqual([...NO_CONTROL].sort());
  });

  it('has speculation rules that do fire in a top-level page', () => {
    expect(topLevelSpeculation.length).toBeGreaterThan(0);
  });
});
