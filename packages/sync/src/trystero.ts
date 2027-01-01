// WebRTC connections, set up through Nostr relays by Trystero. Only this file uses it.
import { joinRoom } from '@trystero-p2p/nostr';
import type { Channel } from './messages.js';
import type { Network, NetworkProblem } from './network.js';

/** One message. A larger one is refused before it is read. */
const MAX_BYTES = 64 * 1024 * 1024;
/** Messages that may arrive ahead of an earlier one. A sender keeps far fewer on their way. */
const MAX_EARLY = 1000;

/** Trystero does not promise order between large and small messages, so each has a number. */
interface Envelope {
  n: number;
  /** The message, when the payload is its bytes. */
  m?: object;
}

export const network: Network = {
  join({ room: name, password, relays, iceServers }) {
    const room = joinRoom(
      {
        appId: 'sandook',
        password,
        // Its default keeps a key in IndexedDB, which only core may use.
        identity: 'none',
        relayConfig: { urls: relays, warnOnRelayFailure: false },
        rtcConfig: { iceServers },
      },
      name,
    );
    const action = room.makeAction('m');
    const peers = new Map<string, ReturnType<typeof open>>();
    const joined = new Set<(channel: Channel<object>) => void>();
    const problems = new Set<(problem: NetworkProblem) => void>();

    function open(peer: string) {
      const listeners = new Set<(message: unknown, bytes?: Uint8Array) => void>();
      const closers = new Set<() => void>();
      const early = new Map<number, [unknown, Uint8Array | undefined]>();
      let expected = 0;
      let sent = 0;
      let closed = false;

      const close = () => {
        if (closed) return;
        closed = true;
        early.clear();
        for (const fn of [...closers]) fn();
      };
      const flush = () => {
        // Kept until someone listens, as the first message can come before that.
        while (listeners.size > 0 && !closed) {
          const next = early.get(expected);
          if (!next) return;
          early.delete(expected++);
          for (const fn of [...listeners]) fn(...next);
        }
      };
      const channel: Channel<object> = {
        async send(message, bytes) {
          if (closed) throw new Error('the connection is closed');
          const envelope: Envelope = { n: sent++, ...(bytes && { m: message }) };
          await action.send((bytes ?? message) as never, {
            target: peer,
            metadata: envelope as never,
          });
        },
        onMessage(fn) {
          listeners.add(fn);
          flush();
          return () => void listeners.delete(fn);
        },
        onClose(fn) {
          closers.add(fn);
          return () => void closers.delete(fn);
        },
        close,
      };
      return {
        channel,
        receive(data: unknown, envelope: unknown) {
          const { n, m } = (envelope ?? {}) as Partial<Envelope>;
          if (closed) return;
          if (!Number.isSafeInteger(n) || (n as number) < expected || early.size >= MAX_EARLY) {
            return close();
          }
          const binary = data instanceof Uint8Array;
          early.set(n as number, binary ? [m, data] : [data, undefined]);
          flush();
        },
      };
    }
    /** A message can arrive before its sender is announced. */
    const peerOf = (id: string) => {
      const found = peers.get(id) ?? open(id);
      peers.set(id, found);
      return found;
    };

    action.onReceive(({ byteLength }) => byteLength <= MAX_BYTES);
    action.onMessage((data, { peerId, metadata }) => peerOf(peerId).receive(data, metadata));
    room.onPeerJoin(({ peerId }) => {
      const { channel } = peerOf(peerId);
      for (const fn of joined) fn(channel);
    });
    room.onPeerLeave(({ peerId }) => {
      peers.get(peerId)?.channel.close();
      peers.delete(peerId);
    });
    room.onError(({ code }) => {
      const problem =
        code === 'relay-failed' ? 'relays' : code === 'peer-connect-failed' ? 'blocked' : undefined;
      if (problem) for (const fn of problems) fn(problem);
    });

    return {
      onPeer: (fn) => void joined.add(fn),
      onProblem: (fn) => void problems.add(fn),
      async leave() {
        joined.clear();
        for (const { channel } of peers.values()) channel.close();
        peers.clear();
        await room.leave();
      },
    };
  },
};
