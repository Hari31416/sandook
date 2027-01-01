// "Links" in docs/contracts.md, over an in-memory network.
import { describe, expect, it, vi } from 'vitest';
import { derive, newCode, readCode } from '../src/codes.js';
import type { Channel } from '../src/messages.js';
import {
  acceptPairing,
  CODE_LIFETIME_MS,
  offerPairing,
  type Link,
  type PairingOptions,
} from '../src/pairing.js';
import { memoryNetwork } from '../src/testing/index.js';

const RELAYS = ['wss://relay.example.com/'];

/** Time passes only when a test says so, except what the in-memory network needs. */
function clock() {
  const waiting = new Set<{ at: number; fn: () => void }>();
  let now = 0;
  return {
    after(ms: number, fn: () => void) {
      const timer = { at: now + ms, fn };
      waiting.add(timer);
      return () => void waiting.delete(timer);
    },
    pass(ms: number) {
      now += ms;
      for (const timer of [...waiting]) {
        if (timer.at <= now && waiting.delete(timer)) timer.fn();
      }
    },
  };
}

function setup() {
  const net = memoryNetwork();
  const timers = clock();
  const code = newCode();
  const side = (device: string, more: Partial<PairingOptions> = {}) => {
    const saved: Link[] = [];
    const options: PairingOptions = {
      code,
      network: net.network,
      relays: RELAYS,
      iceServers: [],
      self: { device, name: `Device ${device}` },
      timers,
      signal: new AbortController().signal,
      save: async (link) => void saved.push(link),
      ...more,
    };
    return { saved, options };
  };
  return { net, timers, code, side };
}
const problem = (name: string) => expect.objectContaining({ problem: name });
const yes = async () => true;
/** Lets a room fill and its messages arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('a link code', () => {
  it('is read back however it is typed', () => {
    const code = newCode();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(readCode(code)).toBe(code);
    expect(readCode(` ${code.toLowerCase().replaceAll('-', ' ')} `)).toBe(code);
    expect(readCode('OIL0-1111-2222-3333')).toBe('0110-1111-2222-3333');
  });
  it('is refused when it cannot be one', () => {
    for (const text of [
      '',
      'ABCD',
      'ABCD-EFGH-JKMN-PQR',
      'ABCD-EFGH-JKMN-PQRU',
      'ABCDEFGHJKMNPQRST',
    ])
      expect(readCode(text)).toBeUndefined();
  });
  it('gives a room and a password that differ from each other and from those of a link', async () => {
    const same = 'ab'.repeat(32);
    const all = [await derive('code', same), await derive('link', same)].flatMap((each) =>
      Object.values(each),
    );
    expect(new Set(all).size).toBe(6);
    expect(await derive('code', same)).toEqual(await derive('code', same));
  });
});

describe('pairing', () => {
  it('gives both devices the same key, after the user agreed', async () => {
    const { net, code, side } = setup();
    const a = side('a');
    const b = side('b');
    const confirm = vi.fn(yes);
    const [mine, theirs] = await Promise.all([
      offerPairing({ ...a.options, confirm }),
      acceptPairing(b.options),
    ]);
    expect(confirm).toHaveBeenCalledWith({ name: 'Device b' });
    expect(mine).toMatchObject({ device: 'b', name: 'Device b', relays: RELAYS });
    expect(theirs).toMatchObject({ device: 'a', name: 'Device a', relays: RELAYS });
    expect([theirs.id, theirs.key]).toEqual([mine.id, mine.key]);
    expect([a.saved, b.saved]).toEqual([[mine], [theirs]]);
    // The code itself never reaches the network.
    expect(JSON.stringify(net.joins)).not.toContain(code);
  });

  it('gives nothing to a device the user refused', async () => {
    const { side } = setup();
    const a = side('a');
    const b = side('b');
    const both = await Promise.allSettled([
      offerPairing({ ...a.options, confirm: async () => false }),
      acceptPairing(b.options),
    ]);
    expect(both.map((each) => each.status === 'rejected' && each.reason)).toEqual([
      problem('refused'),
      problem('refused'),
    ]);
    expect([...a.saved, ...b.saved]).toEqual([]);
  });

  it('refuses everyone when a second device enters before the user agreed', async () => {
    const { side } = setup();
    const a = side('a');
    const first = side('b');
    const second = side('c');
    const offer = offerPairing({ ...a.options, confirm: () => new Promise(() => {}) });
    const entered = acceptPairing(first.options);
    const results = Promise.allSettled([offer, entered]);
    await settle();
    const late = acceptPairing(second.options);
    await expect(late).rejects.toEqual(problem('second-device'));
    expect((await results).map((each) => each.status)).toEqual(['rejected', 'rejected']);
    await expect(offer).rejects.toEqual(problem('second-device'));
    expect([...a.saved, ...first.saved, ...second.saved]).toEqual([]);
  });

  it('uses a code once', async () => {
    const { timers, side } = setup();
    const a = side('a');
    await Promise.all([
      offerPairing({ ...a.options, confirm: yes }),
      acceptPairing(side('b').options),
    ]);
    timers.pass(5000);
    await settle();
    const again = acceptPairing(side('c').options);
    const refused = expect(again).rejects.toEqual(problem('expired'));
    await settle();
    timers.pass(60_000);
    await refused;
    expect(a.saved).toHaveLength(1);
  });

  it('ends with the lifetime of the code, or when the user cancels', async () => {
    const { timers, side } = setup();
    const expired = expect(offerPairing({ ...side('a').options, confirm: yes })).rejects.toEqual(
      problem('expired'),
    );
    await settle();
    timers.pass(CODE_LIFETIME_MS);
    await expired;

    const stop = new AbortController();
    const cancelled = expect(
      offerPairing({ ...side('a', { signal: stop.signal }).options, confirm: yes }),
    ).rejects.toEqual(problem('cancelled'));
    await settle();
    stop.abort();
    await cancelled;
  });

  it('refuses a copy of this device', async () => {
    const { side } = setup();
    const both = await Promise.allSettled([
      offerPairing({ ...side('a').options, confirm: yes }),
      acceptPairing(side('a').options),
    ]);
    expect(both).toEqual([
      { status: 'rejected', reason: problem('same-device') },
      { status: 'rejected', reason: problem('same-device') },
    ]);
  });

  it('says which device needs an update', async () => {
    const { net, code, side } = setup();
    const offer = offerPairing({ ...side('a').options, confirm: yes });
    const told: unknown[] = [];
    const { room, password } = await derive('code', code);
    net.network
      .join({ room, password, relays: RELAYS, iceServers: [] })
      .onPeer((channel: Channel<object>) => {
        channel.onMessage((message) => told.push(message));
        void channel.send({ t: 'join', protocol: 2, device: 'b', name: 'B' });
      });
    await expect(offer).rejects.toEqual(problem('update-here'));
    await settle();
    expect(told).toEqual([{ t: 'refused', reason: 'update-there' }]);
  });

  it('ends when the other device leaves before it has the link', async () => {
    const { timers, side } = setup();
    const stop = new AbortController();
    const a = side('a');
    const offer = offerPairing({ ...a.options, confirm: () => new Promise(() => {}) });
    const lost = expect(offer).rejects.toEqual(problem('lost'));
    const gone = acceptPairing(side('b', { signal: stop.signal }).options);
    const cancelled = expect(gone).rejects.toEqual(problem('cancelled'));
    await settle();
    stop.abort();
    await cancelled;
    await settle();
    // The room is left a little later, so that a last message can get out.
    timers.pass(5000);
    await lost;
    expect(a.saved).toEqual([]);
  });

  it('reports a network that does not work', async () => {
    const { net, side } = setup();
    for (const reason of ['relays', 'blocked'] as const) {
      const offer = offerPairing({ ...side('a').options, confirm: yes });
      const failed = expect(offer).rejects.toEqual(problem(reason));
      await settle();
      net.report(reason);
      await failed;
    }
  });
});
