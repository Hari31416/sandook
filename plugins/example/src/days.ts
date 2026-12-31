// A day is "YYYY-MM-DD" in the device's local time: the day the person sees on their calendar.

export function dayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Counts in calendar days, not in 24 hours, so a change of clocks cannot skip or repeat one. */
export function dayBefore(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return dayOf(new Date(year, month - 1, date - 1));
}

/** The last seven days, oldest first, ending today. */
export function lastWeek(today: string): string[] {
  const days = [today];
  while (days.length < 7) days.unshift(dayBefore(days[0] as string));
  return days;
}

/** Done days in a row up to today. A day that is not over yet does not break the streak. */
export function streak(done: ReadonlySet<string>, today: string): number {
  let day = done.has(today) ? today : dayBefore(today);
  let length = 0;
  for (; done.has(day); day = dayBefore(day)) length++;
  return length;
}
