/** Runs `done` after `ms` on the clock, which can stop while the plugin waits for something slow. */
export function pausableTimer(ms: number, done: () => void) {
  let left = ms;
  let since = 0;
  let paused = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    since = Date.now();
    timer = setTimeout(done, left);
  };
  run();
  return {
    pause() {
      if (paused++ > 0) return;
      clearTimeout(timer);
      left -= Date.now() - since;
    },
    resume() {
      if (--paused === 0) run();
    },
    stop() {
      // Counts as a pause, so a late `resume` starts nothing.
      paused++;
      clearTimeout(timer);
    },
  };
}
export type Clock = ReturnType<typeof pausableTimer>;
