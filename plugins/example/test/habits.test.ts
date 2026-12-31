import { parseManifest } from '@sandook/sdk';
import type { Records } from '@sandook/sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import manifest from '../public/manifest.json';
import * as habits from '../src/habits.js';

/** The calls the habits make, over maps. Pages of two, so reading has to follow `next`. */
function fakeRecords(): Records {
  const data = new Map<string, Map<string, object>>();
  const of = (name: string) => {
    const found = data.get(name) ?? new Map<string, object>();
    data.set(name, found);
    return found;
  };
  return {
    list: async (name: string, query: { equals?: string; cursor?: string } = {}) => {
      const found = [...of(name)]
        .map(([id, value]) => ({ id, data: value as { day?: string } }))
        .filter((item) => query.equals === undefined || item.data.day === query.equals);
      const from = Number(query.cursor ?? 0);
      const next = from + 2 < found.length && query.equals === undefined;
      return next
        ? { items: found.slice(from, from + 2), next: String(from + 2) }
        : { items: found.slice(from) };
    },
    put: async (name: string, id: string, value: object) => void of(name).set(id, value),
    update: async (name: string, id: string, fields: object) =>
      void of(name).set(id, { ...of(name).get(id), ...fields }),
    delete: async (name: string, id: string) => void of(name).delete(id),
  } as unknown as Records;
}

const TODAY = '2027-01-01';
let records: Records;
beforeEach(() => (records = fakeRecords()));

const load = (today = TODAY) => habits.loadHabits(records, today);
const only = async () => (await load())[0] as habits.HabitView;

describe('habits', () => {
  it('has a valid manifest', () => {
    expect(parseManifest(manifest)).toMatchObject({ ok: true });
  });

  it('adds, renames, archives and restores', async () => {
    await habits.addHabit(records, 'Read');
    const { id } = await only();
    await habits.renameHabit(records, id, 'Read a page');
    await habits.archiveHabit(records, id, true);
    expect(await only()).toMatchObject({ name: 'Read a page', archived: true });
    await habits.archiveHabit(records, id, false);
    expect(await only()).toMatchObject({ name: 'Read a page', archived: false });
  });

  it('keeps one check a day for a yes/no habit', async () => {
    await habits.addHabit(records, 'Read');
    const habit = await only();
    await habits.check(records, habit, TODAY);
    await habits.check(records, habit, TODAY);
    expect(await only()).toMatchObject({ count: 1, done: true, streak: 1 });
    await habits.uncheck(records, habit, TODAY);
    expect(await only()).toMatchObject({ count: 0, done: false, streak: 0 });
  });

  it('adds up taps, and counts a day once it reaches the target', async () => {
    await habits.addHabit(records, 'Water', 3);
    const habit = await only();
    for (const day of ['2026-12-31', '2026-12-31', '2026-12-31', TODAY, TODAY]) {
      await habits.check(records, habit, day);
    }
    expect(await only()).toMatchObject({ count: 2, done: false, streak: 1 });
    await habits.check(records, habit, TODAY);
    expect(await only()).toMatchObject({ count: 3, done: true, streak: 2 });
    await habits.uncheck(records, habit, TODAY);
    expect(await only()).toMatchObject({ count: 2, done: false, streak: 1 });
  });

  it('shows the last seven days, ending today', async () => {
    await habits.addHabit(records, 'Read');
    const habit = await only();
    for (const day of ['2026-12-25', '2026-12-26', TODAY]) await habits.check(records, habit, day);
    const { week } = await only();
    expect(week.map(({ day }) => day)).toEqual([
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      TODAY,
    ]);
    expect(week.map(({ done }) => done)).toEqual([true, false, false, false, false, false, true]);
  });

  it('takes back only the habit and day asked for', async () => {
    await habits.addHabit(records, 'Read');
    await habits.addHabit(records, 'Run');
    const [read, run] = (await load()) as [habits.HabitView, habits.HabitView];
    await habits.check(records, read, TODAY);
    await habits.check(records, run, TODAY);
    await habits.check(records, read, '2026-12-31');
    await habits.uncheck(records, read, TODAY);
    expect(await load()).toMatchObject([
      { name: 'Read', done: false, streak: 1 },
      { name: 'Run', done: true, streak: 1 },
    ]);
  });
});
