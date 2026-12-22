---
title: Project status
description: What of OpenCode on Serverless was tested on AWS, what was tested only locally, and what has never been run.
---

# Status

As of 22 December 2026. The project is **experimental**, and there is **no public release yet**: until
the first one, you install [a build of your own](../guide/install.md#from-this-folder).

The code was converted to TypeScript on 21 December 2026. Tests on AWS before that date ran the
earlier JavaScript version. Since then the deploy workflow has created one installation whose
address answers, but no session has been started on it.

## Tested on AWS (earlier version)

In one region, eu-west-1:

- Sign-in with a GitHub App, starting a session, model answers, stop, and start with the
  conversation back.
- A fresh install and complete removal of a stack in mode `token`.
- Restore after a stop: commits, edited and new files, branch and conversation.
- Going to sleep by itself, and waking on a request.
- Session VMs cannot read stored keys, and cannot get another session's credentials.
- AWS access with a role in the same account.

## Tested only locally

Against stand-ins for AWS and GitHub:

- The modes `token` and `oauth`, the access rules, model keys, repository entries, and tasks.
- The AWS methods "broker" and "access keys".
- The installer creating a GitHub App.
- The pages, in a browser.

## Never run for real

- A full session since the conversion to TypeScript.
- Mode `token` with a real token, and mode `oauth` against GitHub.
- The rule "members of a GitHub organisation" against a real organisation.
- AWS access across two accounts, the broker, and stored access keys.
- A task started by a real GitHub Actions run.
- A public release: the launch-stack link, `npx opencode-on-serverless`, and switching releases from
  Settings.
- Any region other than eu-west-1, and `ARM64` images.

## Known limits

- Session storage is a **preview feature** of AgentCore. It holds 1 GB per session and is erased after
  14 idle days. More in [Platform limits](../how-it-works/platform-limits.md).
- A new session image **erases the saved state of sleeping sessions**. Push your work before an update.
- The OpenCode version is pinned, because the pages rely on undocumented parts of its web UI.
- The [known gaps](../how-it-works/security.md) of the security model.
