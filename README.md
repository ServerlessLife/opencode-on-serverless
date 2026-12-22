<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/public/serverless-logo-dark.svg">
    <img src="docs/public/serverless-logo-light.svg" width="560" alt="OpenCode on Serverless">
  </picture>
</h1>
<p align="center">
  <strong>Cloud coding agents in your own AWS account</strong><br>
  <a href="https://www.oc-serverless.com">www.oc-serverless.com</a>
</p>
<p align="center">
  <a href="https://www.serverlesslife.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/public/author-logo-dark.svg">
      <img src="docs/public/author-logo-light.svg" width="40" alt="">
    </picture><br>
    By Serverless Life
  </a>
</p>

Run [OpenCode](https://opencode.ai) sessions in the cloud, in your own AWS account: open one web
address, sign in with GitHub, start a session. Each session runs OpenCode in its own Amazon Bedrock
AgentCore microVM, with a checkout of your repository on its own branch. Close the tab and the agent
keeps working; come back later and the session is still there.

- **Serverless.** One CloudFormation stack. Nothing is billed for sessions while they sleep, and no
  Lambda sits between your browser and a running session.
- **OpenCode's own web UI**, with all of your sessions in it.
- **Several people, several repositories.** Everyone sees only their own sessions.
- **Sessions survive.** A session sleeps when idle and wakes with its conversation, commits and
  uncommitted files.
- **Stored credentials stay out of the VM.** The GitHub App key and AWS keys never enter a session.
- **Tasks from GitHub Actions.** A workflow can start a session that works on a prompt.

> [!WARNING]
> Experimental, with no public release yet. [What is tested and what is not](docs/why/status.md).

## Documentation

| Part                | Start here                                                                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Why**: purpose    | [What it is](docs/why/overview.md) · [Costs](docs/why/costs.md) · [Alternatives](docs/why/comparison.md) · [Status](docs/why/status.md)                                |
| **Guide**: using it | [Quick start](docs/guide/quick-start.md) · [Working in sessions](docs/guide/sessions.md) · [Install](docs/guide/install.md) · [Reference](docs/guide/reference.md)     |
| **How it works**    | [Architecture](docs/how-it-works/architecture.md) · [Security model](docs/how-it-works/security.md) · [Design decisions](docs/how-it-works/design-decisions.md)        |
| **Contributing**    | [Development](docs/contributing/development.md) · [Publish a release](docs/contributing/releasing.md) · [AGENTS.md](AGENTS.md), the rules for changing this repository |

## Not a fork of OpenCode

This is not a fork of [OpenCode](https://opencode.ai), only a way to deploy it. It does not modify OpenCode: sessions run the
official release, and OpenCode's code is not in this repository.
[What exactly is added around it](docs/why/overview.md#not-a-fork-of-opencode).

**About the name:** OpenCode is a trademark of Anomaly. This project uses the name only to say what it
deploys. It is not built by the OpenCode team and is not affiliated with, endorsed or sponsored by Anomaly.

## Licence

[Mozilla Public License 2.0](LICENSE). By [Serverless Life](https://www.serverlesslife.com). AWS and Amazon
Bedrock are trademarks of Amazon.com, Inc. or its affiliates.
