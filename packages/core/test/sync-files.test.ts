// "File content" in docs/contracts.md.
import { device, openTab, SEGMENT, text, type Tab } from './files-helpers.js';
import { PIECE, type FileStore } from '@sandook/sync';
import { describe, expect, it, vi } from 'vitest';
import { APP } from './helpers.js';
import { peer, settled, wire } from './sync-helpers.js';

const WAIT = { timeout: 10_000, interval: 10 };

/** Bytes that differ everywhere, so a piece in the wrong place shows. */
function big(pieces: number): File {
  const numbers = new Uint32Array((PIECE * pieces) / 4).map((_, i) => i * 2654435761);
  return new File([numbers], 'big.bin');
}
const read = async (tab: Tab) => {
  const [file] = await tab.files.bound(APP).list();
  return file?.here ? tab.files.bound(APP).read(file.id) : undefined;
};
const same = async (a: Blob | undefined, b: Blob) => {
  if (!a || a.size !== b.size) return false;
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const other = new Uint8Array(y);
  return new Uint8Array(x).every((byte, index) => byte === other[index]);
};
const member = async (name: string, files?: (own: FileStore) => FileStore, on = device()) => {
  const tab = await openTab(on);
  const own = files ? files(tab.syncFiles) : tab.syncFiles;
  return { ...(await peer(name, tab.store, own)), tab };
};

