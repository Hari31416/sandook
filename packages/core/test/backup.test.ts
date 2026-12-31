// `Core['backup']`: the format, preview and restore.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it, vi } from 'vitest';
import {
  CHUNK,
  HEADER,
  ITERATIONS,
  KDF as REAL_KDF,
  MAX_ITERATIONS,
} from '../src/backup/format.js';
import { decrypter, encrypter, newKeys, openKeys, plainSize } from '../src/backup/format.js';
import type { Bytes } from '../src/files/content.js';
import { MAX_AHEAD_MS } from '../src/clock.js';
import { APP, collection, data, defaults, NOW, openStore, registration, send } from './helpers.js';
import { device, KDF, openTab, text, type Tab } from './files-helpers.js';

const PASS = 'correct horse';
const PLUGIN = 'https://plugins.example.com/x/manifest.json';
const code = (value: string) => ({ name: 'SdkError', code: value });

const manifest = {
  manifest: 1 as const,
  id: 'sample-plugin',
  name: 'Sample plugin',
  version: '1.0.0',
  sdk: 1 as const,
  entry: { ui: 'ui.js' },
};
async function addPlugin(tab: Tab, key = PLUGIN, source = 'export {}') {
  const ui = new TextEncoder().encode(source);
  await tab.on.plugins.save(
    { key, manifest, grants: [], hashes: { ui: bytesToHex(sha256(ui)) } },
    { ui },
  );
}

/** A device with one of everything. */
async function populated() {
  const tab = await openTab();
  const { store, files } = tab;
  await store.register(APP, {
    name: 'Sample',
    collections: { ...defaults(), view: collection('latest', { sync: false }) },
  });
  const records = store.records(APP);
  await records.put('plain', '1', data('plain'));
  await records.put('plain', 'gone', data('gone'));
  await records.delete('plain', 'gone');
  await records.put('view', 'last', data('local only'));
  await records.put('both', 'c', data('mine'));
  const other = await openStore();
  await other.records(APP).put('both', 'c', data('theirs'));
  await send(other, store);
  // A clock too far ahead (held), and records of another version for an app not installed.
  const ahead = await openStore({ time: { now: NOW + 3 * MAX_AHEAD_MS } });
  await ahead.records(APP).put('plain', 'future', data('future'));
  await send(ahead, store);
  for (const version of [1, 2]) {
    const source = await openStore({ register: false });
    await source.register('elsewhere', {
      name: 'Elsewhere',
      collections: { plain: collection('latest', { version }) },
    });
    await source.records('elsewhere').put('plain', '1', data(`v${version}`));
    await send(source, store);
  }
  const file = await files.bound(APP).create(text('file content'), { name: 'a.txt' });
  const big = await files.core.add(new File([new Uint8Array(CHUNK + 5).fill(7)], 'big.bin'));
  await addPlugin(tab);
  return { tab, file, big };
}

const states = async (tab: Tab) =>
  (await tab.store.exportStates()).map((state) => JSON.stringify(state)).sort();

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

async function restore(tab: Tab, file: Blob, mode: 'merge' | 'replace') {
  const preview = await tab.backup.preview(file, PASS, mode);
  await tab.backup.restore(preview.id);
  return preview;
}

