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

const field = (label: string, input: HTMLInputElement) => el('label', {}, `${label} `, input);

/**
 * Inputs sent with a button or with Enter. Not a `<form>`: the sandbox blocks form submission, and
 * no `submit` event fires.
 */
function entry(action: string, send: () => void, ...fields: [string, HTMLInputElement][]) {
  for (const [, input] of fields) {
    input.onkeydown = (event) => {
      // Enter also ends the composition of some scripts.
      if (event.key === 'Enter' && !event.isComposing) send();
    };
  }
  return el(
    'div',
    { role: 'group' },
    ...fields.map(([label, input]) => field(label, input)),
    el('button', { type: 'button', textContent: action, onclick: send }),
  );
}

/** One habit's list item. It is kept between draws, so focus and typing are not lost. */
function row(sdk: Sdk, act: (change: () => Promise<void>) => void) {
  let habit: HabitView;
  let day = '';
  const name = el('h3');
  const box = el('input', { type: 'checkbox' });
  const yesNo = el('label', {}, box, ' Done today');
  const count = el('span');
  const add = el('button', { type: 'button', textContent: 'Add one' });
  const remove = el('button', { type: 'button', textContent: 'Remove one' });
  const counted = el('div', {}, count, add, remove);
  const streakText = el('p');
  const newName = el('input');
  const rename = entry(
    'Save name',
    () => {
      const value = newName.value.trim();
      if (!value) return;
      details.open = false;
      act(() => renameHabit(sdk.records, habit.id, value));
    },
    ['New name', newName],
  );
  const open = el('summary', { textContent: 'Rename' });
  const details = el('details', {}, open, rename);
  const archive = el('button', { type: 'button' });
  const item = el('li', {}, name, yesNo, counted, streakText, details, el('div', {}, archive));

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
      yesNo.hidden = habit.archived || habit.target !== undefined;
      counted.hidden = habit.archived || habit.target === undefined;
      box.checked = habit.done;
      count.textContent = `${habit.count} of ${habit.target} today`;
      remove.disabled = habit.count === 0;
      streakText.textContent = `Streak: ${habit.streak} ${habit.streak === 1 ? 'day' : 'days'}`;
      archive.textContent = habit.archived ? 'Restore' : 'Archive';
    },
  };
}

export function screen(root: HTMLElement, sdk: Sdk): () => void {
  const failure = el('p', { role: 'alert' });
  const report = (error: unknown) => {
    failure.textContent = error instanceof Error ? error.message : String(error);
  };

  const name = el('input');
  const target = el('input', { type: 'number', min: '1', step: '1', size: 4 });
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
    ['Habit', name],
    ['Times a day (empty for yes or no)', target],
  );
  form.ariaLabel = 'New habit';
  const date = el('p');
  const empty = el('p', { textContent: 'No habits yet.' });
  const active = el('ul', { ariaLabel: 'Habits' });
  const archived = el('ul', { ariaLabel: 'Archived habits' });
  const archive = el('details', {}, el('summary', { textContent: 'Archived' }), archived);
  root.append(
    el('style', { textContent: styles }),
    el(
      'main',
      {},
      el('h1', { textContent: 'Habits' }),
      date,
      form,
      failure,
      empty,
      active,
      archive,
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
    date.textContent = `Today is ${today}`;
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
