// Making a link: "Links" in docs/contracts.md. Both devices enter a room named after the code, the
// one that showed it asks its user, and then sends the key of the new link.
import { derive, isKey, newKey } from './codes.js';
import { PROTOCOL, type Channel } from './messages.js';
import type { IceServer, Network, Room } from './network.js';
import type { Timers } from './store.js';

export const CODE_LIFETIME_MS = 10 * 60_000;
/** For the device that enters the code. The other one is waiting already. */
const FIND_MS = 60_000;
/** For the last message to leave before the room does. */
const GRACE_MS = 3000;
const MAX_NAME = 100;

export type PairingProblem =
  | 'cancelled'
  | 'refused'
  /** Nobody entered the code in time, or nobody is waiting with it. */
  | 'expired'
  | 'second-device'
  | 'same-device'
  | 'update-here'
  | 'update-there'
  | 'relays'
  | 'blocked'
  | 'lost';

export class PairingError extends Error {
  constructor(readonly problem: PairingProblem) {
    super(problem);
  }
}

export interface Link {
  id: string;
  key: string;
  /** The other device's ID and its name when the link was made. */
  device: string;
  name: string;
  relays: string[];
  iceServers: IceServer[];
}

export interface PairingOptions {
  code: string;
  network: Network;
  relays: string[];
  iceServers: IceServer[];
  self: { device: string; name: string };
  timers: Timers;
  signal: AbortSignal;
  /** Keeps the link. Called before the other device is told that it worked. */
  save(link: Link): Promise<void>;
}

type Fields = Record<string, unknown>;
const fieldsOf = (input: unknown): Fields =>
  typeof input === 'object' && input !== null ? (input as Fields) : {};
const nameOf = (value: unknown) => (typeof value === 'string' ? value.slice(0, MAX_NAME) : '');
const isProblem = (value: unknown): value is PairingProblem =>
  ['refused', 'second-device', 'same-device', 'update-here', 'update-there'].includes(
    value as string,
  );

/** Runs one side in the code's room until `settle` or a problem ends it. */
async function inRoom(
  options: PairingOptions,
  lifetime: number,
  run: (room: {
    settle(link: Link): void;
    fail(problem: PairingProblem | Error): void;
    /** Ends it here and tells every device in the room why. */
    refuse(problem: PairingProblem, theirs?: PairingProblem): void;
    onPeer(fn: (channel: Channel<object>) => void): void;
    ended(): boolean;
  }) => void,
): Promise<Link> {
  const { network, relays, iceServers, signal, timers } = options;
  if (signal.aborted) throw new PairingError('cancelled');
  const { room: name, password } = await derive('code', options.code);
  const channels = new Set<Channel<object>>();
  let room: Room | undefined;
  let done = false;
  let stop = () => {};
  const abort = new AbortController();
  try {
    return await new Promise<Link>((resolve, reject) => {
      const fail = (problem: PairingProblem | Error) => {
        done = true;
        reject(problem instanceof Error ? problem : new PairingError(problem));
      };
      signal.addEventListener('abort', () => fail('cancelled'), { signal: abort.signal });
      stop = timers.after(lifetime, () => fail('expired'));
      room = network.join({ room: name, password, relays, iceServers });
      room.onProblem(fail);
      run({
        settle(link) {
          done = true;
          resolve(link);
        },
        fail,
        refuse(problem, theirs = problem) {
          done = true;
          const told = [...channels].map((channel) =>
            channel.send({ t: 'refused', reason: theirs }).catch(() => undefined),
          );
          void Promise.all(told).then(() => fail(problem));
        },
        onPeer: (fn) =>
          room?.onPeer((channel) => {
            channels.add(channel);
            channel.onClose(() => channels.delete(channel));
            if (!done) fn(channel);
          }),
        ended: () => done,
      });
    });
  } finally {
    done = true;
    abort.abort();
    stop();
    // Not awaited: the caller need not wait for the last message to get out.
    void Promise.race([
      Promise.all(
        [...channels].map((channel) => new Promise<void>((left) => channel.onClose(() => left()))),
      ),
      new Promise<void>((resolve) => timers.after(GRACE_MS, resolve)),
    ]).then(() => room?.leave().catch(() => undefined));
  }
}

/** What to say here, and what to tell the other device. */
const versionProblem = (protocol: unknown): [PairingProblem, PairingProblem] =>
  Number(protocol) > PROTOCOL ? ['update-here', 'update-there'] : ['update-there', 'update-here'];

/** The device that shows the code. */
export function offerPairing(
  options: PairingOptions & { confirm(device: { name: string }): Promise<boolean> },
): Promise<Link> {
  const { self } = options;
  return inRoom(options, CODE_LIFETIME_MS, ({ settle, fail, refuse, onPeer, ended }) => {
    let peers = 0;
    let sent: Link | undefined;

    async function asked(channel: Channel<object>, message: Fields): Promise<void> {
      if (message.protocol !== PROTOCOL) return refuse(...versionProblem(message.protocol));
      if (typeof message.device !== 'string' || !message.device) return refuse('refused');
      if (message.device === self.device) return refuse('same-device');
      const name = nameOf(message.name);
      if (!(await options.confirm({ name }))) return refuse('refused');
      if (ended()) return;
      const key = newKey();
      const { id } = await derive('link', key);
      const { relays, iceServers } = options;
      sent = { id, key, device: message.device, name, relays, iceServers };
      await channel.send({ t: 'link', key, ...self });
    }

    onPeer((channel) => {
      // Someone else has the code. Which of the two is the user's cannot be told.
      if (++peers > 1 && !sent) return refuse('second-device');
      let joined = false;
      channel.onClose(() => {
        if (joined && !ended()) fail('lost');
        else peers--;
      });
      channel.onMessage((input) => {
        const message = fieldsOf(input);
        if (ended()) return;
        if (message.t === 'join' && !joined) {
          joined = true;
          asked(channel, message).catch(fail);
        } else if (message.t === 'linked' && joined && sent) {
          const link = sent;
          options.save(link).then(() => settle(link), fail);
        }
      });
    });
  });
}

/** The device where the code is entered. */
export function acceptPairing(options: PairingOptions): Promise<Link> {
  const { self, timers } = options;
  return inRoom(options, CODE_LIFETIME_MS, ({ settle, fail, refuse, onPeer, ended }) => {
    let peers = 0;
    const stop = timers.after(FIND_MS, () => {
      if (peers === 0) fail('expired');
    });
    onPeer((channel) => {
      stop();
      // The other one could pretend to be the device that showed the code.
      if (++peers > 1) return refuse('second-device');
      channel.onClose(() => {
        if (!ended()) fail('lost');
      });
      channel.onMessage((input) => {
        const message = fieldsOf(input);
        if (ended()) return;
        if (message.t === 'refused') {
          return fail(isProblem(message.reason) ? message.reason : 'refused');
        }
        if (message.t !== 'link') return;
        const { key, device } = message;
        if (!isKey(key) || typeof device !== 'string' || !device) return fail('lost');
        if (device === self.device) return fail('same-device');
        const { relays, iceServers } = options;
        derive('link', key)
          .then(async ({ id }) => {
            const link = { id, key, device, name: nameOf(message.name), relays, iceServers };
            await options.save(link);
            await channel.send({ t: 'linked' });
            settle(link);
          })
          .catch(fail);
      });
      channel.send({ t: 'join', protocol: PROTOCOL, ...self }).catch(fail);
    });
  });
}
