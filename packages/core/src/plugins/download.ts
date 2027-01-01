// Fetches a plugin's files. Everything from the network is untrusted.
import { parseManifest, SdkError, type Manifest } from '@sandook/sdk';
import type { PluginFileName, PluginFiles } from './store.js';

const MAX_BYTES = {
  manifest: 64 * 1024,
  ui: 10 * 1024 * 1024,
  logic: 10 * 1024 * 1024,
  icon: 256 * 1024,
};
const TIMEOUT_MS = 15_000;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Downloaded {
  manifest: Manifest;
  ignored: string[];
  files: PluginFiles;
  hashes: Partial<Record<PluginFileName, string>>;
}

/** https anywhere, and http on localhost for development. Returns the form used as the key. */
export function pluginUrl(input: string): string {
  if (!URL.canParse(input)) throw new SdkError('invalid', 'Enter the URL of a manifest.');
  const url = new URL(input);
  const local = url.protocol === 'http:' && url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !local) {
    throw new SdkError('invalid', 'A plugin is installed from an https address.');
  }
  if (url.username || url.password) {
    throw new SdkError('invalid', 'The address must not contain a password.');
  }
  url.hash = '';
  return url.href;
}

async function get(url: string, maxBytes: number, fetcher: Fetch) {
  const tooLarge = () => new SdkError('invalid', 'A plugin file is too large.');
  try {
    const response = await fetcher(url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const final = response.url || url;
    if (new URL(final).origin !== new URL(url).origin) {
      await response.body?.cancel();
      throw new SdkError('invalid', 'The address redirects to another site.');
    }
    if (!response.ok || !response.body) {
      throw new SdkError('not-found', `The server answered ${response.status}.`);
    }
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
    return { bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()), url: final };
  } catch (error) {
    if (error instanceof SdkError) throw error;
    throw new SdkError('not-found', 'Could not download the plugin.');
  }
}

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A path under the manifest's folder. */
function beside(manifestUrl: string, path: string): string {
  const folder = new URL('.', manifestUrl);
  const url = new URL(path, folder);
  if (url.origin !== folder.origin || !url.pathname.startsWith(folder.pathname)) {
    throw new SdkError('invalid', 'A plugin file is outside the manifest’s folder.');
  }
  return url.href;
}

export async function download(manifestUrl: string, fetcher: Fetch): Promise<Downloaded> {
  const source = await get(manifestUrl, MAX_BYTES.manifest, fetcher);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(source.bytes));
  } catch {
    throw new SdkError('invalid', 'The manifest is not JSON.');
  }
  const parsed = parseManifest(json);
  if (!parsed.ok) throw new SdkError('invalid', parsed.problems.slice(0, 5).join('; '));

  const { manifest, ignored } = parsed;
  const paths = { ui: manifest.entry.ui, logic: manifest.entry.logic, icon: manifest.icon };
  const result: Downloaded = { manifest, ignored, files: {}, hashes: {} };
  for (const name of ['ui', 'logic', 'icon'] as const) {
    const path = paths[name];
    if (path === undefined) continue;
    const { bytes } = await get(beside(source.url, path), MAX_BYTES[name], fetcher);
    result.files[name] = bytes;
    result.hashes[name] = await sha256(bytes);
  }
  return result;
}
