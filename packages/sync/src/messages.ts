// "The exchange" in docs/contracts.md. Everything that arrives passes `readMessage` first.
import type { CollectionDigest, SyncedState } from './store.js';

export const PROTOCOL = 1;
export const BUCKETS = 256;
/** Bytes of file content in one message. */
export const PIECE = 256 * 1024;

/** The steps of a round after which a side says that it sent all. */
export type Step = 'buckets' | 'records' | 'states';
export type ByeReason = 'unlinked' | 'protocol';

export interface Hello {
  t: 'hello';
  protocol: number;
  device: string;
  name: string;
  /** Names to show for apps the other side does not have. */
  apps: Record<string, string>;
}

export type Message =
  | Hello
  | { t: 'collections'; round: number; list: CollectionDigest[] }
  | { t: 'buckets'; app: string; collection: string; digests: string[] }
  | {
      t: 'records';
      app: string;
      collection: string;
      bucket: number;
      list: [id: string, digest: string][];
    }
  | { t: 'states'; states: SyncedState[] }
  | { t: 'end'; round: number; step: Step }
  /** How many `states` messages have been stored so far. */
  | { t: 'applied'; count: number }
  /** Asks for one piece. The answer is that piece, or `gone`. */
  | { t: 'want'; hash: string; at: number }
  /** With the bytes. */
  | { t: 'piece'; hash: string; at: number }
  | { t: 'gone'; hash: string }
  /** This content arrived here, for a device that was told `gone`. */
  | { t: 'have'; hash: string }
  | { t: 'bye'; reason: ByeReason };

/** A live connection to one device. Messages arrive whole and in order. */
export interface Channel<M extends object = Message> {
  /** Resolves when there is room for more. */
  send(message: M, bytes?: Uint8Array): Promise<void>;
  onMessage(fn: (message: unknown, bytes?: Uint8Array) => void): () => void;
  /** Called once, for either side. */
  onClose(fn: () => void): () => void;
  close(): void;
}

const MAX_NAME = 200;
const MAX_LIST = 2_000_000;
const MAX_APPS = 10_000;
/** Far more than a sender puts in one message. */
const MAX_STATES = 10_000;

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isDigest = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
const isHash = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isList = (value: unknown, max: number): value is unknown[] =>
  Array.isArray(value) && value.length <= max;

const checks: { [T in Message['t']]: (m: Fields) => boolean } = {
  hello: (m) =>
    isCount(m.protocol) &&
    isText(m.device) &&
    typeof m.name === 'string' &&
    isObject(m.apps) &&
    Object.keys(m.apps).length <= MAX_APPS &&
    Object.values(m.apps).every((name) => typeof name === 'string'),
  collections: (m) =>
    isCount(m.round) &&
    isList(m.list, MAX_LIST) &&
    m.list.every((c) => isObject(c) && isText(c.app) && isText(c.collection) && isDigest(c.digest)),
  buckets: (m) =>
    isText(m.app) &&
    isText(m.collection) &&
    isList(m.digests, BUCKETS) &&
    m.digests.length === BUCKETS &&
    m.digests.every((digest) => digest === '' || isDigest(digest)),
  records: (m) =>
    isText(m.app) &&
    isText(m.collection) &&
    isCount(m.bucket) &&
    m.bucket < BUCKETS &&
    isList(m.list, MAX_LIST) &&
    m.list.every((r) => isList(r, 2) && isText(r[0]) && isDigest(r[1])),
  // The store checks each state, and skips the broken ones.
  states: (m) => isList(m.states, MAX_STATES),
  end: (m) => isCount(m.round) && ['buckets', 'records', 'states'].includes(m.step as string),
  applied: (m) => isCount(m.count),
  want: (m) => isHash(m.hash) && isCount(m.at),
  piece: (m) => isHash(m.hash) && isCount(m.at),
  gone: (m) => isHash(m.hash),
  have: (m) => isHash(m.hash),
  bye: (m) => m.reason === 'unlinked' || m.reason === 'protocol',
};

/** Undefined for a type this version does not know. Throws if a known one is malformed. */
export function readMessage(input: unknown): Message | undefined {
  if (!isObject(input) || typeof input.t !== 'string') throw new Error('this is not a message');
  if (!Object.hasOwn(checks, input.t)) return undefined;
  if (!checks[input.t as Message['t']](input)) throw new Error(`a malformed "${input.t}" message`);
  const message = input as unknown as Message;
  return message.t === 'hello' ? { ...message, name: message.name.slice(0, MAX_NAME) } : message;
}
