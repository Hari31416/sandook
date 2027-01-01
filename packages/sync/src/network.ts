// How two devices that know the same room name and password find each other.
import type { Channel } from './messages.js';

export interface RoomOptions {
  room: string;
  password: string;
  relays: string[];
  iceServers: IceServer[];
}

export interface IceServer {
  urls: string;
  username?: string;
  credential?: string;
}

/** `relays`: none could be reached. `blocked`: a device was found, but no connection was possible. */
export type NetworkProblem = 'relays' | 'blocked';

export interface Room {
  /** One channel for each device that enters. It closes when the device leaves. */
  onPeer(fn: (channel: Channel<object>) => void): void;
  onProblem(fn: (problem: NetworkProblem) => void): void;
  leave(): Promise<void>;
}

export interface Network {
  join(options: RoomOptions): Room;
}

/**
 * Both devices need a relay in common, and older links keep the list they were made with, so this
 * is not left to Trystero, whose own list can change.
 */
export const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://nostr.bitcoiner.social',
  'wss://relay.nostr.com',
];

/** One company, where Trystero's default has two. */
export const DEFAULT_ICE_SERVERS: IceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];

/** Loaded only once sync is used. */
export const trysteroNetwork = async (): Promise<Network> =>
  (await import('./trystero.js')).network;
