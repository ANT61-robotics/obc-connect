#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { startBridge, type ObcBridgeHandle } from './obc-bridge.js';
import { OBC_BRIDGE_DEFAULT_PORT } from './protocol.js';

const HELP = `OBC Connect: lets the ANT61 dashboard's Virtual Beacon page talk to an OBC over Ethernet.

Usage:
  npx @ant61/obc-connect [options]

Options (all optional):
  --port <n>              WebSocket port on 127.0.0.1 (default ${OBC_BRIDGE_DEFAULT_PORT})
  --allow-origin <url>    also accept this page origin (repeatable)
  --allow-public-targets  permit OBC addresses outside private/LAN ranges
  --allow-no-origin       accept clients that send no Origin header (websocat, wscat)
  -h, --help              show this help
  -v, --version           show the version
`;

function packageVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  return pkg.version as string;
}

let args;
try {
  args = parseArgs({
    options: {
      port: { type: 'string', default: String(OBC_BRIDGE_DEFAULT_PORT) },
      'allow-origin': { type: 'string', multiple: true, default: [] },
      'allow-public-targets': { type: 'boolean', default: false },
      'allow-no-origin': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  }).values;
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  console.error('Run with --help for usage.');
  process.exit(1);
}

if (args.help) {
  console.log(HELP);
  process.exit(0);
}
if (args.version) {
  console.log(packageVersion());
  process.exit(0);
}

const listenPort = Number(args.port);
if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
  console.error(`--port must be 1-65535, got "${args.port}".`);
  process.exit(1);
}

let bridge: ObcBridgeHandle;
try {
  bridge = await startBridge({
    port: listenPort,
    allowOrigins: args['allow-origin'],
    allowPublicTargets: args['allow-public-targets'],
    allowNoOrigin: args['allow-no-origin'],
  });
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(
      `[obc-bridge] Port ${listenPort} is already in use. Is another bridge running? ` +
        `Use --port to pick a different one (and set the same on the page).`,
    );
  } else {
    console.error('[obc-bridge] Server error:', err);
  }
  process.exit(1);
}

console.log(`[obc-bridge] Listening on ws://127.0.0.1:${bridge.port}`);
console.log('[obc-bridge] Open the Virtual Beacon page, choose OBC Ethernet, enter the OBC');
console.log('[obc-bridge] address and press Connect. Ctrl+C to stop.');

function shutdown(): void {
  console.log('\n[obc-bridge] Shutting down');
  void bridge.close().then(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
