/**
 * OBC bridge: lets the dashboard's Virtual Beacon talk to an OBC over Ethernet (TCP).
 *
 * A browser cannot open a TCP socket, so this process does it on the page's behalf:
 *
 *   Virtual Beacon page  <-- WebSocket on 127.0.0.1 -->  OBC Connect  <-- TCP -->  OBC
 *
 * There is nothing to configure here. Start it and leave it running; the OBC's host and port
 * are entered on the Virtual Beacon page, which sends them over the WebSocket when you press
 * Connect. Binary WebSocket messages are the raw ICD byte stream and are relayed untouched in
 * both directions; the page does the framing, exactly as it does over a serial port. The
 * contract lives in ./protocol.ts.
 *
 * Usage:
 *   npx @ant61/obc-connect
 *
 * Options (all optional):
 *   --port <n>              WebSocket port (default 8788)
 *   --allow-origin <url>    also accept this page origin (repeatable)
 *   --allow-public-targets  permit OBC addresses outside private/LAN ranges
 *   --allow-no-origin       accept clients that send no Origin header (websocat, wscat)
 *
 * Safety. Any web page can open a WebSocket to localhost, so this is locked down by default:
 *   - it listens on loopback only, never on the network;
 *   - it accepts only the ANT61 dashboard origins and localhost dev servers;
 *   - it will only connect to private, loopback, link-local or CGNAT (VPN) addresses, so it
 *     cannot be pointed at the open internet. Hostnames are resolved here and the *resolved*
 *     address is what is checked and connected to.
 * It never sends anything unprompted: bytes leave only when the page writes them, and no
 * satellite link or billing is involved.
 */
import { WebSocketServer, WebSocket, RawData } from 'ws';
import net from 'node:net';
import dns from 'node:dns/promises';

import {
  OBC_BRIDGE_DEFAULT_PORT,
  OBC_BRIDGE_PROTOCOL_VERSION,
  ObcBridgeEvent,
  ObcBridgeState,
  parseObcBridgeCommand,
} from './protocol.js';

const CONNECT_TIMEOUT_MS = 5000;

/** Page origins allowed to drive the bridge, besides any localhost dev server. */
export const DEFAULT_ALLOWED_ORIGINS = [
  'https://beacon.ant61.com',
];

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export interface ObcBridgeOptions {
  /** WebSocket port on 127.0.0.1. Use 0 to let the OS pick one (tests). */
  port: number;
  /** Extra page origins to accept, on top of the defaults. */
  allowOrigins?: string[];
  /** Permit OBC addresses outside private/LAN ranges. */
  allowPublicTargets?: boolean;
  /** Accept clients that send no Origin header (websocat, wscat). */
  allowNoOrigin?: boolean;
}

export interface ObcBridgeHandle {
  server: WebSocketServer;
  /** The port actually bound. */
  port: number;
  close(): Promise<void>;
}

/** True when a page origin may drive the bridge. */
export function isOriginAllowed(origin: string, allowedOrigins: ReadonlySet<string>): boolean {
  return LOCAL_ORIGIN.test(origin) || allowedOrigins.has(origin);
}

/* ------------------------------------------------------------------ targets */

/** True for addresses that are on this machine or a private network. */
export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) || // link-local
      (a === 100 && b >= 64 && b <= 127) // CGNAT, used by Tailscale-style VPNs
    );
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return (
      lower === '::1' ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') || // fe80::/10 link-local
      lower.startsWith('fc') ||
      lower.startsWith('fd') // fc00::/7 unique local
    );
  }
  return false;
}

/**
 * Resolve the page's host to one address and vet it. Returning the address (rather than the
 * name) means the vetted value is exactly what gets connected to, so a name that resolves
 * differently a moment later cannot slip past the check.
 */
export async function resolveTarget(host: string, allowPublicTargets = false): Promise<string> {
  const address = net.isIP(host) ? host : (await dns.lookup(host)).address;
  if (!allowPublicTargets && !isPrivateAddress(address)) {
    throw new Error(
      `${host} resolves to ${address}, which is not a private/LAN address. ` +
        `Start the bridge with --allow-public-targets if that is intended.`,
    );
  }
  return address;
}

/* ------------------------------------------------------------------- server */

export function startBridge(options: ObcBridgeOptions): Promise<ObcBridgeHandle> {
const allowedOrigins = new Set([...DEFAULT_ALLOWED_ORIGINS, ...(options.allowOrigins ?? [])]);
const allowPublicTargets = options.allowPublicTargets ?? false;
const allowNoOrigin = options.allowNoOrigin ?? false;

const server = new WebSocketServer({
  host: '127.0.0.1',
  port: options.port,
  verifyClient: ({ origin }, done) => {
    if (!origin) {
      if (allowNoOrigin) return done(true);
      return done(false, 403, 'Origin required');
    }
    if (isOriginAllowed(origin, allowedOrigins)) return done(true);
    console.warn(`[obc-bridge] Rejected connection from origin ${origin}`);
    return done(false, 403, 'Origin not allowed');
  },
});

/** Only one page may drive the OBC at a time; a second would interleave writes on the link. */
let activeClient: WebSocket | null = null;

function send(ws: WebSocket, event: ObcBridgeEvent): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
}

