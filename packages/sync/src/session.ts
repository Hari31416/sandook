// One connection to one linked device. Both sides run the same code.
//
// What arrives is handled one message at a time. States go out through a separate queue, which may
// wait for the other side to store earlier ones. If they shared a queue, two devices that both had
// much to send would wait for each other forever.
//
// A round compares everything. This is how B's data reaches A, and A's goes to B the same way at
// the same time:
//   A sends its collections. B answers with its buckets for those that differ.
//   A answers with the records it has in the buckets that differ. B sends the states A lacks.
import {
  BUCKETS,
  PROTOCOL,
  readMessage,
  type ByeReason,
  type Channel,
  type Hello,
  type Message,
} from './messages.js';
import type {
  AppChanges,
  FileStore,
  Pair,
  RecordRef,
  SyncStore,
  Timers,
  WantedFile,
} from './store.js';
import { createTransfer, type FetchResult } from './transfer.js';

/** One `states` message: this many, or this much JSON. */
const MAX_STATES = 500;
const MAX_CHARS = 1_000_000;
/** `states` messages the other side has not stored yet. */
const WINDOW = 4;
/** Changes made close together travel together. */
const LIVE_DELAY_MS = 300;

export type LinkState = 'connecting' | 'comparing' | 'sending' | 'up-to-date' | 'failed' | 'closed';

export type FailReason =
  | 'update-here'
  | 'update-there'
  /** Both have one device ID, as a copied browser profile does. Their edits cannot be told apart. */
  | 'same-device'
  | 'quota'
  | 'error';

export interface SessionStatus {
  state: LinkState;
  reason?: FailReason;
  /** Records sent or about to be, which the other side has not stored yet. */
  waiting: number;
  /** Inputs that were not records. */
  skipped: number;
}

export interface SessionOptions {
  link: string;
  channel: Channel;
  store: SyncStore;
  files: FileStore;
  timers: Timers;
  hello(): Promise<Omit<Hello, 't' | 'protocol'>>;
  onHello(hello: Hello): void;
  /** What arrived and changed something here. */
  onTouched(touched: RecordRef[]): void;
  onChanges(changes: AppChanges[]): void;
  onStatus(status: SessionStatus): void;
  /** The other device has content it may have lacked before. */
  onAvailable(hash: string): void;
  /** The other device removed the link. */
  onUnlinked(): void;
}

export interface Session {
  /** Sends these records as they are by then. */
  push(refs: RecordRef[]): void;
  /** Compares everything again. */
  compare(): void;
  /** Gets one file. One at a time. */
  fetch(file: WantedFile, onProgress: (bytes: number) => void): Promise<FetchResult>;
  /** Says that this content is here now. */
  announce(hash: string): void;
  status(): SessionStatus;
  close(reason?: ByeReason): void;
}

type Job = { ids: string[]; app: string; collection: string } | { endOf: number };

const groupKey = (app: string, collection: string) => JSON.stringify([app, collection]);

