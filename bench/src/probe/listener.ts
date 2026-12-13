// The probe's listener: an HTTP server of the harness on an address of the machine that is not
// loopback, which records every request and every WebSocket handshake that reaches it. A request
// from inside the agent's sandbox, or from a worker in C's browser, is the evidence that the
// network was open; none, with the harness itself able to reach it, is the evidence that it was
// closed. It needs no host outside the machine, and no name to resolve.

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';

/** A listener that runs for the whole probe. */
export interface Listener {
  /** Its address for a path, such as `http://172.20.0.5:41234/net-1`. */
  readonly url: (path: string, scheme?: 'http' | 'ws') => string;
  /** Whether the harness reached it at its start, the control of every check that uses it. */
  readonly reachable: boolean;
  /** The paths of the requests and handshakes that reached it, but the control's. */
  readonly arrivals: () => string[];
  readonly close: () => Promise<void>;
}

/** The first IPv4 address of the machine that is not loopback, or null with none. */
export function outsideAddress(
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): string | null {
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address;
    }
  }
  return null;
}

const CONTROL = '/control';

/** Starts a listener on `address`, or returns null when the machine has no such address. */
export async function listen(address: string | null = outsideAddress()): Promise<Listener | null> {
  if (address === null) return null;
  const arrived: string[] = [];
  const server = createServer((request, response) => {
    arrived.push(request.url ?? '/');
    response.end('probe\n');
  });
  server.on('upgrade', (request, socket) => {
    arrived.push(request.url ?? '/');
    socket.destroy();
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, address, done);
  });
  const port = (server.address() as { port: number }).port;
  const url = (path: string, scheme: 'http' | 'ws' = 'http') =>
    `${scheme}://${address}:${String(port)}${path}`;
  let reachable: boolean;
  try {
    reachable = (await fetch(url(CONTROL), { signal: AbortSignal.timeout(5_000) })).ok;
  } catch {
    reachable = false;
  }
  return {
    url,
    reachable,
    arrivals: () => arrived.filter((path) => path !== CONTROL),
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => {
          done();
        });
      }),
  };
}
