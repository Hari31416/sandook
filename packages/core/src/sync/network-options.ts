// The user's own servers, checked before anything is contacted.
import { SdkError } from '@sandook/sdk';
import { DEFAULT_ICE_SERVERS, DEFAULT_RELAYS, type IceServer } from '@sandook/sync';
import type { NetworkOptions } from '../core.js';

const MAX_RELAYS = 20;

function relay(text: string): string {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : undefined;
  const local = url?.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (!url || (url.protocol !== 'wss:' && !local)) {
    throw new SdkError('invalid', `"${text}" is not a relay address. They start with wss://.`);
  }
  return url.href;
}

function iceServer({ urls, username, credential }: IceServer): IceServer {
  if (!/^(stuns?|turns?):[^\s]+$/.test(urls)) {
    throw new SdkError('invalid', `"${urls}" is not a STUN or TURN address.`);
  }
  if (urls.startsWith('turn') && (!username || !credential)) {
    throw new SdkError('invalid', 'A TURN server needs a user name and a password.');
  }
  return { urls, ...(username && { username }), ...(credential && { credential }) };
}

/** An empty list of relays means the default. An empty list of ICE servers means none. */
export function readNetwork({ relays = [], iceServers }: NetworkOptions = {}) {
  if (relays.length > MAX_RELAYS) throw new SdkError('invalid', 'That is too many relays.');
  return {
    relays: relays.length > 0 ? [...new Set(relays.map(relay))] : DEFAULT_RELAYS,
    iceServers: iceServers?.map(iceServer) ?? DEFAULT_ICE_SERVERS,
  };
}