server.on('connection', (ws, request) => {
  if (activeClient && activeClient.readyState === WebSocket.OPEN) {
    send(ws, {
      type: 'status',
      state: 'error',
      message: 'The bridge is already in use by another page. Disconnect that one first.',
    });
    ws.close(1013, 'Bridge busy');
    return;
  }
  activeClient = ws;
  console.log(`[obc-bridge] Page connected (${request.headers.origin ?? 'no origin'})`);

  let socket: net.Socket | null = null;
  /** Bumped whenever the current connect attempt is superseded, so a late DNS answer is dropped. */
  let attempt = 0;
  let bytesToObc = 0;
  let bytesFromObc = 0;

  const setState = (state: ObcBridgeState, message?: string): void => {
    send(ws, { type: 'status', state, message });
  };

  const closeSocket = (): void => {
    attempt++;
    if (!socket) return;
    const old = socket;
    socket = null;
    old.removeAllListeners();
    old.on('error', () => {}); // a late error on a socket we have abandoned is not news
    old.destroy();
  };

  const openSocket = async (host: string, port: number): Promise<void> => {
    closeSocket();
    const current = attempt;
    setState('connecting', `Connecting to ${host}:${port}`);

    let address: string;
    try {
      address = await resolveTarget(host, allowPublicTargets);
    } catch (err) {
      if (current !== attempt) return;
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[obc-bridge] Refused ${host}:${port}: ${message}`);
      setState('error', message);
      return;
    }
    // A disconnect, a newer connect or the page leaving while we resolved: do not connect.
    if (current !== attempt) return;

    const next = net.createConnection({ host: address, port });
    socket = next;
    next.setNoDelay(true); // ICD frames are small; do not let Nagle hold them back
    next.setKeepAlive(true, 10_000);
    next.setTimeout(CONNECT_TIMEOUT_MS);

    next.once('connect', () => {
      if (socket !== next) return;
      next.setTimeout(0); // the timeout was for connecting only; an idle OBC link is normal
      bytesToObc = 0;
      bytesFromObc = 0;
      console.log(`[obc-bridge] Connected to OBC at ${address}:${port}`);
      setState('connected', `Connected to ${address}:${port}`);
    });

    next.on('data', (chunk: Buffer) => {
      bytesFromObc += chunk.length;
      if (ws.readyState === WebSocket.OPEN) ws.send(chunk, { binary: true });
    });

    next.on('timeout', () => {
      if (socket !== next) return;
      closeSocket();
      setState('error', `Timed out connecting to ${address}:${port}`);
    });

    next.on('error', (err: NodeJS.ErrnoException) => {
      if (socket !== next) return;
      console.warn(`[obc-bridge] OBC socket error: ${err.message}`);
      closeSocket();
      setState('error', friendlyTcpError(err, address, port));
    });

    next.on('close', () => {
      if (socket !== next) return;
      socket = null;
      console.log(
        `[obc-bridge] OBC closed the connection (${bytesToObc} B sent, ${bytesFromObc} B received)`,
      );
      setState('closed', 'The OBC closed the connection.');
    });
  };

  ws.on('message', (data: RawData, isBinary: boolean) => {
    if (isBinary) {
      if (!socket || socket.connecting || socket.destroyed) {
        setState('error', 'Not connected to an OBC; bytes were dropped.');
        return;
      }
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      bytesToObc += bytes.length;
      socket.write(bytes);
      return;
    }

    const command = parseObcBridgeCommand(data.toString());
    if (!command) {
      setState('error', 'Unrecognised control message.');
      return;
    }
    if (command.type === 'connect') {
      void openSocket(command.host, command.port);
    } else {
      closeSocket();
      setState('idle');
    }
  });

  ws.on('close', () => {
    console.log('[obc-bridge] Page disconnected');
    closeSocket();
    if (activeClient === ws) activeClient = null;
  });

  ws.on('error', (err) => console.warn('[obc-bridge] WebSocket error:', err.message));

  send(ws, { type: 'hello', version: OBC_BRIDGE_PROTOCOL_VERSION });
  setState('idle');
});

return new Promise((resolve, reject) => {
  server.once('error', reject);
  server.once('listening', () => {
    server.off('error', reject);
    server.on('error', (err) => console.error('[obc-bridge] Server error:', err));
    const { port } = server.address() as net.AddressInfo;
    resolve({
      server,
      port,
      close: () =>
        new Promise<void>((done) => {
          for (const client of server.clients) client.close(1001, 'Bridge stopping');
          server.close(() => done());
        }),
    });
  });
});
}

function friendlyTcpError(err: NodeJS.ErrnoException, address: string, port: number): string {
  switch (err.code) {
    case 'ECONNREFUSED':
      return `${address}:${port} refused the connection. Is the OBC listening on that port?`;
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return `No route to ${address}. Check the cable and that this computer is on the OBC's network.`;
    case 'ECONNRESET':
      return 'The OBC reset the connection.';
    default:
      return err.message;
  }
}

