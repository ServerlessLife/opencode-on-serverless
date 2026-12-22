---
title: Configuration reference
description: Every CloudFormation stack parameter and every config.env variable of OpenCode on Serverless.
---

# Configuration reference

Installer options are in [Install](install.md#installer); what an admin sets in the browser is in
[Repositories, people and settings](repositories.md).

## Stack parameters

| Parameter               | Default                                    | Meaning                                                                   |
| ----------------------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| `NamePrefix`            | `opencode-cloud`                           | Prefix of Lambda function names and other named resources                 |
| `RuntimeName`           | `opencode_cloud`                           | AgentCore runtime name (letters, digits, underscores)                     |
| `ImageArchitecture`     | `X86_64`                                   | `X86_64` or `ARM64`, as the image was built                               |
| `FirstAdmin`            | —                                          | GitHub user name of the first admin                                       |
| `GitHubMode`            | `app`                                      | `app`, `token` or `oauth`                                                 |
| `ClientIdParameter`     | `/opencode-cloud/github-app-client-id`     | Modes `app`, `oauth`: parameter with the Client ID                        |
| `ClientSecretParameter` | `/opencode-cloud/github-app-client-secret` | Modes `app`, `oauth`: parameter with the client secret                    |
| `PrivateKeyParameter`   | `/opencode-cloud/github-app-private-key`   | Mode `app`: parameter with the private key (PEM)                          |
| `SharedTokenParameter`  | `/opencode-cloud/github-token`             | Mode `oauth`: parameter with the token all sessions use                   |
| `UserTokenPath`         | `/opencode-cloud-session/github-tokens`    | Mode `token`: where each person's token is stored                         |
| `SessionEnvPath`        | `/opencode-cloud-session/env`              | Where shared model keys are stored                                        |
| `UserEnvPath`           | `/opencode-cloud-session/users`            | Where personal model keys are stored (`<path>/<user>/<NAME>`)             |
| `AwsKeysPath`           | `/opencode-cloud-session/aws-keys`         | Where AWS access keys and broker tokens of repository entries are stored  |
| `AgentRolePattern`      | `arn:aws:iam::*:role/opencode-agent-*`     | Roles the installation may assume for sessions                            |
| `TokenAudience`         | `opencode-cloud`                           | Audience of the sign-in tokens                                            |
| `SessionPolicyArns`     | empty                                      | Managed policies for all session VMs, for AWS access in this same account |

Where the release's files are, its session image and its version are not parameters: the build
writes them into the template (a release's by `release.sh`, your own build's by `deploy.sh`
from `config.env`). Switching to another release is therefore replacing the template.

Two installations in one account need different `NamePrefix`, `RuntimeName` and — if they must
not share keys and tokens — different Parameter Store paths.

## Settings of your own build

`config.env` is read by `build-image.sh`, `package.sh` and `deploy.sh`. Copy `config.example.env` to `config.env`
(git-ignored, never committed). A setting that is not set keeps the template's default on a new
stack and the current value on an existing one. The pinned versions are in `versions.env`, which
is part of the repository. The deploy workflow takes the same names from GitHub variables.

| Variable                                                                                            | Meaning                                                                                                                                |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `STACK_NAME`                                                                                        | CloudFormation stack name                                                                                                              |
| `NAME_PREFIX`, `RUNTIME_NAME`                                                                       | Parameters `NamePrefix`, `RuntimeName`                                                                                                 |
| `AWS_PROFILE`, `AWS_REGION`                                                                         | AWS CLI profile and region the scripts use                                                                                             |
| `FIRST_ADMIN`                                                                                       | Parameter `FirstAdmin`                                                                                                                 |
| `GITHUB_MODE`                                                                                       | Parameter `GitHubMode`                                                                                                                 |
| `CLIENT_ID_PARAMETER`, `CLIENT_SECRET_PARAMETER`, `PRIVATE_KEY_PARAMETER`, `SHARED_TOKEN_PARAMETER` | Parameter names of the Client ID and the secrets                                                                                       |
| `USER_TOKEN_PATH`, `SHARED_ENV_PATH`, `USER_ENV_PATH`, `AWS_KEYS_PATH`                              | Parameter Store paths the portal writes to                                                                                             |
| `SESSION_POLICY_ARNS`                                                                               | Parameter `SessionPolicyArns` (comma-separated, may be empty)                                                                          |
| `IMAGE_REPOSITORY`, `IMAGE_REPOSITORY_ARN`                                                          | ECR repository of the session image (URI without tag, and its ARN)                                                                     |
| `IMAGE_TAG`                                                                                         | Tag to build and deploy; use a new one for every build                                                                                 |
| `IMAGE_ARCHITECTURE`                                                                                | `X86_64` or `ARM64`                                                                                                                    |
| `OPENCODE_VERSION`, `PLAYWRIGHT_VERSION`                                                            | In `versions.env`: OpenCode in the image **and** of the web UI (always the same); the Playwright version whose browser is in the image |
| `ARTIFACT_BUCKET`, `ARTIFACT_PREFIX`                                                                | Your bucket and folder for the packaged code and web UI                                                                                |
| `CLOUDFORMATION_ROLE_ARN`                                                                           | Optional role CloudFormation deploys with                                                                                              |
