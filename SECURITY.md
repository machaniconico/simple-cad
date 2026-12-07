# Security Policy

## Supported Version

SimpleCAD is distributed as a static browser app. Security fixes target the current `main` branch and the public GitHub Pages deployment.

## Reporting a Vulnerability

Use GitHub private vulnerability reporting or a private security advisory when available. If private reporting is not available, open a minimal public issue that requests a private contact path and does not include exploit details, proof-of-concept payloads, or sensitive user data.

The public deployment also exposes `.well-known/security.txt` with the same preferred private reporting path.

Please include:

- Affected feature or file format.
- Browser and operating system.
- Safe reproduction steps with harmless sample data.
- Expected impact and whether user interaction is required.

Do not submit live credentials, private drawings, or personal data. Reports for malicious imports, persistence/XSS, unsafe downloads, Service Worker cache poisoning, data loss, or dependency/GitHub Actions risks should be treated as security-sensitive.

Dependency changes are screened in pull requests with GitHub Dependency Review. The workflow fails on moderate or higher vulnerabilities in runtime or development dependencies and only allows the permissive licenses listed in the workflow.

## Response Expectations

The maintainer should acknowledge actionable reports within 7 days, keep details non-public until a fix is available, and ship fixes through the normal CI gate before disclosure.
