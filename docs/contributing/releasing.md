---
title: Publish a release
description: Rules for a release and the one-time setup of the release bucket, image repository and role.
---

# Publish a release

`.github/workflows/release.yml` runs when a tag `v<major>.<minor>.<patch>` is pushed: it
builds the session image and pushes it to ECR Public, runs `release.sh` (the release folder of
`package.sh` and the release's template to the public release bucket, the release added to
`releases.json` with its GitHub release as notes) and creates a GitHub release with the
launch-stack link. Installations offer the new release in Settings → Version.

Rules for every release, because installations switch between any of them:

- **Never delete a release** — its folder, its image tag or its entry in `releases.json`.
- **Do not change the `Boundary` policy** of the template lightly: the updater role may not change
  it, so a release that does cannot be installed from Settings (an AWS administrator installs
  it, see [Upgrades](../guide/upgrade-remove.md#upgrades)), and neither can switching between releases on either
  side of the change.
- **A new stack parameter needs a default**: a switch keeps the stack's values and leaves a
  parameter the stack does not have to its default.
- Older releases are not promised to read data of newer ones while the
  project is experimental; Settings warns before a switch to an older release.

One-time setup:

1. A **public release bucket** (objects readable by everyone, `s3:GetObject` for `*`; listing
   is not needed, because the stack copies the web files by the names in `web.json`).
2. An **ECR Public repository** for the image.
3. An **IAM role for GitHub Actions** (OpenID Connect trust for this repository) that may push
   to that ECR Public repository and write to the bucket.
4. Repository variables: `RELEASE_ROLE_ARN`, `RELEASE_BUCKET`, `IMAGE_REPOSITORY`
   (`public.ecr.aws/<alias>/<name>`).
5. `cli/package.json` → `release.bucket`, so the installer knows where a release lives (the
   release's template names its image); publish `cli/` to npm.
6. Move the action's reference in the documentation to the released tag (`…/.github/actions/start-task@v1`).

The workflow reads `OPENCODE_VERSION` and `PLAYWRIGHT_VERSION` from `versions.env`.
