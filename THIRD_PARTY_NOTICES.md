# Third-Party Notices

SimpleCAD is distributed under the terms in `LICENSE`. The hosted app shell is a
static HTML/CSS/JavaScript application and does not bundle npm runtime dependencies.

The locked npm packages below are used for development and verification. Their
licenses remain governed by the upstream package authors.

| Package | Version | License | Scope | Notes |
|---|---:|---|---|---|
| fsevents | 2.3.2 | MIT | optional transitive dev/test | macOS file-system watcher used by tooling when available; not bundled into the hosted app shell. |
| playwright | 1.61.0 | Apache-2.0 | direct dev/test | Browser automation used by the release verification suite; not bundled into the hosted app shell. |
| playwright-core | 1.61.0 | Apache-2.0 | transitive dev/test | Browser automation runtime for Playwright; not bundled into the hosted app shell. |

When `package-lock.json` changes, update this file and run
`node test/thirdpartycheck.mjs`.
