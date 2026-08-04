# Changelog

All notable user-visible changes, release operation updates, and import/export compatibility notes are recorded here.

Keep entries concise, verifiable, and focused on what changed for users or operators. Before publishing a release, move the relevant items from `Unreleased` into a versioned heading and use them as the release notes source.

## Unreleased

### Added

- Commercial-readiness repository gates for CI, CodeQL, Dependabot, documentation links, accessibility, visual layout, PWA behavior, and static asset size budgets.
- Public support, security, privacy, contribution, and release-operation documentation.
- Explicit `UNLICENSED` package metadata and all-rights-reserved `LICENSE` notice for source and release assets.
- Third-party dependency notice file and drift check for locked development/test packages.
- GitHub Actions hardening checks for explicit permissions, concurrency, and timeouts on CI, CodeQL, and Dependabot auto-merge workflows.
- CODEOWNERS review ownership for app, workflow, policy, release, and verification changes.
- In-app support diagnostics now report a short diagnostics ID, include that ID in copy/save completion notices and saved diagnostics filenames, stable diagnostics format/schema version, capture time, display environment, app URL protocol, secure-context status, Service Worker controller/update/registration state and last registration failure name/message, last support diagnostics copy failure kind/name/message, last fullscreen enter/exit failure kind/name/message, last download failure kind/name/message, last file read/import failure kind/name/message, last print preparation/start failure name/message, browser storage quota estimates and last estimate failure kind/name/message, persistent storage status and last persistence request/status failure kind/name/message, localStorage write-probe status, localStorage/autosave availability, SimpleCAD storage footprint and last footprint scan failure kind/name/message, autosave size, save timestamps, backup count, last autosave failure time/name/message, quarantine state, and pending save-failure state without including drawing data; the help dialog can copy diagnostics, save text or JSON diagnostics, request persistent browser storage when supported, defensively render malformed diagnostic snapshots, save only known diagnostic fields, validate diagnostic IDs and generated-at timestamps even when browser Date serialization/getTime/now/construction or random-token APIs are degraded, recover project/autosave timestamps, PDF metadata dates, autosave recovery metadata, and save/export filenames under degraded or unavailable Date APIs, strictly validate autosave recovery timestamps, and normalize known diagnostic field types and lengths without trusting inherited diagnostic/prototype fields or a polluted hasOwnProperty before startup or at runtime.
- Dependency Review workflow for pull requests, covering runtime/development dependency vulnerabilities and allowed licenses.
- Public Smoke workflow for scheduled/manual checks of the deployed GitHub Pages app shell and policy assets.
- Branch protection guide for required reviews, CODEOWNERS, and required status checks on `main`.
- Autosave recovery now keeps up to three valid backup generations and can fall back past a corrupted latest backup.
- JSON project saves now use millisecond timestamped filenames to reduce accidental overwrite of manual backups.
- Project JSON now records the app name, app version, public URL, and save timestamp for support traceability.
- SVG, PNG, DXF, and PDF exports now include non-rendered provenance metadata for support traceability.
- SVG, PNG, DXF, and PDF exports now use millisecond timestamped filenames to reduce accidental overwrites.

### Changed

- README release verification commands now document the full local gate expected before public deployment.

### Compatibility Notes

- No import/export format compatibility break is currently documented.
