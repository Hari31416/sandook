// Proves that a plugin would be contained before any of it runs: the frame is served with exactly its
// headers, and this browser enforces Connection-Allowlist. Browsers that do not know that header
// ignore it silently, so it has to be tried.
import { openFrame } from './frame-host.js';
import { FRAME_HEADERS, PROBE_TARGET_PATH, probeUrls } from './headers.js';

export type ContainmentResult = 'contained' | 'not-enforced' | 'wrong-headers' | 'inconclusive';

export interface ContainmentOptions {
  /** Absolute URL of the frame document. The probes are served beside it. */
  frameUrl: string;
  timeoutMs?: number;
}

const PROOF_KEY = 'sandook.containment';
const CHECKED_HEADERS = ['Content-Security-Policy', 'Connection-Allowlist'];

/** Undefined when the server cannot be asked. */
async function headersMatch(frameUrl: string, timeoutMs = 10_000): Promise<boolean | undefined> {
  try {
    const response = await fetch(frameUrl, {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return undefined;
    await response.body?.cancel();
    return CHECKED_HEADERS.every((name) => response.headers.get(name) === FRAME_HEADERS[name]);
  } catch {
    return undefined;
  }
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
  const headers = await headersMatch(frameUrl, timeoutMs);
  // Nothing is framed from a server that sends the wrong headers, so no bad copy gets cached.
  if (headers === false) return 'wrong-headers';
  const urls = probeUrls(frameUrl);
  const [probe, control] = await Promise.allSettled([
    reaches(urls.probe, timeoutMs),
    reaches(urls.control, timeoutMs),
  ]);
  // A request that got through decides, whatever happened to the control.
  if (probe.status === 'fulfilled' && probe.value) return 'not-enforced';
  const proven = probe.status === 'fulfilled' && control.status === 'fulfilled' && control.value;
  return headers && proven ? 'contained' : 'inconclusive';
}

/** What a proof holds for: this exact browser build and this exact frame. */
async function proofFor(frameUrl: string): Promise<string | undefined> {
  const agent = (
    navigator as {
      userAgentData?: { getHighEntropyValues(hints: string[]): Promise<Record<string, unknown>> };
    }
  ).userAgentData;
  const values = await agent?.getHighEntropyValues(['fullVersionList']);
  return values && JSON.stringify([values.fullVersionList, frameUrl]);
}

/**
 * True only when containment is proven, now or, if it cannot be checked now (offline), by an earlier
 * check of this browser build and frame. A clear answer is kept for the page's life.
 */
export function containmentCheck(options: ContainmentOptions): () => Promise<boolean> {
  let kept: Promise<boolean> | undefined;

  async function check(): Promise<boolean> {
    const [result, proof] = await Promise.all([
      probeContainment(options),
      proofFor(options.frameUrl),
    ]);
    if (result === 'inconclusive') {
      // Ask again next time.
      kept = undefined;
      return proof !== undefined && localStorage.getItem(PROOF_KEY) === proof;
    }
    if (result === 'contained' && proof) localStorage.setItem(PROOF_KEY, proof);
    else localStorage.removeItem(PROOF_KEY);
    return result === 'contained';
  }

  return () => (kept ??= check());
}
