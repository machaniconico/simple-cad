# Release Checklist

SimpleCAD is released as a static browser app. Treat a release as a public asset update: the HTML, manifest, icons, Service Worker, policy documents, and GitHub Pages deployment should stay in sync.

## Preflight

- Start from a clean branch with the intended release changes only.
- Run `npm ci` on Node.js 20 or newer.
- Run `npm run release:check`.
- Confirm CODEOWNERS review is requested for release, workflow, policy, or app-shell changes.
- Confirm `BRANCH_PROTECTION.md` still lists the required `test`, `dependency review`, and `Analyze JavaScript` checks.
- Confirm the public URL remains `https://machaniconico.github.io/simple-cad/`.
- If `index.html`, `manifest.webmanifest`, icons, or other public app-shell assets changed, verify `npm run check` keeps the Service Worker cache name in sync.
- Review `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SUPPORT.md`, `SECURITY.md`, `PRIVACY.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `.well-known/security.txt`, `robots.txt`, and `sitemap.xml` when behavior, reporting paths, privacy posture, compatibility notes, licensing, third-party dependencies, or public URLs change.
- Move shipped user-visible changes from `CHANGELOG.md` `Unreleased` into a versioned heading before publishing.
- Do not include private drawings, customer data, live credentials, generated drawing exports, local shortcuts, source maps, or `node_modules`.

## Verification

`npm run release:check` runs the same local gate expected before publishing:

- Functional, PWA, PDF, Service Worker, accessibility, and visual layout tests.
- Repository hygiene checks for metadata, CI, policies, PWA assets, CSP, and public references.
- Documentation link and policy-route checks.
- Branch protection documentation checks.
- Static asset size and release payload budget checks.
- Third-party dependency notice drift checks.
- Dependency Review workflow checks for new vulnerable or non-approved dependency licenses in pull requests.
- Public Smoke workflow checks that the deployed GitHub Pages URL serves the app shell, manifest, Service Worker, and security.txt.

## Publish

- Merge only after CI is green.
- Let GitHub Pages publish from the configured branch.
- Open the public URL in a normal browser session and confirm the app loads, the title is SimpleCAD, and offline reload still works after the Service Worker activates.
- Run the Public Smoke workflow manually after publishing when the release changes app-shell assets or public policy files.
- Keep release notes focused on user-visible changes and any import/export compatibility changes, using `CHANGELOG.md` as the source.
- Confirm `package.json` and `package-lock.json` still declare `UNLICENSED` unless a deliberate license change has been approved.
- Confirm `THIRD_PARTY_NOTICES.md` matches `package-lock.json` when npm packages change.

## Rollback

- Revert the release commit or redeploy the previous known-good commit.
- Keep `.well-known/security.txt`, `SECURITY.md`, and `PRIVACY.md` available during rollback.
- If a bad Service Worker was published, ship a follow-up commit with a corrected `sw.js` cache name and assets so clients can update cleanly.
