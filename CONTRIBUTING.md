# Contributing

SimpleCAD is a static browser app. Keep changes small, reproducible, and easy to verify.

## Local Setup

- Use Node.js 20 or newer.
- Install dependencies with `npm ci`.
- Run `npm run ci` before opening or updating a pull request.
- Run `npm run release:check` before publishing a public release.

## Change Guidelines

- Do not commit private drawings, customer data, live credentials, or personal data.
- Use minimal sample data for bugs and import/export tests.
- Keep public assets local unless there is a deliberate product decision to add an external dependency.
- Keep licensing explicit. This project is `UNLICENSED`; update `LICENSE`, `THIRD_PARTY_NOTICES.md`, `package.json`, `package-lock.json`, and public docs together if that ever changes.
- Dependency changes must pass GitHub Dependency Review; new licenses should be deliberately approved before changing the allowlist.
- When public PWA assets change, keep the Service Worker cache name in sync; `npm run check` reports the expected value.
- Update `README.md`, `CHANGELOG.md`, `SUPPORT.md`, `SECURITY.md`, `PRIVACY.md`, `RELEASE.md`, `LICENSE`, or `THIRD_PARTY_NOTICES.md` when behavior, reporting paths, release steps, compatibility notes, licensing, third-party dependencies, or data handling changes.

## Pull Requests

- Describe the user-visible change in the PR summary.
- Include focused tests or repository hygiene checks for new behavior.
- Verify with `npm run ci`.
- Expect CODEOWNERS review for app, workflow, policy, release, or test changes.
- Keep `BRANCH_PROTECTION.md` aligned with required checks when workflows change.
- Keep unrelated refactors out of the PR.

## Releases

- Follow `RELEASE.md` for preflight, publish, and rollback checks.
- Keep release notes focused on user-visible changes and import/export compatibility changes.
- Use `CHANGELOG.md` as the source for release notes.

## Security

Report vulnerabilities through GitHub private vulnerability reporting. The public deployment also exposes `.well-known/security.txt`. Do not open public issues with exploit details or sensitive samples.
