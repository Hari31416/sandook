// Proves that this browser enforces Connection-Allowlist before any plugin runs. Browsers that do not
// know the header ignore it silently, so it has to be tried.
import { openFrame } from './frame-host.js';
import { PROBE_CONTROL_PATH, PROBE_PATH, PROBE_TARGET_PATH } from './headers.js';

export type ContainmentResult = 'contained' | 'not-enforced' | 'inconclusive';

export interface ContainmentOptions {
  /** Absolute URL of the frame document. The probes are served beside it. */
  frameUrl: string;
  timeoutMs?: number;
}

async function reaches(url: string, timeoutMs: number | undefined): Promise<boolean> {
  const frame = await openFrame({
    url,
    parent: document.body,
    hidden: true,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
  try {
    const answer = frame.next('sandook:probed', timeoutMs);
    const target = new URL(PROBE_TARGET_PATH, location.origin);
    target.searchParams.set('probe', crypto.randomUUID());
    frame.post({ type: 'sandook:probe', url: target.href });
    const { reached } = await answer;
    return reached === true;
  } finally {
    frame.remove();
  }
}

export async function probeContainment({
  frameUrl,
  timeoutMs,
}: ContainmentOptions): Promise<ContainmentResult> {
  const beside = (path: string) => new URL(path.slice(1), frameUrl).href;
  try {
    const [probe, control] = await Promise.all([
      reaches(beside(PROBE_PATH), timeoutMs),
      reaches(beside(PROBE_CONTROL_PATH), timeoutMs),
    ]);
    if (probe) return 'not-enforced';
    return control ? 'contained' : 'inconclusive';
  } catch {
    return 'inconclusive';
  }
}

/** True only when containment is proven. A clear answer is kept for the page's life. */
export function containmentCheck(options: ContainmentOptions): () => Promise<boolean> {
  let result: Promise<ContainmentResult> | undefined;
  return async () => {
    result ??= probeContainment(options);
    const answer = await result;
    // Being offline, say, proves nothing either way, so the next call tries again.
    if (answer === 'inconclusive') result = undefined;
    return answer === 'contained';
  };
}
