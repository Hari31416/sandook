import { describe, expect, it } from 'vitest';
import { dayBefore, dayOf, streak } from '../src/days.js';

describe('days', () => {
  it('names the local day, to the last minute of it', () => {
    expect(dayOf(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
    expect(dayOf(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
  });

  it.each([
    ['2026-03-01', '2026-02-28'],
    ['2028-03-01', '2028-02-29'],
    ['2026-05-01', '2026-04-30'],
    ['2027-01-01', '2026-12-31'],
    // Days on which some places change their clocks.
    ['2026-03-09', '2026-03-08'],
    ['2026-11-02', '2026-11-01'],
  ])('has %s after %s', (day, before) => {
    expect(dayBefore(day)).toBe(before);
  });
});

describe('streak', () => {
  const days = new Set(['2026-12-30', '2026-12-31', '2027-01-01']);

  it('counts across the end of a month and a year', () => {
    expect(streak(days, '2027-01-01')).toBe(3);
  });

  it('holds while today is still to be done', () => {
    expect(streak(days, '2027-01-02')).toBe(3);
  });

  it('ends after a missed day', () => {
    expect(streak(days, '2027-01-03')).toBe(0);
    expect(streak(new Set(['2026-12-29', '2026-12-31']), '2026-12-31')).toBe(1);
  });
});
