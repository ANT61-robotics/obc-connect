import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_ALLOWED_ORIGINS,
  isOriginAllowed,
  isPrivateAddress,
  resolveTarget,
} from './obc-bridge.js';

const allowed = new Set(DEFAULT_ALLOWED_ORIGINS);

test('origin allow-list accepts ANT61 dashboards and localhost dev servers', () => {
  for (const origin of DEFAULT_ALLOWED_ORIGINS) assert.equal(isOriginAllowed(origin, allowed), true);
  for (const origin of [
    'http://localhost',
    'http://localhost:5173',
    'https://localhost:3000',
    'http://127.0.0.1:8080',
    'http://[::1]:3000',
  ]) {
    assert.equal(isOriginAllowed(origin, allowed), true, origin);
  }
});

test('origin allow-list rejects everything else', () => {
  for (const origin of [
    'https://evil.example',
    'https://beacon.ant61.com.evil.example',
    'http://beacon.ant61.com', // wrong scheme
    'https://beacon.ant61.com:8443',
    'https://localhost.evil.example',
    'http://localhost:abc',
    'http://127.0.0.1.evil.example',
    'null',
    '',
  ]) {
    assert.equal(isOriginAllowed(origin, allowed), false, origin);
  }
});

test('extra origins are accepted only when added', () => {
  const extra = new Set([...DEFAULT_ALLOWED_ORIGINS, 'https://example.test']);
  assert.equal(isOriginAllowed('https://example.test', allowed), false);
  assert.equal(isOriginAllowed('https://example.test', extra), true);
});

test('isPrivateAddress accepts private, loopback, link-local and CGNAT ranges', () => {
  for (const a of [
    '10.1.2.3',
    '127.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.10',
    '169.254.1.1',
    '100.64.0.1',
    '100.127.255.255',
    '::1',
    'fe80::1',
    'fd12:3456::1',
    'fc00::1',
    '::ffff:192.168.1.5',
  ]) {
    assert.equal(isPrivateAddress(a), true, a);
  }
});

test('isPrivateAddress rejects public and malformed addresses', () => {
  for (const a of [
    '8.8.8.8',
    '1.1.1.1',
    '172.15.0.1',
    '172.32.0.1',
    '100.63.0.1',
    '100.128.0.1',
    '192.169.0.1',
    '2001:4860:4860::8888',
    '::ffff:8.8.8.8',
    'example.com',
    '',
    '999.1.1.1',
  ]) {
    assert.equal(isPrivateAddress(a), false, a);
  }
});

test('resolveTarget refuses public addresses unless allowed', async () => {
  await assert.rejects(resolveTarget('8.8.8.8'), /not a private\/LAN address/);
  assert.equal(await resolveTarget('8.8.8.8', true), '8.8.8.8');
  assert.equal(await resolveTarget('127.0.0.1'), '127.0.0.1');
  assert.equal(await resolveTarget('192.168.1.1'), '192.168.1.1');
});
