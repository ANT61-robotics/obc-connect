# Contributing

1. Make your change on a branch and open a pull request. CI runs typecheck, tests, build and `npm pack --dry-run`.
2. Run `npm test` locally before pushing.
3. Do not weaken the safety defaults (loopback-only listening, origin allow-list, private-address rule) without discussion.

## Releasing

**Bumping `version` in `package.json` is how a release is triggered.**

When a change lands on `main`, the publish workflow checks whether that version is already on npm. If it is not, it publishes it. If it is, it does nothing, so ordinary merges never fail.

To release: include a `version` bump (semver) in your pull request, or in a follow-up one.

## Protocol changes

`src/protocol.ts` is the wire contract with the Virtual Beacon page. If you change it, bump `OBC_BRIDGE_PROTOCOL_VERSION` when an old bridge and a new page would disagree, and update the pinned value in `src/protocol.test.ts`.

## Maintainer setup

Publishing uses npm [Trusted Publishing](https://docs.npmjs.com/trusted-publishers) (OIDC), so there is no npm token or `NPM_TOKEN` secret. On npmjs.com, the package's **Settings → Trusted Publisher** must be set to GitHub Actions with owner `ANT61-robotics`, repository `obc-connect`, workflow `publish.yml`.
