// The data. Two collections, as the manifest declares them:
//   habits  one record per habit. A `target` makes it counted, such as 8 glasses of water.
//   checks  one record per check. Streaks are calculated from them and never stored.
import type { Records } from '@sandook/sdk';
import { lastWeek, streak } from './days.js';

export interface Habit {
  name: string;
  archived: boolean;
  target?: number;
}

export interface Check {
  habit: string;
  day: string;
}

export interface HabitView extends Habit {
  id: string;
  /** Checks made today. */
  count: number;
  done: boolean;
  streak: number;
  /** The last seven days, oldest first, ending today. */
  week: { day: string; done: boolean }[];
}

/** `list` returns a page at a time. */
async function all<T>(records: Records, collection: string) {
  let page = await records.list<T>(collection);
  const items = page.items;
  while (page.next) {
    page = await records.list<T>(collection, { cursor: page.next });
    items.push(...page.items);
  }
  return items;
}

export async function loadHabits(records: Records, today: string): Promise<HabitView[]> {
  const [habits, checks] = await Promise.all([
    all<Habit>(records, 'habits'),
    all<Check>(records, 'checks'),
  ]);
  const taps = new Map<string, Map<string, number>>();
  for (const { data } of checks) {
    const days = taps.get(data.habit) ?? new Map<string, number>();
    taps.set(data.habit, days.set(data.day, (days.get(data.day) ?? 0) + 1));
  }
  return habits
    .map(({ id, data }) => {
      const days = taps.get(id) ?? new Map<string, number>();
      const needed = data.target ?? 1;
      const doneDays = new Set([...days].filter(([, n]) => n >= needed).map(([day]) => day));
      const count = days.get(today) ?? 0;
      return {
        ...data,
        id,
        count,
        done: count >= needed,
        streak: streak(doneDays, today),
        week: lastWeek(today).map((day) => ({ day, done: doneDays.has(day) })),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function addHabit(records: Records, name: string, target?: number) {
  const habit: Habit = { name, archived: false, ...(target !== undefined && { target }) };
  await records.put('habits', crypto.randomUUID(), habit);
}

// `update` writes only the fields given, so a rename here and another change made to the same habit
// on another device both survive.
export async function renameHabit(records: Records, id: string, name: string) {
  await records.update<Habit>('habits', id, { name });
}

export async function archiveHabit(records: Records, id: string, archived: boolean) {
  await records.update<Habit>('habits', id, { archived });
}

/**
 * A yes/no check has a natural ID, so checking on two devices gives one check. A tap has a random
 * one, so taps on two devices add up.
 */
export async function check(records: Records, habit: Habit & { id: string }, day: string) {
  const id = habit.target === undefined ? `${habit.id}:${day}` : crypto.randomUUID();
  await records.put<Check>('checks', id, { habit: habit.id, day });
}

/** Takes back the day's check, or one of its taps. */
export async function uncheck(records: Records, habit: Habit & { id: string }, day: string) {
  const { items } = await records.list<Check>('checks', { index: 'day', equals: day });
  const found = items.find(({ data }) => data.habit === habit.id);
  if (found) await records.delete('checks', found.id);
}
