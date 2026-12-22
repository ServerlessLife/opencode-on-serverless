---
title: Design decisions
description: The goals that shaped OpenCode on Serverless and the alternatives that were rejected, with the reasons.
---

# Design decisions

## Goals that shaped it

- **Everything serverless.** Nothing runs, and nothing is billed, while no session is awake.
- **No always-billed Lambda in the request path.** A browser tab connected to a running session
  talks to the session's VM through CloudFront only. Lambdas run for sign-in, for the session
  list, and when a VM asks for a credential — milliseconds each.
- **Simple.** One CloudFormation template, TypeScript without a bundler or a framework. Node
  runs most of it from source; only the Lambdas, the browser pages and the installer are
  compiled (see [TypeScript and the build](../contributing/development.md#typescript-and-the-build)).
- **OpenCode unchanged.** OpenCode runs inside each session's VM as `opencode serve`; its own
  web UI is hosted statically. The tool adds a thin layer around it.
- **As few secrets as possible inside a session.** The coding agent runs shell commands as the same
  user as everything else in the VM, so whatever the VM holds, the agent can read.

## Alternatives that were rejected

| Alternative                                         | Why not                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Lambda microVMs for the sessions                    | Dearer for sessions that wait a long time between prompts                                        |
| One central OpenCode with remote tools              | Sessions would share one process; no isolation per session                                       |
| A streaming Lambda in front of the sessions         | Billed for as long as a tab is open                                                              |
| Cognito or IAM Identity Center for sign-in          | More parts; Cognito stays the fallback if the account-signed token route ever breaks             |
| A custom OpenCode UI plugin                         | The 2.6 web build does not run custom UI plugins                                                 |
| Secrets Manager                                     | Parameter Store `SecureString` is free                                                           |
| Checkout and OpenCode's database on session storage | SQLite locking on NFS, and 1 GB is too small                                                     |
| A per-project image with the repository baked in    | Fast start, but every project needs its own image build; one generic image is simpler to install |
