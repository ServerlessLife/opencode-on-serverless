---
title: What is OpenCode on Serverless?
description: OpenCode on Serverless runs OpenCode coding agent sessions in your own AWS account, each in its own microVM, and bills nothing while no session runs.
---

# What is OpenCode on Serverless?

OpenCode on Serverless runs [OpenCode](https://opencode.ai), the open source coding agent, as cloud
sessions in **your own AWS account**. You open one web address, sign in with GitHub and start a
session. Each session is a separate microVM (Amazon Bedrock AgentCore Runtime) with a checkout of
your repository on its own branch.

Close the tab and the agent keeps working. Come back later, also from a phone, and the session is
still there.

## The problem it solves

A coding agent on your own computer stops when you close the lid, shares your files and
credentials, and competes with your other work for the same checkout. Moving it to a server fixes
some of that, but then you run, patch and pay for a server that is idle most of the day.

This tool gives each piece of work its own machine that exists only while it is needed:

- **Agents work in parallel.** Every session has its own VM, checkout and branch.
- **Work goes on without you.** The VM stays awake while the agent works and sleeps when it is done.
- **Your account, your keys.** Code, conversations and model keys stay in your AWS account, apart
  from what you send to GitHub and to the model provider you choose.
- **As few secrets as possible in a session.** The agent can read everything its VM holds, so the VM
  gets only a GitHub token, one-hour AWS credentials and the model keys it needs. With a GitHub App
  the GitHub token is limited to one hour and one repository.
- **Nothing to run.** One CloudFormation stack, no servers, and nothing billed for sessions while
  they sleep.

## Who it is for

- Developers who use OpenCode and want several sessions at once, or sessions that go on after the
  laptop is closed.
- Teams on AWS and GitHub who want coding agents inside their own account, with their own choice of
  model provider.
- Anyone who wants to start agent work from [GitHub Actions](../guide/tasks.md).

## When it is not the right tool

- You need Git hosting other than GitHub. Only GitHub is supported.
- You need a limit on how much each person may use. There is none: anyone you let in can keep any
  number of sessions awake.
- You need a proven product. It is experimental; see [Status](status.md) for what was tested.

## Not a fork of OpenCode

This project is **not a fork of [OpenCode](https://opencode.ai)**. It is only a way to deploy it.

- It does not modify OpenCode. Every session runs the official release, in the version that
  `versions.env` names.
- OpenCode's code is not in this project's repository. The build downloads the official release.
- OpenCode's web interface comes from that same release. The build hosts a copy of its files, adds one
  line to the start page, which loads this project's bar, and leaves out its offline cache (service
  worker).

Problems with OpenCode itself belong in [its own repository](https://github.com/anomalyco/opencode);
problems with sessions, sign-in or the installation belong
[here](https://github.com/ServerlessLife/opencode-on-serverless/issues).

## About the name

[OpenCode](https://opencode.ai) is a trademark of Anomaly. "OpenCode on Serverless" uses the name, also in its logo, only to say
what it deploys. This project is not built by the OpenCode team and is not affiliated with, endorsed or
sponsored by Anomaly.

## Next

- [Try it: quick start](../guide/quick-start.md)
- [What it costs](costs.md)
- [How it works inside](../how-it-works/architecture.md)
