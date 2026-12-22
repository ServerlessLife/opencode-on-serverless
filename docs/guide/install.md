---
title: Install OpenCode on Serverless on AWS
description: Install OpenCode on Serverless into your AWS account with a CloudFormation launch link, the npx installer or your own build.
---

# Install

One CloudFormation template, three ways to deploy it: a launch link, an installer, or a build of
your own.

## Before you install

- **An AWS account and region with Bedrock AgentCore Runtime.** Any such region works; the
  stack copies its code into your account.
- **The AWS CLI**, signed in with rights to create the stack (IAM roles, Lambda, DynamoDB, S3,
  CloudFront, AgentCore runtime).
- **IAM outbound identity federation** — the account feature that signs the sign-in tokens.
  The stack switches it on by itself if it is off. Deleting the stack leaves it on.
- **A session image.** A published release brings a public one. Without a release, build it
  yourself (see [From this folder](#from-this-folder)).
- **A GitHub mode**: how people sign in, see [GitHub access](github-access.md).

One template, three ways to deploy it. Every way ends with the stack outputs:

| Output                                    | Use                                                         |
| ----------------------------------------- | ----------------------------------------------------------- |
| `Address`                                 | Open this in a browser                                      |
| `GitHubCallbackUrl`                       | Modes `app` and `oauth`: set as the callback URL of the App |
| `TokenIssuer`                             | Issuer of the sign-in tokens (information)                  |
| `RuntimeArn`, `TokenUrl`, `SessionsTable` | For debugging                                               |

Creating the stack takes about 13 minutes (the AgentCore runtime and CloudFront are slow).

## Launch-stack link

Available from the first published release (the link is in the GitHub release notes). It opens
the CloudFormation console with the release's template, which names its files and its session
image itself. Enter `FirstAdmin` and `GitHubMode`, acknowledge that the stack creates IAM
resources (some with names), and create it. Later releases are installed from Settings →
Version ([Upgrades](upgrade-remove.md#upgrades)).

## Installer

```bash
npx opencode-on-serverless
```

Asks for stack name, region, first admin and GitHub mode; in `app` mode it can create the
GitHub App through GitHub's app-manifest flow (your browser opens, you confirm on GitHub) and
store its secrets; then it creates or updates the stack and lists what is left to do. It needs
the AWS CLI. Running it again updates the stack.

| Option                                  | Meaning                                                              |
| --------------------------------------- | -------------------------------------------------------------------- |
| `--stack <name>`                        | Stack name                                                           |
| `--region <region>`, `--profile <name>` | AWS region and CLI profile                                           |
| `--first-admin <github user>`           | The first admin                                                      |
| `--mode app\|token\|oauth`              | GitHub mode                                                          |
| `--client-id <id>`                      | Use an existing GitHub App or OAuth App                              |
| `--org <organisation>`                  | Create the GitHub App in an organisation                             |
| `--release-bucket`, `--release-prefix`  | Install another release (its template names its files and its image) |
| `--role-arn <arn>`                      | Role CloudFormation deploys with                                     |
| `--param <Key>=<Value>`                 | Any other stack parameter, repeatable                                |
| `--dry-run`                             | Print the commands, change nothing                                   |

A session image of your own is a build of your own: use `deploy.sh` ([From this folder](#from-this-folder)).

## From this folder

Your own build, with your own image and bucket. Needs Docker (image only), Node 24 or newer
with npm, zip, curl and the AWS CLI.

1. Copy `config.example.env` to `config.env` (git-ignored) and fill it in — see
   [`config.env`](reference.md#settings-of-your-own-build). The ECR repository and the artifact bucket must exist.
2. Build and push the session image (about 2 GB; needed again only when `image/`,
   `OPENCODE_VERSION` or `PLAYWRIGHT_VERSION` change — use a new `IMAGE_TAG` each time):

   ```bash
   ./build-image.sh
   ```

3. Package and deploy:

   ```bash
   ./deploy.sh
   ```

`deploy.sh` first builds the release with `package.sh`: it installs the development
dependencies (`npm ci`) when `node_modules` is missing, compiles the Lambdas and the pages from
TypeScript, and writes the deployable template — `opencode-cloud.yaml` in the folder is its
source and cannot be deployed as it is. It takes OpenCode's web UI out of the `opencode` binary
of `OPENCODE_VERSION`; when that version is not on the PATH it installs a private copy under
`.cache/`. A second
environment: another copy, with other names, used with `CONFIG=<file>`. To deploy from GitHub
Actions instead, see [Deploy from GitHub Actions](deploy-from-ci.md).

## What is configured where

| Where                                         | What                                                                                              | Who          | Changing it             |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------ | ----------------------- |
| Stack parameters                              | Names, the first admin, the GitHub mode, Parameter Store paths                                    | Installer    | Stack update            |
| The template itself                           | The release: its files, its session image, its version                                            | —            | Settings → Version      |
| Parameter Store (by hand or by the installer) | The App's Client ID, client secret and private key, or the shared GitHub token                    | Installer    | Overwrite the parameter |
| **Settings** → Repositories, Installation     | Repositories, who may sign in, admins, AWS access per repository, tasks switch, shared model keys | Admins       | At once, no deploy      |
| **Settings** → You                            | Own sleep time, own model keys, own GitHub token (mode `app`)                                     | Every person | At once                 |
| `config.env`                                  | The same stack parameters, for installs from this folder                                          | Installer    | Run `deploy.sh` again   |

## Next

[Sign in and add your repositories](repositories.md).
