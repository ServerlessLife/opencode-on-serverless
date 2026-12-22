---
title: Deploy from GitHub Actions
description: Build and deploy your own OpenCode on Serverless installation from GitHub Actions, without AWS keys stored in GitHub.
---

# Deploy from GitHub Actions

The workflow `.github/workflows/ci.yml` runs the checks on every push and pull request and, when
they pass on `main` (a push, or a run by hand), deploys one installation. It signs in to AWS through GitHub's OpenID Connect — no AWS keys are stored in
GitHub. What it needs in the AWS account is created once by `cicd/github-actions-role.yaml`.

What has run so far is listed in [Status](../why/status.md). If a deploy fails with "AccessDenied",
the message names the missing action, which then belongs in `cicd/github-actions-role.yaml`.

## What the role stack creates

| Resource             | Purpose                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity provider    | Lets the account trust GitHub's tokens. An account has only one: if it exists, pass its ARN                                                       |
| `DeployRole`         | Assumed by the deploy job. May push the session image, upload the packaged code, and create or update **one** stack — only through the role below |
| `CloudFormationRole` | What CloudFormation creates the installation with: the stack's own roles, Lambdas, tables, buckets, CloudFront and the AgentCore runtime          |
| ECR repository       | The session image (keeps the last 5)                                                                                                              |
| Artifact bucket      | The built releases: Lambda archives, web files, template (objects expire after 30 days)                                                           |

The deploy role is trusted only for jobs of this repository that run in the GitHub environment
`installation`. Protect that environment in GitHub: whoever can run a job in it can deploy.

## Setup, once

### 1. In AWS (an administrator)

Find out whether the account already has GitHub's identity provider:

```bash
aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[?contains(Arn,'token.actions.githubusercontent.com')].Arn" --output text
```

Find out how GitHub names the repository in its tokens — `owner/name`, or `owner@id/name@id` for
a repository with immutable subjects (new repositories have them). The role trusts exactly this
name; with the other form the deploy job fails with "Not authorized to perform
sts:AssumeRoleWithWebIdentity":

```bash
gh api repos/<owner>/<repository>/actions/oidc/customization/sub --jq '.sub_claim_prefix | sub("^repo:"; "")'
```

Deploy the role stack in the region of the installation. Leave `OidcProviderArn` out when the
command above printed nothing; `StackName` and `NamePrefix` are the names the installation will
have (or has):

```bash
aws cloudformation deploy \
  --stack-name opencode-cloud-cicd \
  --template-file cicd/github-actions-role.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides \
    GitHubRepository=<the name printed below> \
    StackName=opencode-cloud \
    NamePrefix=opencode-cloud \
    OidcProviderArn=<ARN printed above, or leave this line out>
```

Print its outputs; they are the values for step 3:

```bash
aws cloudformation describe-stacks --stack-name opencode-cloud-cicd --query 'Stacks[0].Outputs[].[Description,OutputValue]' --output text
```

In GitHub mode `app` or `oauth`, the App's Client ID and secrets go into Parameter Store
([GitHub access](github-access.md)), before or after the first deploy: sign-in
works as soon as they are there.

### 2. In GitHub: the environment

Repository → Settings → Environments → **New environment**, name `installation`. Recommended:
under "Deployment branches and tags" allow only `main`, and add yourself as required reviewer
if a deploy should wait for a click.

### 3. In GitHub: the variables

Repository → Settings → Secrets and variables → Actions → **Variables** (repository variables;
none of them is a secret).

| Variable                                                                               | Value                               | Required                  |
| -------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------- |
| `DEPLOY_ROLE_ARN`                                                                      | Output of the role stack            | yes                       |
| `CLOUDFORMATION_ROLE_ARN`                                                              | Output of the role stack            | yes                       |
| `IMAGE_REPOSITORY`                                                                     | Output of the role stack            | yes                       |
| `IMAGE_REPOSITORY_ARN`                                                                 | Output of the role stack            | yes                       |
| `ARTIFACT_BUCKET`                                                                      | Output of the role stack            | yes                       |
| `AWS_REGION`                                                                           | Region of the installation          | yes                       |
| `STACK_NAME`                                                                           | As given to the role stack          | yes                       |
| `NAME_PREFIX`                                                                          | As given to the role stack          | if not `opencode-cloud`   |
| `FIRST_ADMIN`                                                                          | GitHub user name of the first admin | yes, for the first deploy |
| `GH_MODE`                                                                              | `app`, `token` or `oauth`           | yes, for the first deploy |
| `RUNTIME_NAME`, `SESSION_POLICY_ARNS`, the Parameter Store paths, `AGENT_ROLE_PATTERN` | See `config.example.env`            | no                        |

The variables carry the names of `config.example.env`, except `GITHUB_MODE`: GitHub allows no
variable that starts with `GITHUB_`, so it is `GH_MODE`. The App's Client ID is not a variable:
it is in Parameter Store with the App's secrets ([GitHub access](github-access.md)). The workflow writes the optional ones into a `config.env` for the scripts.

A variable that is not set keeps the template's default on a new stack and the current value
on an existing one. To empty a value that was set before, change the stack parameter by hand
once.

With the GitHub CLI, for example:

```bash
gh variable set AWS_REGION --body eu-west-1
```

Until `DEPLOY_ROLE_ARN` is set, the deploy job is skipped — so a fork does not fail.

### 4. First run

Actions → **CI** → Run workflow (or push to `main`). A first deploy takes about 25 minutes (image build about
10, stack about 13). Then open the address in the run's summary and continue with
[First sign-in and Settings](repositories.md); in modes `app` and
`oauth` set the callback URL first.

## What a run does

1. The checks, in two jobs: types, lint, format, local tests and the build; and the session
   image, built and started once to see that it answers the health check.
2. On `main`, when both passed, the deploy job: assumes the deploy role.
3. Computes the image tag from `versions.env` and `image/`. If that image is not in the
   repository yet, builds and pushes it.
4. Builds the release (`package.sh`: compiles the Lambdas and the pages from TypeScript, writes
   the deployable template), uploads it, and updates the stack.

Every push to `main` runs the deploy job. One that changes nothing that is deployed
(documentation, tests) uploads the same release again and leaves the stack as it is. A pull
request runs the checks only.

A push that changes neither `image/` nor `versions.env` leaves the runtime alone, so running
and sleeping sessions are not affected. One that does replaces the runtime version: about ten
minutes, and the saved state of sleeping sessions is erased — push branches first.

## Moving an existing installation under the workflow

Give the role stack the existing stack's `StackName` and `NamePrefix`. The first run builds a
new image in the new repository, which replaces the runtime version once (see [What a run does](#what-a-run-does)). The
workflow sets only the variables you defined; everything else keeps its value.

## Limits

- One installation per repository. A second one (for example a test stack) needs a second role
  stack and a copy of the workflow with other variable names.
- The CloudFormation role may manage every CloudFront and AgentCore resource of the account
  (those services name resources themselves) and every bucket whose name contains
  `-sitebucket-` or `-codebucket-`.
- Whoever can change the template through this repository can make the stack create roles
  named after it with any permissions. Protect `main` and the environment accordingly.
- Deleting the installation is not part of the workflow; an administrator deletes the stack.
