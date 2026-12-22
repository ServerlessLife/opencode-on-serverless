---
title: Quick start
description: Install OpenCode on Serverless in your AWS account, add a repository and a model key, and start your first cloud session.
---

# Quick start

From nothing to a first session. You need:

- an AWS account, in a region with Bedrock AgentCore Runtime, and the AWS CLI signed in to it;
- a GitHub account that can push to the repository you want to work on;
- a key of a model provider, for example OpenRouter.

> [!WARNING]
> There is no public release yet, so step 1 is a build of your own for now. See [Status](../why/status.md).

## 1. Install the stack

**Now:** [build and deploy from the repository](install.md#from-this-folder), with `GITHUB_MODE=token`
in `config.env`.

**From the first release on**, the installer is enough:

```bash
npx opencode-on-serverless
```

Choose GitHub mode `token`, the simplest one to try. It needs no GitHub App and nothing to prepare. The other modes are
compared in [GitHub access](github-access.md). Creating the stack takes about 13 minutes.

## 2. Sign in

Open the stack output `Address` and sign in with a
[fine-grained GitHub token](github-access.md#mode-token). Until settings are saved, only the first
admin, named at install, can sign in.

## 3. Add a repository

**Settings → Repositories**: its name, the default branch, and an install command such as `npm ci`.
See [Repositories, people and settings](repositories.md).

## 4. Store a model key

**Settings → Shared model keys** for everyone, or **Settings → You → My model keys** for yourself, for
example `OPENROUTER_API_KEY`. See [Model keys](model-keys.md).

## 5. Start a session

**+ New VM**, pick the repository, and write your first prompt in OpenCode. See
[Working in sessions](sessions.md).
