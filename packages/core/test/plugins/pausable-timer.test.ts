import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pausableTimer } from '../../src/plugins/pausable-timer.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('does not count the time it is paused', () => {
  const done = vi.fn();
  const clock = pausableTimer(1000, done);
  vi.advanceTimersByTime(600);
  // Two waits that overlap are one pause.
  clock.pause();
  clock.pause();
  vi.advanceTimersByTime(5000);
  clock.resume();
  vi.advanceTimersByTime(5000);
  clock.resume();
  vi.advanceTimersByTime(399);
  expect(done).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(done).toHaveBeenCalledOnce();
});

it('stays stopped when something that paused it ends later', () => {
  const done = vi.fn();
  const clock = pausableTimer(1000, done);
  clock.pause();
  clock.stop();
  clock.resume();
  vi.advanceTimersByTime(5000);
  expect(done).not.toHaveBeenCalled();
});
