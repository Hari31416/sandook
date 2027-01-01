// `sdk.net`: requests to the hosts in an app's manifest, made from the shell's page.
import { SdkError, type Net, type NetRequest, type NetworkAccess } from '@sandook/sdk';
import { readBody } from './http.js';
import type { Fetch } from './plugins/download.js';
import { createLimiter } from './plugins/limiter.js';

const MAX_BODY_BYTES = 50 * 1024 * 1024;
const MAX_URL = 8 * 1024;
const MAX_HEADERS_LENGTH = 16 * 1024;
const TIMEOUT_MS = 2 * 60_000;
const METHODS: readonly unknown[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

export interface NetOptions {
  /** What the user approved. Read for every request, since an update or a removal can change it. */
  allowed(): readonly NetworkAccess[] | undefined;
  fetch?: Fetch | undefined;
  timeoutMs?: number;
}

/** What an offer changes about the hosts of an installed plugin. */
export function hostChanges(
  before: readonly NetworkAccess[] = [],
  after: readonly NetworkAccess[] = [],
): Record<string, 'added' | 'changed'> {
  const changes: Record<string, 'added' | 'changed'> = {};
  for (const { host, why } of after) {
    const old = before.find((access) => access.host === host);
    if (!old) changes[host] = 'added';
    else if (old.why !== why) changes[host] = 'changed';
  }
  return changes;
}

const invalid = (message: string) => new SdkError('invalid', message);

function checkAddress(address: unknown, allowed: readonly NetworkAccess[] = []): string {
  if (typeof address !== 'string' || address.length > MAX_URL || !URL.canParse(address)) {
    throw invalid('Expected a full address, such as https://api.example.com/.');
  }
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new SdkError('denied', 'Only plain https addresses are allowed.');
  }
  if (!allowed.some(({ host }) => host === url.hostname)) {
    throw new SdkError('denied', `The manifest does not list ${url.hostname} under "network".`);
  }
  return url.href;
}

/** The options may come from plugin code, so their types are not trusted. */
function checkRequest({ method = 'GET', headers = {}, body }: NetRequest): RequestInit {
  if (!METHODS.includes(method)) throw invalid('Unknown method.');
  if (body !== undefined) {
    if (typeof body !== 'string' && !(body instanceof Blob)) {
      throw invalid('A body is a string or a Blob.');
    }
    if (method === 'GET' || method === 'HEAD') throw invalid(`${method} takes no body.`);
    const size = typeof body === 'string' ? body.length : body.size;
    if (size > MAX_BODY_BYTES) throw new SdkError('quota', 'A request is limited to 50 MB.');
  }
  const pairs = Object.entries(headers);
  if (!pairs.every(([, value]) => typeof value === 'string')) {
    throw invalid('A header is a string.');
  }
  if (pairs.flat().join('').length > MAX_HEADERS_LENGTH) throw invalid('The headers are too long.');
  try {
    new Headers(pairs);
  } catch {
    throw invalid('A header has a character that is not allowed.');
  }
  return { method, headers: pairs, ...(body !== undefined && { body }) };
}

export function createNet({
  allowed,
  fetch: fetcher = (url, init) => fetch(url, init),
  timeoutMs = TIMEOUT_MS,
}: NetOptions): Net {
  // Well below the calls a plugin may have in flight, so slow services never block its records.
  const limiter = createLimiter(6, 26);

  async function request(address: string, options: NetRequest) {
    // Again when its turn comes: the plugin may have been removed while it waited.
    const url = checkAddress(address, allowed());
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetcher(url, {
        ...checkRequest(options),
        mode: 'cors',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal,
      });
      const tooLarge = () => new SdkError('quota', 'An answer is limited to 50 MB.');
      const body = await readBody(response, MAX_BODY_BYTES, tooLarge);
      return { status: response.status, headers: Object.fromEntries(response.headers), body };
    } catch (error) {
      if (error instanceof SdkError) throw error;
      if (signal.aborted) throw new SdkError('cancelled', 'The service took too long.');
      throw new SdkError(
        'network',
        'There was no answer. You may be offline, or the service does not accept requests from here.',
      );
    }
  }

  return {
    fetch: async (address, options = {}) => {
      checkAddress(address, allowed());
      checkRequest(options);
      return new Promise((resolve, reject) => {
        const queued = limiter.add({}, () => request(address, options).then(resolve, reject));
        if (!queued) reject(new SdkError('quota', 'Too many requests are waiting.'));
      });
    },
  };
}
