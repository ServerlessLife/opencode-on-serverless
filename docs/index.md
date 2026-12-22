---
layout: home
title: OpenCode on Serverless
titleTemplate: Cloud coding agents on AWS
hero:
  name: OpenCode on Serverless
  text: Cloud coding agents in your own AWS account
  tagline: Start an <a href="https://opencode.ai">OpenCode</a> session from any browser. Each one gets its own microVM and its own branch, keeps working when you close the tab, and costs nothing while it sleeps.
  actions:
    - theme: brand
      text: Quick start
      link: /guide/quick-start
    - theme: alt
      text: What it is
      link: /why/overview
    - theme: alt
      text: GitHub
      link: https://github.com/ServerlessLife/opencode-on-serverless
features:
  - title: One microVM per session
    details: Every session runs OpenCode in its own Amazon Bedrock AgentCore microVM, with its own checkout. Run as many side by side as you like.
    link: /how-it-works/architecture
    linkText: Architecture
  - title: Nothing billed while it sleeps
    details: No servers, and no Lambda between your browser and a running session. You pay for a session's CPU and memory while it is awake.
    link: /why/costs
    linkText: What it costs
  - title: Sessions pick up where they left off
    details: An idle session goes to sleep. Open it again and the conversation, the commits and the uncommitted files are back.
    link: /guide/sessions
    linkText: Working in sessions
  - title: Stored credentials stay out of the VM
    details: With a GitHub App, a session gets a one-hour token for its own repository. AWS access is one hour at a time too. The App key and AWS keys never enter a session.
    link: /how-it-works/security
    linkText: Security model
  - title: Made for teams
    details: Sign in with GitHub. Everyone sees only their own sessions, and you decide who may use which repository.
    link: /guide/repositories
    linkText: Repositories and people
  - title: Tasks from GitHub Actions
    details: A workflow can start a session that works on a prompt. No secret is stored in GitHub.
    link: /guide/tasks
    linkText: Start a task
---

## All your sessions in one place

<figure class="product">
<img class="on-light" src="/sessions-light.webp" width="2400" height="980" alt="The sessions page: two sessions working, one ready and one asleep, each with its repository, commits and changed files">
<img class="on-dark" src="/sessions-dark.webp" width="2400" height="980" alt="The sessions page: two sessions working, one ready and one asleep, each with its repository, commits and changed files" loading="lazy">
<figcaption>The sessions page, with sample data. “Open” brings you into OpenCode's own web interface.</figcaption>
</figure>

## How it works

<div class="flow">
<div><strong>Your browser</strong>Opens one address, served by CloudFront: the sessions page and OpenCode's own web interface.</div>
<div><strong>A microVM for each session</strong>Runs OpenCode on a checkout of your repository. The browser talks to it directly through CloudFront.</div>
<div><strong>Two small Lambdas</strong>Run for milliseconds: one signs you in and lists sessions, the other hands a session its credentials.</div>
</div>

Everything is one CloudFormation stack in your account. [Read how a request reaches a session](/how-it-works/architecture).

## Get started

> [!WARNING]
> The project is experimental and has no public release yet. [What is tested and what is not](/why/status).
> Until the first release you [install a build of your own](/guide/install#from-this-folder).

From the first release on, one command installs it:

```bash
npx opencode-on-serverless
```

Then add a repository and a model key, and press **+ New VM**. The [quick start](/guide/quick-start)
goes through every step.

## Questions

### Is this made by the OpenCode team?

No, and it is not a fork either. It is only a way to deploy [OpenCode](https://opencode.ai): it runs the official release and
does not change OpenCode's code, which is not in this project's repository. OpenCode is a trademark of
Anomaly. [Not a fork, and about the name](/why/overview#not-a-fork-of-opencode).

### Where do my code and my keys go?

They stay in your AWS account, apart from what is pushed to GitHub and what OpenCode sends to the model
provider you choose. [Security model](/how-it-works/security).

### Which models can I use?

Any provider OpenCode supports, with your own key. Keys can be shared by the team or personal.
[Model keys](/guide/model-keys).

### What does it cost?

AWS bills the CPU and memory of sessions that are awake. A first estimate for four sessions a day was
about 18 USD a month, without model usage; it has not been measured. [What it costs](/why/costs).
