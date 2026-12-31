// The screen, in plain DOM. It draws what is stored, and draws again when that changes.
import type { Sdk } from '@sandook/sdk';
import { dayOf } from './days.js';
import { addHabit, archiveHabit, check, loadHabits, renameHabit, uncheck } from './habits.js';
import type { HabitView } from './habits.js';
import styles from './styles.css?inline';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

/** The first letter of the day's name, in the person's language. */
const weekday = (day: string) =>
  new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'narrow' });

const field = (label: string, input: HTMLInputElement, className = 'field') =>
  el('label', { className }, label, input);

/**
 * Inputs sent with a button or with Enter. Not a `<form>`: the sandbox blocks form submission, and
 * no `submit` event fires.
 */
function entry(
  action: string,
  send: () => void,
  className: string,
  buttonClass: string,
  ...fields: [string, HTMLInputElement, string?][]
) {
  for (const [, input] of fields) {
    input.onkeydown = (event) => {
      // Enter also ends the composition of some scripts.
      if (event.key === 'Enter' && !event.isComposing) send();
    };
  }
  return el(
    'div',
    { role: 'group', className },
    ...fields.map(([label, input, fieldClass]) => field(label, input, fieldClass)),
    el('button', { type: 'button', className: buttonClass, textContent: action, onclick: send }),
  );
}

/** One habit's list item. It is kept between draws, so focus and typing are not lost. */
function row(sdk: Sdk, act: (change: () => Promise<void>) => void) {
  let habit: HabitView;
  let day = '';
  const name = el('h3', { className: 'habit-name' });
  const streakText = el('p', { className: 'habit-streak' });
  const info = el('div', { className: 'habit-info' }, name, streakText);
  const week = el('div', { className: 'week', role: 'img' });

  const box = el('input', { type: 'checkbox' });
  const yesNo = el('label', { className: 'check' }, box, ' Done today');

  const count = el('span', { className: 'count' });
  const remove = el('button', { type: 'button', className: 'step-btn', textContent: 'Remove one' });
  const add = el('button', {
    type: 'button',
    className: 'step-btn step-add',
    textContent: 'Add one',
  });
  const counted = el(
    'div',
    { className: 'counter' },
    count,
    el('div', { className: 'steppers' }, remove, add),
  );
  const primary = el('div', { className: 'habit-main' }, info, week, yesNo, counted);

  const newName = el('input', { type: 'text' });
  const rename = entry(
    'Save name',
    () => {
      const value = newName.value.trim();
      if (!value) return;
      details.open = false;
      act(() => renameHabit(sdk.records, habit.id, value));
    },
    'rename-group',
    'btn-primary',
    ['New name', newName, 'field field-grow'],
  );
  const open = el('summary', { className: 'quiet-link', textContent: 'Rename' });
  const details = el('details', { className: 'habit-rename' }, open, rename);
  const archive = el('button', { type: 'button', className: 'quiet-btn' });
  const actions = el('div', { className: 'habit-actions' }, details, archive);
  const item = el('li', { className: 'habit' }, primary, actions);

  box.onchange = () => {
    const change = box.checked ? check : uncheck;
    act(() => change(sdk.records, habit, day));
  };
  add.onclick = () => act(() => check(sdk.records, habit, day));
  remove.onclick = () => act(() => uncheck(sdk.records, habit, day));
  archive.onclick = () => act(() => archiveHabit(sdk.records, habit.id, !habit.archived));
  // On the click, not on `toggle`, which comes later and would undo quick typing.
  open.onclick = () => {
    if (!details.open) newName.value = habit.name;
  };

  return {
    item,
    show(next: HabitView, today: string) {
      habit = next;
      day = today;
      name.textContent = habit.name;
      item.ariaLabel = habit.name;
      item.dataset.done = habit.done ? 'true' : 'false';
      item.dataset.archived = habit.archived ? 'true' : 'false';
      yesNo.hidden = habit.archived || habit.target !== undefined;
      counted.hidden = habit.archived || habit.target === undefined;
      box.checked = habit.done;
      count.textContent = `${habit.count} of ${habit.target} today`;
      remove.disabled = habit.count === 0;
      streakText.textContent = `Streak: ${habit.streak} ${habit.streak === 1 ? 'day' : 'days'}`;
      week.hidden = habit.archived;
      week.ariaLabel = `Done on ${habit.week.filter((d) => d.done).length} of the last 7 days`;
      week.replaceChildren(
        ...habit.week.map(({ day, done }) =>
          el('i', { className: done ? 'day day-done' : 'day', textContent: weekday(day) }),
        ),
      );
      archive.textContent = habit.archived ? 'Restore' : 'Archive';
    },
  };
}

