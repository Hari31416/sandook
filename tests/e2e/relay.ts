// A Nostr relay with just what Trystero uses, so that no test touches a public one. It keeps
// nothing: an event goes to whoever asked for its topic by then.
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';

interface Event {
  id: string;
  kind: number;
  tags: string[][];
}
interface Filter {
  kinds?: number[];
  '#x'?: string[];
}

const matches = (event: Event, { kinds, '#x': topics }: Filter) =>
  (!kinds || kinds.includes(event.kind)) &&
  (!topics || event.tags.some(([name, value]) => name === 'x' && topics.includes(value ?? '')));

export async function relay() {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.once('listening', resolve));
  const wanted = new Map<WebSocket, Map<string, Filter[]>>();
  const seen: string[] = [];

  server.on('connection', (socket) => {
    const subscriptions = new Map<string, Filter[]>();
    wanted.set(socket, subscriptions);
    socket.on('close', () => wanted.delete(socket));
    socket.on('message', (data) => {
      const text = String(data);
      seen.push(text);
      const [type, first, ...rest] = JSON.parse(text) as [string, unknown, ...unknown[]];
      if (type === 'REQ') {
        subscriptions.set(first as string, rest as Filter[]);
        socket.send(JSON.stringify(['EOSE', first]));
      } else if (type === 'CLOSE') subscriptions.delete(first as string);
      else if (type === 'EVENT') {
        const event = first as Event;
        socket.send(JSON.stringify(['OK', event.id, true, '']));
        for (const [other, each] of wanted) {
          for (const [id, filters] of each) {
            if (filters.some((filter) => matches(event, filter))) {
              other.send(JSON.stringify(['EVENT', id, event]));
            }
          }
        }
      }
    });
  });

  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    /** Every message that devices sent it. */
    seen,
    async close() {
      for (const socket of server.clients) socket.terminate();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