describe('files between linked devices', () => {
  it('arrive whole, smallest first, in whatever size', async () => {
    const a = await member('a');
    const b = await member('b');
    const content = big(6);
    const odd = new File([content.slice(0, PIECE + 7)], 'odd.bin');
    for (const file of [content, odd, text(''), text('small')]) {
      await a.tab.files.bound(APP).create(file, { name: file.name });
    }
    const { log } = wire(a, b);
    await vi.waitFor(async () => {
      const list = await b.tab.files.bound(APP).list();
      expect(list).toHaveLength(4);
      expect(list.every(({ here }) => here)).toBe(true);
    }, WAIT);
    for (const info of await b.tab.files.bound(APP).list()) {
      const from = [content, odd, text(''), text('small')].find(({ size }) => size === info.size);
      expect(await same(await b.tab.files.bound(APP).read(info.id), from as File)).toBe(true);
    }
    const order = [...new Set(log.flatMap((m) => (m.t === 'want' ? [m.hash] : [])))];
    const sizes = new Map((await a.tab.content.list()).map(({ hash, size }) => [hash, size]));
    expect(order.map((hash) => sizes.get(hash))).toEqual([5, PIECE + 7, content.size]);
    expect(b.hub.files()).toEqual({ waiting: 0, bytes: 0, broken: 0 });
    expect(await b.tab.partial.list()).toEqual([]);
  });

  it('continue after a break, also when the tab was closed in between', async () => {
    const a = await member('a');
    const on = device();
    const b = await member('b', undefined, on);
    const content = big(12);
    await a.tab.files.bound(APP).create(content, { name: 'big' });
    let pieces = 0;
    const line = wire(a, b, undefined, (message) => {
      if (message.t === 'piece' && ++pieces === 6) setTimeout(() => line.drop());
    });
    await vi.waitFor(() => expect(b.hub.status(line.link)).toBeUndefined(), WAIT);
    await vi.waitFor(async () => {
      const [hash] = await b.tab.partial.list();
      expect(await b.tab.partial.saved(hash as string)).toBeGreaterThanOrEqual(SEGMENT);
    }, WAIT);
    b.hub.close();

    const later = await member('b', undefined, on);
    await later.tab.files.collectGarbage();
    const second = wire(a, later);
    await vi.waitFor(
      async () => expect(await same(await read(later.tab), content)).toBe(true),
      WAIT,
    );
    const first = second.log.find((m) => m.t === 'want');
    expect(first).toMatchObject({ at: expect.any(Number) });
    expect(first?.t === 'want' && first.at).toBeGreaterThanOrEqual(SEGMENT);
  });

  it('can be finished by another device', async () => {
    const a = await member('a');
    const b = await member('b');
    const c = await member('c');
    const content = big(8);
    await a.tab.files.bound(APP).create(content, { name: 'big' });
    wire(a, c);
    await vi.waitFor(async () => expect(await same(await read(c.tab), content)).toBe(true), WAIT);
    let pieces = 0;
    const line = wire(a, b, undefined, (message) => {
      if (message.t === 'piece' && ++pieces === 4) setTimeout(() => line.drop());
    });
    await vi.waitFor(() => expect(b.hub.status(line.link)).toBeUndefined(), WAIT);
    wire(b, c);
    await vi.waitFor(async () => expect(await same(await read(b.tab), content)).toBe(true), WAIT);
  });

  it('pass through a device that did not have them when asked', async () => {
    const a = await member('a');
    const b = await member('b');
    const c = await member('c');
    wire(b, c);
    await settled([b, c]);
    await a.tab.files.bound(APP).create(text('hello'), { name: 'x' });
    wire(a, b);
    await vi.waitFor(async () => expect(await (await read(c.tab))?.text()).toBe('hello'), WAIT);
  });

  it('are asked for once more when they arrive damaged, then reported', async () => {
    let wrong = 1;
    const damage = (own: FileStore): FileStore => ({
      ...own,
      open: async (hash) => {
        const blob = await own.open(hash);
        return blob && wrong-- > 0 ? new Blob(['x'.repeat(blob.size)]) : blob;
      },
    });
    const a = await member('a', damage);
    const b = await member('b');
    await a.tab.files.bound(APP).create(text('hello'), { name: 'x' });
    wrong = 1000;
    const { log } = wire(a, b);
    await vi.waitFor(() => expect(b.hub.files()).toMatchObject({ waiting: 1, broken: 1 }), WAIT);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(log.length).toBeLessThan(40);
    expect(await read(b.tab)).toBeUndefined();
    expect(await b.tab.partial.list()).toEqual([]);

    // A new connection tries again.
    wrong = 0;
    wire(a, b);
    await vi.waitFor(async () => expect(await (await read(b.tab))?.text()).toBe('hello'), WAIT);
  });

  it('that are longer or shorter than their record says are refused', async () => {
    for (const size of [3, 10]) {
      const a = await member('a', (own) => ({
        ...own,
        open: async (hash) => (await own.open(hash)) && new Blob(['y'.repeat(size)]),
      }));
      const b = await member('b');
      await a.tab.files.bound(APP).create(text('hello'), { name: 'x' });
      wire(a, b);
      await vi.waitFor(() => expect(b.hub.files().broken).toBe(1), WAIT);
      expect(await read(b.tab)).toBeUndefined();
    }
  });

  it('erased by the sender during the transfer do not end the connection', async () => {
    const a = await member('a');
    const b = await member('b');
    const info = await a.tab.files.bound(APP).create(big(40), { name: 'big' });
    let pieces = 0;
    const line = wire(a, b, undefined, (message) => {
      if (message.t !== 'piece' || ++pieces !== 3) return;
      void a.tab.files
        .bound(APP)
        .remove(info.id)
        .then(() => a.tab.files.core.deleteUnused([info.id]));
    });
    await vi.waitFor(async () => {
      expect(pieces).toBeGreaterThanOrEqual(3);
      expect(await b.tab.files.core.list()).toEqual([]);
      expect(b.hub.files().waiting).toBe(0);
    }, WAIT);
    await settled([a, b]);
    expect(b.hub.status(line.link)?.state).toBe('up-to-date');
    await b.tab.files.collectGarbage();
    expect(await b.tab.partial.list()).toEqual([]);
  });

  it('are not fetched for a paused app or when nothing can reach them', async () => {
    const a = await member('a');
    const b = await member('b');
    await b.store.sync.setPaused(APP, true);
    await a.tab.files.bound(APP).create(text('paused'), { name: 'x' });
    await a.tab.files.core.add(text('unused'));
    const { log } = wire(a, b);
    await settled([a, b]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(log.some(({ t }) => t === 'want')).toBe(false);
    await b.store.sync.setPaused(APP, false);
    b.hub.compare();
    await vi.waitFor(async () => expect(await (await read(b.tab))?.text()).toBe('paused'), WAIT);
  });

  it('are refused to a device that only knows the hash', async () => {
    const a = await member('a');
    await a.tab.files.core.add(text('unused'));
    const [stored] = await a.tab.content.list();
    expect(await a.tab.syncFiles.open(stored?.hash as string)).toBeUndefined();
  });
});
