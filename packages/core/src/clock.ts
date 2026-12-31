// Hybrid logical clock. Its string form sorts in clock order, so clocks compare with < and >.

export interface Clock {
  time: number;
  counter: number;
  device: string;
}

const TIME_DIGITS = 15;
const COUNTER_DIGITS = 6;
const MAX_COUNTER = 10 ** COUNTER_DIGITS - 1;
const FORM = /^(\d{15})-(\d{6})-([A-Za-z0-9-]{1,64})$/;

/** Changes stamped further ahead than this are held. */
export const MAX_AHEAD_MS = 5 * 60_000;

export function formatClock({ time, counter, device }: Clock): string {
  const pad = (value: number, width: number) => String(value).padStart(width, '0');
  return `${pad(time, TIME_DIGITS)}-${pad(counter, COUNTER_DIGITS)}-${device}`;
}

export function parseClock(text: string): Clock | undefined {
  const match = FORM.exec(text);
  if (!match) return undefined;
  return { time: Number(match[1]), counter: Number(match[2]), device: match[3] as string };
}

/** The clock for a local write: past `last`, which is the highest clock this device has seen. */
export function nextClock(last: string | undefined, now: number, device: string): string {
  const seen = last === undefined ? undefined : parseClock(last);
  if (!seen || now > seen.time) return formatClock({ time: now, counter: 0, device });
  const full = seen.counter >= MAX_COUNTER;
  return formatClock({
    time: full ? seen.time + 1 : seen.time,
    counter: full ? 0 : seen.counter + 1,
    device,
  });
}

/** The highest of the clocks given. */
export function latestClock(...clocks: (string | undefined)[]): string | undefined {
  let latest: string | undefined;
  for (const clock of clocks) {
    if (clock !== undefined && (latest === undefined || clock > latest)) latest = clock;
  }
  return latest;
}

export const clockTime = (clock: string): number => Number(clock.slice(0, TIME_DIGITS));
