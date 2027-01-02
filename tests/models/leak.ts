import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { bench } from './bench.js';

const MB = 1024 * 1024;

/** Reads the same scanned page 20 times on one worker, and compares the memory near both ends. */
export function testLeaks(model: string, parts: string[]) {
  let own: Awaited<ReturnType<typeof bench>>;
  beforeAll(async () => void (own = await bench()));
  afterAll(() => own?.close());

  /**
   * The memory of the largest process that shows a page, which is the one with the worker. Chrome's
   * own `measureUserAgentSpecificMemory` leaves out most of a model's WASM memory.
   */
  async function memory(): Promise<number> {
    const browser = own.page.context().browser();
    if (!browser) throw new Error('no browser');
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    await session.detach();
    const ids = processInfo.filter(({ type }) => type === 'renderer').map(({ id }) => id);
    const sizes = execFileSync('ps', ['-o', 'rss=', '-p', ids.join()], { encoding: 'utf8' });
    return Math.max(...sizes.trim().split(/\s+/).map(Number)) * 1024;
  }

  it('takes no more memory after 20 files than after 5', async () => {
    const read = async (times: number) => {
      for (let i = 0; i < times; i++) {
        const result = await own.read(model, parts, 'photo.jpg');
        expect(result).toMatchObject({ pages: [{ source: 'ocr' }] });
      }
      return memory();
    };
    const sizes = [await read(5), await read(5), await read(5), await read(5)];
    const figures = sizes.map((size) => `${Math.round(size / MB)} MB`).join(', ');
    console.log(`${model} after 5, 10, 15 and 20 files: ${figures}`);
    const [early = 0, , , late = 0] = sizes;
    // One page is about 14 MB of pixels, so keeping each of them would add more than this.
    expect(late - early, figures).toBeLessThan(80 * MB);
  }, 120_000);
}
