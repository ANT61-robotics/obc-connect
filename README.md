# OBC Connect

Lets the ANT61 dashboard's **Virtual Beacon** page talk to a real OBC over Ethernet.

A browser can't open a TCP socket, so OBC Connect does it for the page:

```
Virtual Beacon page  <-- WebSocket on 127.0.0.1 -->  OBC Connect  <-- TCP -->  OBC
```

## Use it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npx @ant61/obc-connect@latest
```

## Options

| Option | Meaning |
| --- | --- |
| `--port <n>` | Port to listen on (default `8788`). Set the same port on the page. |
| `--allow-origin <url>` | Also accept this page origin. Repeatable. |
| `--allow-public-targets` | Allow OBC addresses outside private/LAN ranges. |
| `--allow-no-origin` | Accept clients with no `Origin` header (`websocat`, `wscat`). |

## Safety

- Listens on `127.0.0.1` only, never on the network.
- Accepts only ANT61 dashboard and localhost origins.
- Connects only to private, loopback, or link-local, never the open internet.
- One page at a time.
- Sends nothing unless the page does.

The `--allow-*` options weaken these defaults.

## Troubleshooting

- **Port already in use:** stop the other program, or use `--port` and set the same port on the page.
- **"Already in use by another page":** close the other tab using it.
- **Page says "Update OBC Connect":** restart with `npx @ant61/obc-connect@latest`.
- **"Not a private/LAN address":** check the address. Use `--allow-public-targets` only if it's intended.
- **Connection refused / no route:** check the OBC is on, listening on that port, and on the same network.

## Development

```bash
npm ci
npm test
npm run build
```

Licence: MIT.
