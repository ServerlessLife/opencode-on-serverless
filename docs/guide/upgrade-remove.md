---
title: Upgrade or remove an installation
description: Switch an installation to another release, update your own build, or remove it, and what happens to sleeping sessions.
---

# Upgrade or remove an installation

## Upgrades

### An installation from a release (launch link or installer)

**Settings → Version** (admins) shows the installed release and its OpenCode version, and every
published release with its OpenCode version, date and release notes. **Update** installs a
newer release, **Switch** an older one; any release can be installed. The portal runs a stack
update with that release's template, every parameter kept, and CloudFormation finishes it on
its own (about 15 minutes); if it fails, CloudFormation undoes it, and Settings says so with
the reason and the buttons to try again.

- **Everyone** sees on the sessions page when a newer release is out (until they close the
  note, per release), while an update runs, and when one failed.
- **Every release has its own session image**, so a switch always starts a new runtime version:
  stopped and sleeping sessions lose their saved state (below). Push work first.
- **An older release** is not tested with data written by newer ones: settings or sessions may
  be lost or not work. Settings asks before it switches.
- **Permissions.** The update runs as the stack's updater role, which may change only the
  stack's own resources, and every role of the stack carries a permissions boundary that the
  updater cannot change or remove: no release can give the installation IAM rights beyond it
  (the boundary allows everything but IAM, plus managing the stack's own roles). Managed
  policies in `SessionPolicyArns` keep working, except for IAM actions. The portal may only
  update its own stack, only with templates from the release bucket, only as that role.
- **After the first switch the stack keeps the updater role**: CloudFormation uses it for every
  later change, also one made in the console or by the installer, unless that names another
  role. A release that changes the boundary (the updater may not) is therefore installed by an
  AWS administrator with a role of their own: in the console Update stack → Replace existing
  template (the release's template URL) → Permissions → an IAM role that may change IAM; with
  the installer `--role-arn`.
- **Not tested on AWS yet** (no public release exists): the switch has run only against
  stand-ins for CloudFormation and the release bucket. See [Status](../why/status.md).

### A build of your own (`deploy.sh`, the deploy workflow)

Settings → Version shows the build (its files' folder) and its OpenCode version only; it is
updated from its repository. What a deploy changes:

- **Lambda code, pages, template** (no new image): a stack update. Running sessions go on.
- **New image, or any change of the runtime**: a new runtime version. It takes about ten
  minutes and **erases the saved state of stopped and sleeping sessions** (session storage is
  tied to the runtime version). Sessions created before it no longer answer: delete them on
  the sessions page. Pushed branches are unaffected — push first.
- **OpenCode version**: `OPENCODE_VERSION` sets both the image and the web UI; rebuild the
  image and redeploy. The pages rely on OpenCode internals that may change between versions —
  see [Updating OpenCode](../contributing/development.md#updating-opencode).
- A runtime update can fail with "An internal error occurred" from AgentCore; the stack rolls
  back and the deploy (or the switch in Settings) can simply be repeated.

## Removing an installation

Delete the stack. It empties its own buckets. What stays, on purpose:

- the Parameter Store entries (GitHub secrets, tokens, model keys, AWS keys) — remove them by
  path if you no longer need them;
- the session image in your ECR repository and your artifact bucket's files;
- an installation from a release: its updater role and its permissions boundary (the role is
  what deletes the stack, and the boundary may not be deleted by it); delete them by hand;
- the account's outbound identity federation;
- the GitHub App or OAuth App.
