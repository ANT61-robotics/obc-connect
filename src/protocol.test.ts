import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  OBC_BRIDGE_DEFAULT_PORT,
  OBC_BRIDGE_PROTOCOL_VERSION,
  parseObcBridgeCommand,
  validateObcTarget,
} from './protocol.js';

// Guard: the Virtual Beacon page checks this version, so it must not change by accident. If you
// change it on purpose, update this expectation.
test('protocol version and default port are unchanged', () => {
  assert.equal(OBC_BRIDGE_PROTOCOL_VERSION, 1);
  assert.equal(OBC_BRIDGE_DEFAULT_PORT, 8788);
});

test('validateObcTarget accepts good targets', () => {
  assert.equal(validateObcTarget('192.168.1.50', 5000), null);
  assert.equal(validateObcTarget('obc.local', 1), null);
  assert.equal(validateObcTarget('::1', 65535), null);
});

test('validateObcTarget rejects bad hosts and ports', () => {
  assert.ok(validateObcTarget('', 5000));
  assert.ok(validateObcTarget('   ', 5000));
  assert.ok(validateObcTarget(undefined, 5000));
  assert.ok(validateObcTarget('bad host!', 5000));
  assert.ok(validateObcTarget('-leading.dash', 5000));
  assert.ok(validateObcTarget('10.0.0.1', 0));
  assert.ok(validateObcTarget('10.0.0.1', 65536));
  assert.ok(validateObcTarget('10.0.0.1', 80.5));
  assert.ok(validateObcTarget('10.0.0.1', '5000'));
});

test('parseObcBridgeCommand parses connect and disconnect', () => {
  assert.deepEqual(parseObcBridgeCommand('{"type":"connect","host":" 10.0.0.2 ","port":4000}'), {
    type: 'connect',
    host: '10.0.0.2',
    port: 4000,
  });
  assert.deepEqual(parseObcBridgeCommand('{"type":"disconnect"}'), { type: 'disconnect' });
});

test('parseObcBridgeCommand returns null for anything else', () => {
  assert.equal(parseObcBridgeCommand('not json'), null);
  assert.equal(parseObcBridgeCommand('null'), null);
  assert.equal(parseObcBridgeCommand('"connect"'), null);
  assert.equal(parseObcBridgeCommand('{"type":"reboot"}'), null);
  assert.equal(parseObcBridgeCommand('{"type":"connect","host":"10.0.0.2"}'), null);
  assert.equal(parseObcBridgeCommand('{"type":"connect","host":"x y","port":1}'), null);
});