export function screen(root: HTMLElement, sdk: Sdk): () => void {
  const failure = el('p', { role: 'alert', className: 'alert' });
  const report = (error: unknown) => {
    failure.textContent = error instanceof Error ? error.message : String(error);
  };

  const name = el('input', { type: 'text', placeholder: 'e.g. Read 10 pages' });
  const target = el('input', {
    type: 'number',
    min: '1',
    step: '1',
    placeholder: 'Yes / no',
  });
  const form = entry(
    'Add habit',
    () => {
      const value = name.value.trim();
      if (!value) return;
      if (!target.checkValidity()) return report(new Error('Times a day is a whole number.'));
      const times = target.value ? Number(target.value) : undefined;
      name.value = target.value = '';
      act(() => addHabit(sdk.records, value, times));
    },
    'add-bar',
    'btn-primary',
    ['Habit', name, 'field field-name'],
    ['Times a day (empty for yes or no)', target, 'field field-target'],
  );
  form.ariaLabel = 'New habit';

  const date = el('p', { className: 'date' });
  const header = el('header', { className: 'header' }, el('h1', { textContent: 'Habits' }), date);
  const empty = el('p', { className: 'empty', textContent: 'No habits yet.' });
  const active = el('ul', { className: 'habit-list', ariaLabel: 'Habits' });
  const archived = el('ul', { className: 'habit-list', ariaLabel: 'Archived habits' });
  const archive = el(
    'details',
    { className: 'archived-section' },
    el('summary', { className: 'archived-summary', textContent: 'Archived' }),
    archived,
  );
  root.append(
    el('style', { textContent: styles }),
    el(
      'main',
      {},
      el('div', { className: 'shell' }, header, form, failure, empty, active, archive),
    ),
  );

  const rows = new Map<string, ReturnType<typeof row>>();
  let latest = 0;

  async function draw() {
    const turn = ++latest;
    const today = dayOf(new Date());
    const habits = await loadHabits(sdk.records, today);
    // A newer draw started while this one was reading.
    if (turn !== latest) return;
    date.textContent = new Date(`${today}T12:00`).toLocaleDateString(undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    empty.hidden = habits.some((habit) => !habit.archived);
    archive.hidden = !habits.some((habit) => habit.archived);
    for (const [id, { item }] of rows) {
      if (habits.some((habit) => habit.id === id)) continue;
      item.remove();
      rows.delete(id);
    }
    const places = new Map([
      [active, 0],
      [archived, 0],
    ]);
    for (const habit of habits) {
      const found = rows.get(habit.id) ?? row(sdk, act);
      rows.set(habit.id, found);
      found.show(habit, today);
      const list = habit.archived ? archived : active;
      const at = places.get(list) ?? 0;
      places.set(list, at + 1);
      // Moved only when out of place: moving an element drops its focus.
      if (list.children[at] !== found.item)
        list.insertBefore(found.item, list.children[at] ?? null);
    }
  }

  const redraw = () => void draw().catch(report);

  function act(change: () => Promise<void>) {
    failure.textContent = '';
    void change()
      .catch(report)
      // Also after a failure, to put the controls back to what is stored.
      .then(redraw);
  }

  // A screen left open overnight moves on to the new day.
  let midnight: ReturnType<typeof setTimeout>;
  const atMidnight = () => {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    midnight = setTimeout(() => {
      redraw();
      atMidnight();
    }, next.getTime() - now.getTime());
  };

  const stops = [
    sdk.records.watch('habits', redraw),
    sdk.records.watch('checks', redraw),
    sdk.theme.watch((tokens) => {
      for (const [token, value] of Object.entries(tokens)) root.style.setProperty(token, value);
    }),
  ];
  atMidnight();
  redraw();
  return () => {
    clearTimeout(midnight);
    stops.forEach((stop) => stop());
    root.replaceChildren();
  };
}
