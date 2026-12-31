// The 100 MB storage limit for a plugin. Past it, the user is asked.
import { SdkError } from '@sandook/sdk';
import type { ShellHooks } from './core.js';
import { isPlugin, type FilesModule } from './files/files.js';
import type { RecordStore } from './store.js';

export const PLUGIN_LIMIT = 100 * 1024 * 1024;
/** Measuring reads every key of the app, so the result is reused, plus what was added since. */
const MEASURE_MS = 30_000;

export function enforceQuota(
  store: RecordStore,
  files: Pick<FilesModule, 'appBytes'>,
  shell: Pick<ShellHooks, 'allowMoreStorage'>,
  now: () => number = Date.now,
): void {
  // One check per app at a time, so writes made together do not ask the user twice.
  const queue = new Map<string, Promise<void>>();
  /** `used` is never too low for this tab. Another tab's writes show at the next measurement. */
  const measured = new Map<string, { used: number; limit: number; at: number }>();

  async function check(app: string, adding: number): Promise<void> {
    const last = measured.get(app);
    if (last && now() - last.at < MEASURE_MS && last.used + adding <= last.limit) {
      last.used += adding;
      return;
    }
    const key = `limit:${app}`;
    const limit = Number((await store.db.meta.get(key))?.value ?? PLUGIN_LIMIT);
    const used = (await store.appBytes(app)) + (await files.appBytes(app));
    const remember = (allowed: number) =>
      measured.set(app, { used: used + adding, limit: allowed, at: now() });
    if (used + adding <= limit) return void remember(limit);
    if (!(await shell.allowMoreStorage({ app, usedBytes: used }))) {
      throw new SdkError('quota', 'this plugin has reached its storage limit');
    }
    const raised = used + adding + PLUGIN_LIMIT;
    await store.db.meta.put({ key, value: String(raised) });
    remember(raised);
  }

  store.setGrowthCheck((app, adding) => {
    if (!isPlugin(app)) return Promise.resolve();
    const before = queue.get(app)?.catch(() => undefined) ?? Promise.resolve();
    const next = before.then(() => check(app, adding));
    queue.set(app, next);
    return next;
  });
}