export function openSession(options: SessionOptions): Session {
  const { link, channel, store, timers } = options;
  let state: LinkState = 'connecting';
  let reason: FailReason | undefined;
  let skipped = 0;
  let reported = '';

  let greeted = false;
  let round = 0;
  /** In this round: the other side has all of ours on its way, and we have stored all of theirs. */
  let sentAll = false;
  let gotAll = false;
  /** Buckets asked for in this round, with the digest the other side had. */
  let asked: { app: string; collection: string; bucket: number; theirs: string }[] = [];

  const jobs: Job[] = [];
  const live = new Map<string, Set<string>>();
  let stopLive: (() => void) | undefined;
  let pumping = false;
  /** Records in each `states` message that is not stored yet. */
  const unconfirmed: number[] = [];
  let sent = 0;
  let confirmed = 0;
  let stored = 0;
  let room: (() => void) | undefined;

  let inbox: Promise<void> = Promise.resolve();
  const ended = () => state === 'failed' || state === 'closed';
  const send = async (message: Message, bytes?: Uint8Array) => {
    if (!ended()) await channel.send(message, bytes);
  };

  function status(): SessionStatus {
    let waiting = unconfirmed.reduce((sum, count) => sum + count, 0);
    for (const job of jobs) if ('ids' in job) waiting += job.ids.length;
    for (const ids of live.values()) waiting += ids.size;
    return { state, ...(reason && { reason }), waiting, skipped };
  }

  function report() {
    if (!ended() && greeted) {
      const comparing = !sentAll || !gotAll;
      const busy = pumping || jobs.length > 0 || live.size > 0 || unconfirmed.length > 0;
      state = comparing ? 'comparing' : busy ? 'sending' : 'up-to-date';
    }
    const now = status();
    const text = JSON.stringify(now);
    if (text === reported) return;
    reported = text;
    options.onStatus(now);
  }

  function finish(next: 'failed' | 'closed', why?: FailReason) {
    if (ended()) return;
    state = next;
    reason = why;
    jobs.length = 0;
    live.clear();
    unconfirmed.length = 0;
    stopLive?.();
    room?.();
    transfer.stop();
    offMessage();
    offClose();
    channel.close();
    report();
  }

  function fail(error: unknown) {
    if (ended()) return;
    const quota = (error as { code?: unknown } | undefined)?.code === 'quota';
    if (!quota) console.error(error);
    finish('failed', quota ? 'quota' : 'error');
  }

  const transfer = createTransfer(options.files, send, fail);

  /** Sends states in order, never more ahead of the other side than the window. */
  async function pump(): Promise<void> {
    if (pumping) return;
    pumping = true;
    try {
      for (let job = jobs.shift(); job && !ended(); job = jobs.shift()) {
        if ('endOf' in job) {
          if (job.endOf !== round) continue;
          await send({ t: 'end', round, step: 'states' });
          if (job.endOf === round) sentAll = true;
          continue;
        }
        const states = await store.states(job.app, job.collection, job.ids);
        for (let at = 0; at < states.length && !ended();) {
          let end = at;
          let chars = 0;
          while (end < states.length && end - at < MAX_STATES) {
            chars += JSON.stringify(states[end]).length;
            if (chars > MAX_CHARS && end > at) break;
            end++;
          }
          while (sent - confirmed >= WINDOW && !ended()) {
            await new Promise<void>((resolve) => (room = resolve));
          }
          if (ended()) return;
          const batch = states.slice(at, end);
          sent++;
          unconfirmed.push(batch.length);
          report();
          await send({ t: 'states', states: batch });
          at = end;
        }
      }
    } catch (error) {
      fail(error);
    } finally {
      pumping = false;
      report();
    }
  }

  function queue(app: string, collection: string, ids: string[]) {
    for (let at = 0; at < ids.length; at += MAX_STATES) {
      jobs.push({ app, collection, ids: ids.slice(at, at + MAX_STATES) });
    }
  }

  function flushLive() {
    stopLive = undefined;
    for (const [key, ids] of live) {
      const [app, collection] = JSON.parse(key) as [string, string];
      queue(app, collection, [...ids]);
    }
    live.clear();
    void pump();
  }

  async function startRound(next: number): Promise<void> {
    round = next;
    sentAll = false;
    gotAll = false;
    asked = [];
    report();
    await send({ t: 'collections', round, list: await store.collections() });
  }

  /** Remembers what was merged, so buckets that stay different are not exchanged every time. */
  async function savePairs(): Promise<void> {
    const groups = new Map<string, typeof asked>();
    for (const each of asked) {
      const key = groupKey(each.app, each.collection);
      groups.set(key, [...(groups.get(key) ?? []), each]);
    }
    asked = [];
    for (const [key, buckets] of groups) {
      const [app, collection] = JSON.parse(key) as [string, string];
      const mine = await store.buckets(app, collection);
      const pairs = new Map<number, Pair>();
      for (const { bucket, theirs } of buckets) {
        const digest = mine[bucket];
        if (digest !== undefined && digest !== theirs) pairs.set(bucket, [digest, theirs]);
      }
      if (pairs.size > 0) await store.savePairs(link, app, collection, pairs);
    }
  }

  async function receive(message: Message, bytes?: Uint8Array): Promise<void> {
    if (message.t === 'hello') {
      if (greeted) throw new Error('a second hello');
      if (message.protocol !== PROTOCOL) {
        await send({ t: 'bye', reason: 'protocol' });
        return finish('failed', message.protocol > PROTOCOL ? 'update-here' : 'update-there');
      }
      if (message.device === (await options.hello()).device) return finish('failed', 'same-device');
      greeted = true;
      options.onHello(message);
      // The other side may already have started one.
      if (round === 0) await startRound(1);
      return;
    }
    if (!greeted) throw new Error('a message before the hello');

    switch (message.t) {
      case 'want':
      case 'piece':
      case 'gone':
        return transfer.receive(message, bytes);
      case 'have':
        return options.onAvailable(message.hash);
      case 'collections': {
        if (message.round < round) return;
        // Data only flows towards the side that asks, so a round needs both lists.
        if (message.round > round) await startRound(message.round);
        const key = (c: { app: string; collection: string }) => groupKey(c.app, c.collection);
        const theirs = new Map(message.list.map((each) => [key(each), each.digest]));
        const mine = new Map((await store.collections()).map((each) => [key(each), each.digest]));
        for (const each of new Set([...mine.keys(), ...theirs.keys()])) {
          if (mine.get(each) === theirs.get(each)) continue;
          const [app, collection] = JSON.parse(each) as [string, string];
          const digests = await store.buckets(app, collection);
          if (digests.length === BUCKETS) {
            await send({ t: 'buckets', app, collection, digests });
          }
        }
        return send({ t: 'end', round: message.round, step: 'buckets' });
      }

      case 'buckets': {
        const { app, collection, digests } = message;
        const mine = await store.buckets(app, collection);
        if (mine.length !== BUCKETS) return;
        const known = await store.pairs(link, app, collection);
        for (const [bucket, theirs] of digests.entries()) {
          // With nothing on their side there is nothing to ask for.
          if (theirs === '' || theirs === mine[bucket]) continue;
          const pair = known.get(bucket);
          if (pair && pair[0] === mine[bucket] && pair[1] === theirs) continue;
          asked.push({ app, collection, bucket, theirs });
          const list = await store.records(app, collection, bucket);
          await send({ t: 'records', app, collection, bucket, list });
        }
        return;
      }

      case 'records': {
        const { app, collection, bucket, list } = message;
        const theirs = new Map(list);
        const mine = await store.records(app, collection, bucket);
        queue(
          app,
          collection,
          mine.filter(([id, digest]) => theirs.get(id) !== digest).map(([id]) => id),
        );
        void pump();
        return;
      }

      case 'states': {
        const result = await store.apply(message.states);
        skipped += result.skipped;
        await send({ t: 'applied', count: ++stored });
        if (result.touched.length > 0) options.onTouched(result.touched);
        if (result.changes.length > 0) options.onChanges(result.changes);
        return;
      }

      case 'end': {
        if (message.round !== round) return;
        if (message.step === 'buckets') return send({ t: 'end', round, step: 'records' });
        if (message.step === 'records') {
          jobs.push({ endOf: round });
          void pump();
          return;
        }
        await savePairs();
        gotAll = true;
        return;
      }
    }
  }

  const offMessage = channel.onMessage((input, bytes) => {
    let message: Message | undefined;
    try {
      message = readMessage(input);
    } catch (error) {
      return fail(error);
    }
    if (!message || ended()) return;
    // These two do not wait their turn: sending may be waiting for the first.
    if (message.t === 'applied') {
      if (message.count > sent || message.count < confirmed) return fail(new Error('a bad count'));
      unconfirmed.splice(0, message.count - confirmed);
      confirmed = message.count;
      room?.();
      return report();
    }
    if (message.t === 'bye') {
      if (message.reason === 'unlinked') {
        finish('closed');
        options.onUnlinked();
      }
      // With "protocol", the hello on its way says who needs the update.
      return;
    }
    const next = message;
    inbox = inbox
      .then(async () => {
        if (!ended()) await receive(next, bytes);
      })
      .then(report)
      .catch(fail);
  });
  const offClose = channel.onClose(() => finish('closed'));

  void options
    .hello()
    .then((hello) => send({ t: 'hello', protocol: PROTOCOL, ...hello }))
    .catch(fail);

  return {
    push(refs) {
      if (ended()) return;
      for (const { app, collection, id } of refs) {
        const key = groupKey(app, collection);
        const ids = live.get(key) ?? new Set();
        live.set(key, ids.add(id));
      }
      // Before the first round, comparing will find these.
      if (round === 0) return live.clear();
      stopLive ??= timers.after(LIVE_DELAY_MS, flushLive);
      report();
    },
    compare() {
      if (ended() || round === 0) return;
      inbox = inbox
        .then(async () => {
          if (!ended()) await startRound(round + 1);
        })
        .catch(fail);
    },
    async fetch(file, onProgress) {
      if (ended() || !greeted) return 'closed';
      try {
        return await transfer.fetch(file, onProgress);
      } catch (error) {
        fail(error);
        return 'closed';
      }
    },
    announce: (hash) => void send({ t: 'have', hash }).catch(fail),
    status,
    close(why) {
      if (ended()) return;
      const closing = why ? channel.send({ t: 'bye', reason: why }).catch(() => undefined) : null;
      if (closing) void closing.then(() => finish('closed'));
      else finish('closed');
    },
  };
}