describe('round trip', () => {
  it('brings back everything on a new device', async () => {
    const { tab, file, big } = await populated();
    const backup = await tab.backup.export(PASS);
    const fresh = await openTab();
    await fresh.store.register(APP, {
      name: 'Sample',
      collections: { ...defaults(), view: collection('latest', { sync: false }) },
    });
    await restore(fresh, backup, 'merge');

    expect(await states(fresh)).toEqual(await states(tab));
    expect(await fresh.store.conflicts()).toHaveLength(1);
    expect(await fresh.store.held()).toMatchObject([{ reason: { kind: 'clock-ahead' } }]);
    expect((await fresh.files.bound(APP).read(file.id)).size).toBe(12);
    expect((await fresh.files.core.read(big.id)).size).toBe(CHUNK + 5);
    expect((await fresh.on.plugins.list()).map((plugin) => plugin.key)).toEqual([PLUGIN]);
    expect(await fresh.on.plugins.files(PLUGIN)).toEqual(await tab.on.plugins.files(PLUGIN));
    expect(await fresh.store.deviceId()).not.toBe(await tab.store.deviceId());
  });

  it("is encrypted, and leaves out core's own settings", async () => {
    const { tab } = await populated();
    await tab.store.db.meta.put({ key: 'api-key', value: 'sk-secret' });
    const backup = await tab.backup.export(PASS);
    const raw = new TextDecoder().decode(await bytesOf(backup));
    expect(raw).not.toContain('plain');
    const source = decrypter(backup, await openKeys(backup, PASS, KDF));
    const plain = new TextDecoder().decode(await source.read(plainSize(backup)));
    expect(plain).toContain('file content');
    expect(plain).not.toContain('sk-secret');
    expect(plain).not.toContain('api-key');
  });
});

describe('preview', () => {
  it('counts what a merge and a replace would do, and changes nothing', async () => {
    const { tab } = await populated();
    const backup = await tab.backup.export(PASS);
    const target = await openTab();
    const records = target.store.records(APP);
    await records.put('plain', '1', data('different'));
    await records.put('plain', 'local', data('only here'));
    await target.files.core.add(text('local file'));
    const before = await states(target);

    const merge = await target.backup.preview(backup, PASS, 'merge');
    const mine = (apps: typeof merge.apps) => apps.find((app) => app.app === APP);
    expect(mine(merge.apps)).toMatchObject({
      name: 'Sample',
      installed: true,
      removed: 0,
      held: 1,
    });
    expect(merge.apps.find((app) => app.app === 'elsewhere')).toMatchObject({
      installed: false,
      added: 1,
    });
    expect(merge.apps.find((app) => app.app === PLUGIN)).toMatchObject({ name: 'Sample plugin' });
    expect(merge.files).toEqual({ added: 2, bytes: CHUNK + 17 });

    const replace = await target.backup.preview(backup, PASS, 'replace');
    // "plain 1" differs and "plain local" goes. The collections not declared here are added.
    expect(mine(replace.apps)).toMatchObject({
      added: 2,
      changed: 1,
      removed: 1,
      conflicts: 1,
      held: 1,
    });
    expect(replace.files).toEqual({ added: 2, bytes: CHUNK + 17 });
    expect(await states(target)).toEqual(before);
    expect(target.on.disk.directories.get('tmp')?.files.size ?? 0).toBe(0);
    expect((await target.content.list()).length).toBe(1);
  });

  it('expires and can be discarded', async () => {
    const tab = await openTab();
    const backup = await tab.backup.export(PASS);
    const first = await tab.backup.preview(backup, PASS, 'merge');
    await tab.backup.discard(first.id);
    await expect(tab.backup.restore(first.id)).rejects.toMatchObject(code('not-found'));
    const second = await tab.backup.preview(backup, PASS, 'merge');
    tab.on.time.now += 31 * 60_000;
    await expect(tab.backup.restore(second.id)).rejects.toMatchObject(code('not-found'));
  });

  it('keeps only the latest export file', async () => {
    const tab = await openTab();
    await tab.backup.export(PASS);
    await Promise.all([tab.backup.export(PASS), tab.backup.export(PASS)]);
    await tab.backup.export(PASS);
    expect(tab.on.disk.directories.get('tmp')?.files.size).toBeLessThanOrEqual(2);
  });
});

