import { describe, expect, it } from 'vitest';
import { checkSchema } from '../src/schema-check.js';
import { APP, collection, data, openStore } from './helpers.js';

const writes = (from: number) =>
  Array.from({ length: 1000 }, (_, i) => ({
    op: 'put' as const,
    collection: 'plain',
    id: `r${from + i}`,
    data: data(`record ${from + i}`, { body: 'text '.repeat(40), rank: from + i }),
  }));

describe('volume', () => {
  it('reads only the records an indexed list returns', async () => {
    const store = await openStore();
    const records = store.records(APP);
    for (let from = 0; from < 10_000; from += 1000) await records.batch(writes(from));

    let read = 0;
    store.db.records.hook('reading', (row) => {
      read++;
      return row;
    });
    for (const query of [
      { index: 'rank', from: 5000, limit: 10 },
      { index: 'rank', order: 'desc' as const, limit: 10 },
      { index: 'rank', equals: 1234 },
      { limit: 10 },
    ]) {
      read = 0;
      const { items } = await records.list('plain', query);
      expect(items.length).toBeGreaterThan(0);
      // One extra row says whether there is a next page.
      expect(read).toBeLessThanOrEqual(items.length + 1);
    }
    // Writing 10,000 records takes a while on a busy machine, and time is not what this checks.
  }, 30_000);

  it('reports the time to validate and write 1,000 records', async () => {
    const store = await openStore();
    const batch = writes(0);
    const { schema } = collection('latest');
    let started = performance.now();
    for (const write of batch) checkSchema(schema, write.data);
    const validate = performance.now() - started;
    started = performance.now();
    await store.records(APP).batch(batch);
    const write = performance.now() - started;
    console.info(`1,000 records: validate ${validate.toFixed(1)} ms, batch ${write.toFixed(0)} ms`);
  });
});
