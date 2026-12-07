# Branch Protection

SimpleCAD should treat `main` as the deployable branch for the public GitHub
Pages app. Configure branch protection or a repository ruleset so release
changes cannot bypass review and verification.

## Required Pull Request Review

- Require pull requests before merging into `main`.
- Require at least one approving review.
- Require CODEOWNERS review.
- Dismiss stale approvals when new commits are pushed.
- Require conversation resolution before merge.
- Do not allow force pushes or branch deletion on `main`.
- Apply the rule to administrators unless there is a documented emergency.

## Required Status Checks

Require branches to be up to date before merging and require these checks:

- `test`
- `dependency review`
- `Analyze JavaScript`

The `test` check runs `npm run ci`, which includes functional, PWA, PDF,
Service Worker, accessibility, visual layout, repository hygiene, third-party
notice, documentation, and size-budget checks.

## Dependabot Auto-Merge

The auto-merge workflow only enables GitHub native auto-merge for Dependabot
pull requests. Branch protection must still require the checks above before the
merge can happen.

## Release and Emergency Changes

- Use `RELEASE.md` before public deployments.
- Run the Public Smoke workflow manually after releases that change app-shell
  assets or public policy files.
- For emergency fixes, keep the bypass narrow, document the reason in the pull
  request or release notes, and restore normal protection immediately after the
  fix is published.
