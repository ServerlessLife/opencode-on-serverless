---
title: What it costs to run
description: What OpenCode on Serverless costs on AWS, which parts are billed per use, and what is billed while no session runs.
---

# What it costs

You pay AWS for what your sessions use, and your model provider for the model. The tool itself is
free.

| Part                                         | Billed                                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| Session VMs (AgentCore Runtime)              | For the CPU and memory a session uses **while it is awake**. The main cost |
| CloudFront, S3, DynamoDB (on demand), Lambda | Per use; expected to stay within cents a month for a small team            |
| Secrets (Parameter Store `SecureString`)     | Nothing                                                                    |
| Model usage                                  | By your model provider, with your own keys                                 |
| Your own build only                          | Storage of the session image (about 2 GB) in ECR, and of the build in S3   |

There is no fixed monthly part worth naming, and no Lambda is billed while you work in a session:
the browser talks to the VM through CloudFront only.

## An estimate

Four sessions a day on twenty days a month came to about **18 USD a month**, without model usage.
This is a calculation, **not a measured bill**.

## What keeps the cost down

- **Sessions sleep.** A VM stops after the time each person sets, by default 15 minutes without
  activity. See [Sleep and wake](../guide/sessions.md#sleep-and-wake).
- **Leaving a tab open is free.** The sessions page never wakes a VM, and an open session is left
  after the same time without input.

There are **no limits** per person: whoever may sign in can keep any number of sessions awake.
Choose [who may sign in](../guide/repositories.md#who-may-sign-in) accordingly, and set an AWS
budget alarm if you need one.
