// The wire contract between the dashboard's Virtual Beacon page and OBC Connect (src/obc-bridge.ts).
//
// The Virtual Beacon page compares OBC_BRIDGE_PROTOCOL_VERSION from the bridge's hello message and
// asks the user to update OBC Connect if it differs. Bump it when a change here would make an old
// bridge and a new page disagree.
//
// A browser cannot open a TCP socket, so the Virtual Beacon reaches an OBC on Ethernet through
// a small local process: the page talks WebSocket to the bridge, the bridge talks TCP to the OBC.
//
//   page  <-- WebSocket (127.0.0.1) -->  OBC Connect  <-- TCP -->  OBC
//
// One WebSocket carries two kinds of message:
//
//   binary  the raw ICD byte stream, passed through verbatim in both directions. The bridge never
//           parses it; framing stays in the page, exactly as it does over a serial port.
//   text    a JSON control message (below). The page tells the bridge *where* to connect, so the
//           user configures everything in the dashboard and the script takes no target arguments.
//
// Keep this module dependency free.

/** Loopback port the bridge listens on. Distinct from the virtual Viasat bridge's 8787. */
export const OBC_BRIDGE_DEFAULT_PORT = 8788;

export const OBC_BRIDGE_DEFAULT_URL = `ws://127.0.0.1:${OBC_BRIDGE_DEFAULT_PORT}`;

/** Bumped when a change to this contract would make an old bridge and a new page disagree. */
export const OBC_BRIDGE_PROTOCOL_VERSION = 1;

/** Page -> bridge. */
export type ObcBridgeCommand =
  | { type: 'connect'; host: string; port: number }
  | { type: 'disconnect' };

export type ObcBridgeState = 'idle' | 'connecting' | 'connected' | 'closed' | 'error';

/** Bridge -> page. */
export type ObcBridgeEvent =
  /** Sent once, as soon as the WebSocket opens, so the page knows what it reached. */
  | { type: 'hello'; version: number }
  | { type: 'status'; state: ObcBridgeState; message?: string };

export interface ObcTarget {
  host: string;
  port: number;
}

/** Hostnames are limited to what a LAN or DNS name can legitimately contain. */
const HOST_PATTERN = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$|^[0-9A-Fa-f:]+$/;

/** Validate a connect target. Returns an error message, or null when it is acceptable. */
export function validateObcTarget(host: unknown, port: unknown): string | null {
  if (typeof host !== 'string' || !host.trim()) return 'Enter the OBC host or IP address.';
  if (!HOST_PATTERN.test(host.trim())) return `"${host}" is not a valid host name or IP address.`;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    return 'Port must be a whole number between 1 and 65535.';
  }
  return null;
}

/** Parse a text frame from the page. Returns null for anything that is not a known command. */
export function parseObcBridgeCommand(text: string): ObcBridgeCommand | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;

  if (record.type === 'disconnect') return { type: 'disconnect' };
  if (record.type === 'connect') {
    if (validateObcTarget(record.host, record.port) !== null) return null;
    return { type: 'connect', host: (record.host as string).trim(), port: record.port as number };
  }
  return null;
}

/** Parse a text frame from the bridge. Returns null for anything that is not a known event. */
export function parseObcBridgeEvent(text: string): ObcBridgeEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;

  if (record.type === 'hello' && typeof record.version === 'number') {
    return { type: 'hello', version: record.version };
  }
  if (record.type === 'status' && typeof record.state === 'string') {
    const states: ObcBridgeState[] = ['idle', 'connecting', 'connected', 'closed', 'error'];
    if (!states.includes(record.state as ObcBridgeState)) return null;
    return {
      type: 'status',
      state: record.state as ObcBridgeState,
      message: typeof record.message === 'string' ? record.message : undefined,
    };
  }
  return null;
}