describe('restore', () => {
  it('replace wipes first and takes a new device ID', async () => {
    const { tab } = await populated();
    const backup = await tab.backup.export(PASS);
    const target = await openTab();
    await target.store.records(APP).put('plain', 'local', data('only here'));
    const local = await target.files.core.add(text('local file'));
    await addPlugin(target, 'https://other.example.com/manifest.json');
    const id = await target.store.deviceId();
    await restore(target, backup, 'replace');
    expect(await target.store.records(APP).get('plain', 'local')).toBeUndefined();
    await expect(target.files.core.read(local.id)).rejects.toMatchObject(code('not-found'));
    expect(await target.content.list()).toHaveLength(2);
    expect((await target.on.plugins.list()).map((plugin) => plugin.key)).toEqual([PLUGIN]);
    expect(await target.store.deviceId()).not.toBe(id);
  });

  it('merge keeps what is here, including installed plugins', async () => {
    const { tab } = await populated();
    const backup = await tab.backup.export(PASS);
    const target = await openTab();
    await target.store.records(APP).put('plain', 'local', data('only here'));
    await addPlugin(target, PLUGIN, 'export const newer = 1');
    const code = await target.on.plugins.files(PLUGIN);
    const id = await target.store.deviceId();
    await restore(target, backup, 'merge');
    expect(await target.store.records(APP).get('plain', 'local')).toBeDefined();
    expect(await target.on.plugins.files(PLUGIN)).toEqual(code);
    expect(await target.store.deviceId()).toBe(id);
  });

  const failures: [string, (tab: Tab) => void][] = [
    [
      'while storing the first file',
      (tab) => vi.spyOn(tab.content, 'stage').mockRejectedValueOnce(new Error('tab closed')),
    ],
    [
      'between two files',
      (tab) => {
        const stage = tab.content.stage.bind(tab.content);
        vi.spyOn(tab.content, 'stage')
          .mockImplementationOnce(stage)
          .mockRejectedValueOnce(new Error('tab closed'));
      },
    ],
    [
      'inside the record transaction',
      (tab) => {
        let written = 0;
        tab.store.db.records.hook('creating', () => {
          if (++written === 3) throw new Error('tab closed');
        });
      },
    ],
    [
      'before the plugins are saved',
      (tab) => vi.spyOn(tab.on.plugins, 'save').mockRejectedValue(new Error('tab closed')),
    ],
  ];

  it.each(failures)('loses nothing when a replace stops %s', async (stage, interrupt) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { tab } = await populated();
    const backup = await tab.backup.export(PASS);
    const target = await openTab();
    await target.store.records(APP).put('plain', 'local', data('only here'));
    const local = await target.files.core.add(text('local file'));
    const before = await states(target);
    const id = await target.store.deviceId();

    const preview = await target.backup.preview(backup, PASS, 'replace');
    interrupt(target);
    await expect(target.backup.restore(preview.id)).rejects.toMatchObject(code('internal'));
    vi.restoreAllMocks();

    // A new tab, as after a crash.
    const again = await openTab(target.on);
    await again.files.collectGarbage();
    if (stage === 'before the plugins are saved') {
      // The records are complete, and only the plugin is missing.
      expect(await states(again)).toEqual(await states(tab));
    } else {
      expect(await states(again)).toEqual(before);
      expect(await again.store.deviceId()).toBe(id);
      expect(await (await again.files.core.read(local.id)).text()).toBe('local file');
      expect(await again.content.list()).toHaveLength(1);
    }
    // Restoring again finishes the job.
    await restore(again, backup, 'replace');
    expect(await states(again)).toEqual(await states(tab));
    expect(await again.on.plugins.list()).toHaveLength(1);
  });
});

/** Writes a backup from hand-made entries, to reach what an honest export never writes. */
async function crafted(entries: unknown[], raw: number[] = []) {
  const keys = await newKeys(PASS, KDF);
  const parts: Bytes[] = [];
  const out = encrypter(keys, async (bytes) => void parts.push(bytes.slice()));
  for (const entry of entries) {
    const json = new TextEncoder().encode(JSON.stringify(entry));
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, json.length);
    await out.write(length);
    await out.write(json);
  }
  await out.write(new Uint8Array(raw));
  await out.finish();
  return new Blob(parts);
}

