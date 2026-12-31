// The SDK's `Records`, bound to one app key.
import { SdkError, type PutOptions, type Rec, type Records, type Write } from '@sandook/sdk';
import { clockTime } from '../clock.js';
import type { Context, Registration } from '../context.js';
import { guard } from '../errors.js';
import { liveVersions } from '../merge/view.js';
import { checkWrites, collectionSpec, recordId } from './input.js';
import { listRecords } from './query.js';
import { makeBase } from './base.js';
import { readable, runWrites, toRec } from './write.js';

export function boundRecords(context: Context, app: string): Records {
  const registration = (): Registration => {
    const found = context.apps.get(app);
    if (!found) throw new SdkError('not-found', 'this app is not installed');
    return found;
  };
  const row = async (collection: string, id: string) => {
    const spec = collectionSpec(registration(), collection);
    const found = await context.db.records.get([app, collection, recordId(id)]);
    return found && readable(found.state, spec) ? found : undefined;
  };
  const write = <T>(writes: unknown) =>
    guard(async () => {
      const current = registration();
      const checked = checkWrites(current, writes);
      const adding = checked.reduce((sum, { change }) => {
        if (change.op === 'delete') return sum;
        return sum + JSON.stringify(change.op === 'put' ? change.data : change.fields).length;
      }, 0);
      if (adding > 0) await context.beforeGrow?.(app, adding);
      const results = await runWrites(context, app, current, checked);
      return results as (Rec<T> | undefined)[];
    });
  const writeOne = async <T>(one: unknown): Promise<Rec<T>> => {
    const [record] = await write<T>([one]);
    return record as Rec<T>;
  };

  return {
    get: <T>(collection: string, id: string) =>
      guard(async () => {
        const found = await row(collection, id);
        return found && toRec<T>(found.id, found.state, found.rev);
      }),
    list: <T>(collection: string, query = {}) =>
      guard(async () => {
        const spec = collectionSpec(registration(), collection);
        return listRecords<T>(context, app, collection, spec, query);
      }),
    put: <T>(collection: string, id: string, data: T, options?: PutOptions) =>
      writeOne<T>({ op: 'put', collection, id, data, base: options?.base, stale: options?.stale }),
    update: <T>(collection: string, id: string, fields: Partial<T>) =>
      writeOne<T>({ op: 'update', collection, id, fields }),
    delete: async (collection, id, options) => {
      await write([{ op: 'delete', collection, id, base: options?.base }]);
    },
    batch: async (writes: Write[]) => {
      await write(writes);
    },
    versions: <T>(collection: string, id: string) =>
      guard(async () => {
        const found = await row(collection, id);
        const shown = found && toRec<T>(found.id, found.state, found.rev);
        if (!found || !shown) throw new SdkError('not-found');
        if (found.state.merge !== 'keep-both') return { base: shown.base, items: [shown] };
        const base = makeBase(found.rev, found.state.versions);
        const items = liveVersions(found.state.versions).map((version) => ({
          ...shown,
          base,
          data: structuredClone(version.data) as T,
          updatedAt: clockTime(version.clock),
        }));
        return { base, items };
      }),
    watch: (collection, fn) => {
      collectionSpec(registration(), collection);
      return context.changes.subscribe((change) => {
        if (change.app === app && change.collection === collection && change.ids.length) {
          fn([...change.ids]);
        }
      });
    },
  };
}
