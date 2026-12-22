---
title: Platform limits of AgentCore
description: Limits of Amazon Bedrock AgentCore Runtime, CloudFront and CloudFormation found while building this tool, and how each is handled.
---

# Platform limits

- **Lazy image loading.** A VM reads the image's files at about 10 MB/s on first access, so the
  first use of a large tool (OpenCode, the AWS CLI, the browser) is slow once per VM start. The
  wrapper reads OpenCode's binary early for that reason.
- **The container runs once without a session** when a runtime version is created. If it exits
  then, the deploy fails with "An internal error occurred". The wrapper therefore waits
  indefinitely for a session.
- **Session storage is mounted late.** At VM start the folder is an empty placeholder; the
  wrapper waits for the real mount. A woken session's files appear a moment after that, and the
  storage client caches "no such file" for up to an hour unless the folder changes — the
  wrapper creates and removes a small file before each look.
- **Session storage is tied to the runtime version**, is a preview feature, holds 1 GB per
  session and is erased after 14 idle days. Hence the checkout and OpenCode's database live on
  the VM's local disk and only a compact copy is saved.
- **CloudFormation cannot set a runtime's session port** and drops it on every update; the
  `Ports` custom resource sets it again.
- **Session endpoints break streamed responses over HTTP/1.1**; CloudFront asks for HTTP/2 to
  the VM and the forwarder translates.
- **`/ping` must report when the status last changed**, not the current time; otherwise
  AgentCore restarts its idle count on every ping and the VM runs until the 8-hour maximum.
- **AgentCore keeps VMs ready** for minutes before a session gets one, so activity is counted
  from the session's start, not the process's.
- **A runtime with a JWT authorizer refuses AWS-signed calls**; the portal calls it with the
  signed-in person's own token.
- **An OpenID Connect provider for the account's own token issuer cannot be created** ("use
  AssumeRole instead"), so AWS access for sessions always ends in `sts:AssumeRole`.
- **A session lives at most 8 hours** awake in one stretch (AgentCore's maximum).