describe('tampering', () => {
  async function sample() {
    const tab = await openTab();
    await tab.files.core.add(new File([new Uint8Array(2 * CHUNK + 100)], 'a.bin'));
    const backup = await tab.backup.export(PASS);
    return { tab, backup, bytes: await bytesOf(backup) };
  }
  const SEALED = CHUNK + 16;

  it('refuses a flipped byte anywhere', async () => {
    const { tab, bytes } = await sample();
    const regions = {
      magic: 0,
      version: 8,
      iterations: 12,
      salt: 13,
      check: 29,
      checksum: 45,
      'first chunk': HEADER,
      'first tag': HEADER + SEALED - 1,
      'middle chunk': HEADER + SEALED + 50,
      'last chunk': bytes.length - 20,
      'last tag': bytes.length - 1,
    };
    for (const [region, at] of Object.entries(regions)) {
      const copy = bytes.slice();
      copy[at] = (copy[at] as number) ^ 1;
      await expect(
        tab.backup.preview(new Blob([copy]), PASS, 'merge'),
        region,
      ).rejects.toMatchObject(code('invalid'));
    }
  });

  it('refuses truncated, extended and reordered files', async () => {
    const { tab, bytes } = await sample();
    const header = bytes.slice(0, HEADER);
    const chunk = (n: number) => bytes.slice(HEADER + n * SEALED, HEADER + (n + 1) * SEALED);
    const files = {
      empty: [],
      'header only': [header],
      'cut inside a chunk': [bytes.slice(0, -1)],
      'cut at a chunk boundary': [header, chunk(0), chunk(1)],
      extended: [bytes, new Uint8Array(1)],
      reordered: [header, chunk(1), chunk(0), chunk(2)],
      dropped: [header, chunk(0), chunk(2)],
      repeated: [header, chunk(0), chunk(0), chunk(1), chunk(2)],
    };
    for (const [name, parts] of Object.entries(files)) {
      await expect(tab.backup.preview(new Blob(parts), PASS, 'merge'), name).rejects.toMatchObject(
        code('invalid'),
      );
    }
  });

  it('marks the last chunk, so a shorter file does not decrypt', async () => {
    const { bytes, backup } = await sample();
    const keys = await openKeys(backup, PASS, KDF);
    // Below the entries, which would also notice a missing end.
    const cut = new Blob([bytes.slice(0, HEADER + 2 * SEALED)]);
    await expect(decrypter(cut, keys).read(plainSize(cut))).rejects.toMatchObject(code('invalid'));
  });

  it('refuses chunks from another backup made with the same passphrase', async () => {
    const { tab, bytes } = await sample();
    const other = await bytesOf(await tab.backup.export(PASS));
    const mixed = bytes.slice();
    mixed.set(other.subarray(HEADER + SEALED, HEADER + 2 * SEALED), HEADER + SEALED);
    await expect(tab.backup.preview(new Blob([mixed]), PASS, 'merge')).rejects.toMatchObject(
      code('invalid'),
    );
  });

  it('says a wrong passphrase apart from damage', async () => {
    const { tab, backup } = await sample();
    await expect(tab.backup.preview(backup, 'wrong', 'merge')).rejects.toMatchObject(
      code('denied'),
    );
    await expect(tab.backup.export('')).rejects.toMatchObject(code('invalid'));
  });

  it('will not do the work a hostile header asks for, or less than the minimum', async () => {
    const { backup, bytes } = await sample();
    const withIterations = (iterations: number) => {
      const header = bytes.slice(0, HEADER);
      new DataView(header.buffer).setUint32(9, iterations);
      header.set(sha256(header.subarray(0, 45)).subarray(0, 16), 45);
      return new Blob([header, bytes.subarray(HEADER)]);
    };
    const derive = vi.spyOn(crypto.subtle, 'deriveBits');
    for (const hostile of [MAX_ITERATIONS + 1, 2 ** 32 - 1, KDF.minimum - 1, 0]) {
      await expect(openKeys(withIterations(hostile), PASS, KDF)).rejects.toMatchObject(
        code('invalid'),
      );
    }
    // The real minimum: a test's low count is refused outside tests.
    expect(REAL_KDF).toEqual({ iterations: ITERATIONS, minimum: ITERATIONS });
    expect(ITERATIONS).toBe(600_000);
    await expect(openKeys(backup, PASS, REAL_KDF)).rejects.toMatchObject(code('invalid'));
    expect(derive).not.toHaveBeenCalled();
    derive.mockRestore();
  });

  it('refuses declared sizes and contents that do not hold up', async () => {
    const tab = await openTab();
    const meta = { t: 'meta', createdAt: 1, names: {} };
    const end = (states = 0, contents = 0, plugins = 0) => ({
      t: 'end',
      states,
      contents,
      plugins,
    });
    const hash = bytesToHex(sha256(new Uint8Array([1, 2, 3])));
    const plugin = (over: object, sizes: object = {}) => ({
      t: 'plugin',
      plugin: { key: PLUGIN, manifest, grants: [], hashes: {}, ...over },
      sizes,
    });
    const huge = new Uint8Array(4).fill(255);
    const cases: Record<string, Blob> = {
      'huge entry length': await crafted([meta], [...huge]),
      'huge content size': await crafted([meta, { t: 'content', hash, size: 2 ** 50 }]),
      'huge plugin file': await crafted([meta, plugin({}, { ui: 2 ** 40 })]),
      'content with another hash': await crafted([
        meta,
        { t: 'content', hash: 'a'.repeat(64), size: 0 },
        end(0, 1),
      ]),
      'wrong counts': await crafted([meta, end(1)]),
      'no end': await crafted([meta]),
      'data after the end': await crafted([meta, end()], [0]),
      'unknown entry': await crafted([meta, { t: 'other' }, end()]),
      'not a state': await crafted([meta, { t: 'state', state: {} }, end(1)]),
      'a reserved app': await crafted([
        meta,
        {
          t: 'state',
          state: {
            app: '@other',
            collection: 'x',
            id: '1',
            state: {
              merge: 'latest',
              schema: 1,
              clock: '000000000000001-000000-a',
              data: {},
            },
          },
        },
        end(1),
      ]),
      'a plugin at an app ID': await crafted([meta, plugin({ key: APP }), end(0, 0, 1)]),
      'a permission it did not ask for': await crafted([
        meta,
        plugin({ grants: ['search.all'] }),
        end(0, 0, 1),
      ]),
      'code that does not match its hash': await crafted([
        meta,
        plugin({ hashes: { ui: 'a'.repeat(64) } }, { ui: 1 }),
        end(0, 0, 1),
      ]),
    };
    for (const [name, file] of Object.entries(cases)) {
      await expect(tab.backup.preview(file, PASS, 'merge'), name).rejects.toMatchObject(
        code('invalid'),
      );
    }
    expect(await tab.store.exportStates()).toEqual([]);
    await expect(
      tab.backup.preview(await crafted([meta, end()]), PASS, 'merge'),
    ).resolves.toBeDefined();
  });
});

describe('two tabs', () => {
  it('a restore and a clean-up in another tab do not lose content', async () => {
    const { tab, file } = await populated();
    const backup = await tab.backup.export(PASS);
    const on = device();
    const one = await openTab(on);
    const two = await openTab(on);
    await one.store.register(APP, registration());
    const preview = await one.backup.preview(backup, PASS, 'merge');
    await Promise.all([
      one.backup.restore(preview.id),
      two.files.collectGarbage(),
      two.files.collectGarbage(),
    ]);
    expect((await one.files.bound(APP).read(file.id)).size).toBe(12);
  });

  it('an export is not broken by deleting a file in another tab', async () => {
    const on = device();
    const one = await openTab(on);
    const two = await openTab(on);
    const { id } = await one.files.core.add(text('going'));
    const [backup] = await Promise.all([
      one.backup.export(PASS),
      two.files.core.deleteUnused([id]),
    ]);
    await expect(one.backup.preview(backup, PASS, 'merge')).resolves.toBeDefined();
  });
});
