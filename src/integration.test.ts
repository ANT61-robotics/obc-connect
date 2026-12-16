import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { WebSocket } from 'ws';

import { startBridge } from './obc-bridge.js';
import { OBC_BRIDGE_PROTOCOL_VERSION, parseObcBridgeEvent, type ObcBridgeEvent } from './protocol.js';

const ORIGIN = 'http://localhost:5173';

/** Open a client and collect everything it receives. */
async function openClient(port: number, origin: string | null = ORIGIN) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
  const events: ObcBridgeEvent[] = [];
  const binary: Buffer[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (data, isBinary) => {
    if (isBinary) binary.push(Buffer.from(data as Buffer));
    else {
      const event = parseObcBridgeEvent(data.toString());
      if (event) events.push(event);
    }
    for (const w of waiters.splice(0)) w();
  });
  const until = async (done: () => boolean) => {
    const deadline = Date.now() + 3000;
    while (!done()) {
      if (Date.now() > deadline) throw new Error('timed out waiting for message');
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  };
  await once(ws, 'open');
  return { ws, events, binary, until };
}

test('hello carries the protocol version; bytes relay both ways', async () => {
  // A fake OBC on loopback that echoes a fixed reply and records what it receives.
  const received: Buffer[] = [];
  const obc = net.createServer((sock) => {
    sock.on('data', (chunk) => {
      received.push(chunk as Buffer);
      sock.write(Buffer.from([0xde, 0xad, 0xbe, 0xef]));
    });
  });
  obc.listen(0, '127.0.0.1');
  await once(obc, 'listening');
  const obcPort = (obc.address() as net.AddressInfo).port;

  const bridge = await startBridge({ port: 0 });
  const client = await openClient(bridge.port);
  try {
    await client.until(() => client.events.length >= 2);
    assert.deepEqual(client.events[0], { type: 'hello', version: OBC_BRIDGE_PROTOCOL_VERSION });
    assert.equal(client.events[1].type, 'status');

    client.ws.send(JSON.stringify({ type: 'connect', host: '127.0.0.1', port: obcPort }));
    await client.until(() =>
      client.events.some((e) => e.type === 'status' && e.state === 'connected'),
    );

    const out = Buffer.from([0x01, 0x02, 0x03, 0x00, 0xff]);
    client.ws.send(out, { binary: true });
    await client.until(() => client.binary.length > 0);

    assert.deepEqual(Buffer.concat(received), out);
    assert.deepEqual(Buffer.concat(client.binary), Buffer.from([0xde, 0xad, 0xbe, 0xef]));
  } finally {
    client.ws.close();
    await bridge.close();
    obc.close();
  }
});

test('refuses a public target by default', async () => {
  const bridge = await startBridge({ port: 0 });
  const client = await openClient(bridge.port);
  try {
    client.ws.send(JSON.stringify({ type: 'connect', host: '8.8.8.8', port: 80 }));
    await client.until(() => client.events.some((e) => e.type === 'status' && e.state === 'error'));
    const err = client.events.find((e) => e.type === 'status' && e.state === 'error');
    assert.ok(err && err.type === 'status' && /not a private\/LAN address/.test(err.message ?? ''));
  } finally {
    client.ws.close();
    await bridge.close();
  }
});

test('rejects disallowed and missing origins at the handshake', async () => {
  const bridge = await startBridge({ port: 0 });
  try {
    const bad = new WebSocket(`ws://127.0.0.1:${bridge.port}`, { origin: 'https://evil.example' });
    bad.on('error', () => {});
    const [, res] = (await once(bad, 'unexpected-response')) as [unknown, { statusCode: number }];
    assert.equal(res.statusCode, 403);

    const none = new WebSocket(`ws://127.0.0.1:${bridge.port}`);
    none.on('error', () => {});
    const [, res2] = (await once(none, 'unexpected-response')) as [unknown, { statusCode: number }];
    assert.equal(res2.statusCode, 403);
  } finally {
    await bridge.close();
  }
});

test('--allow-no-origin accepts clients without an Origin header', async () => {
  const bridge = await startBridge({ port: 0, allowNoOrigin: true });
  const client = await openClient(bridge.port, null);
  try {
    await client.until(() => client.events.length >= 1);
    assert.equal(client.events[0].type, 'hello');
  } finally {
    client.ws.close();
    await bridge.close();
  }
});

test('a second page is turned away while one is connected', async () => {
  const bridge = await startBridge({ port: 0 });
  const first = await openClient(bridge.port);
  try {
    await first.until(() => first.events.length >= 1);
    const second = await openClient(bridge.port);
    await second.until(() => second.events.some((e) => e.type === 'status' && e.state === 'error'));
    await once(second.ws, 'close');
  } finally {
    first.ws.close();
    await bridge.close();
  }
});

test('listens on loopback only', async () => {
  const bridge = await startBridge({ port: 0 });
  try {
    assert.equal((bridge.server.address() as net.AddressInfo).address, '127.0.0.1');
  } finally {
    await bridge.close();
  }
});
