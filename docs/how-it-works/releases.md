---
title: How releases work
description: What a release consists of, how it is copied into your account, and how an installation switches between releases safely.
---

# How releases work

A release is a folder of files, built by `package.sh`, and a template that names it:

| File                                   | Holds                                                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `portal.zip`, `token.zip`              | The compiled portal and token Lambdas                                                                      |
| `setup.zip`                            | The compiled custom resources `TokenIssuer` and `Ports` (`lambda/setup/`)                                  |
| `web/`                                 | The web files, unpacked: OpenCode's web UI and this project's pages                                        |
| `web.json`                             | The list of the files under `web/` with their content types (made by `scripts/web-manifest.ts`)            |
| `opencode-cloud.yaml`                  | The built template, naming this folder, the session image and the version                                  |
| `agent-role.yaml`, `agent-broker.yaml` | Templates for a project account, opened from Settings by quick-create links (see "What a session may get") |
| `content-hash` (not uploaded)          | A short hash of the web files and the compiled Lambdas; names the folder for `deploy.sh`                   |

The custom resource `SiteDeploy` copies the three Lambda archives into the stack's own
`CodeBucket` (Lambda code must be in the stack's region) and every file that `web.json` lists
from the release bucket into `SiteBucket`, with its content type; on delete it empties both. It
reads the release only by object name, so a public release bucket needs to allow `s3:GetObject`
and no listing. That is what lets one public release bucket serve every region, and what makes
the launch-stack link, the installer and `deploy.sh` three fronts of the same template.

`opencode-cloud.yaml` in the repository is the template's source. Two pieces of code have to be
in the template itself: `SiteDeploy` (it is what brings all other code into the stack's region,
so it cannot come from there) and the CloudFront router function. They are written as
`template/site-deploy.ts` and `template/router.ts`; `scripts/build-template.ts` puts their code, with
the types removed, in place of the `#include <file>.ts` lines. Lambda limits such inline code
to 4096 characters, which the build checks.

The same script writes the release into the template, in place of marks like
`<<RELEASE_BUCKET>>` (written here without their meaning): the bucket and folder of the files,
the session image (and its private ECR repository, if any), the release version (empty for a
build of your own) and the OpenCode version. They are not stack parameters, so a template is
one release, and its pages and its image cannot come from two different ones. `release.sh`
builds a release's template, `deploy.sh` one for your own build; the deployable template is
always one of those, never `opencode-cloud.yaml` as it is.

### Releases and switching between them

`release.sh` also adds the release to `releases.json` at the root of the release bucket
(`scripts/releases.ts`): version, OpenCode version, date, template URL and the link to its
GitHub release. Releases are never deleted.

```text
Settings → Version ──GET /api/version──▶ portal ──▶ releases.json (kept 5 min), stack status
                  ──POST /api/admin/update {version}──▶ portal (admin?)
                       └─ CloudFormation UpdateStack(release's template, every parameter
                          UsePreviousValue, RoleARN = updater role) ──▶ runs on its own
```

- **`/api/version`** (everyone signed in) answers what the installation runs (from the
  portal's environment, written in by the build) and, for a release, the published releases
  with whether each is newer, and the state of the last switch: the settings-table item
  `update` (target, from, who, when) together with the stack's status — running while the
  stack is `…_IN_PROGRESS`, failed when CloudFormation rolled back and the installed version is
  not the target. The sessions page shows the note from it; Settings → Version the list.
- **`/api/admin/update`** (admins) takes a version from `releases.json`, refuses while the
  stack is being changed, reads the release template's parameters (`GetTemplateSummary`) and
  keeps the value of every one the stack has; a parameter the release adds takes its default.
  A build of its own answers that it updates from its repository.
- **The updater role** (`UpdaterRole`, a release only) is what CloudFormation runs the switch as.
  Like the deploy role of `cicd/`, it may change only what the template holds: roles named after
  the stack, functions named after `NamePrefix`, the stack's tables and buckets, CloudFront and
  AgentCore.
- **The permissions boundary** (`Boundary`, a release only) is on every role of the stack,
  updater included. It allows everything but IAM, reading IAM, the token issuer switch, and
  managing roles of the stack **only with this boundary on them**; it denies changing any
  managed policy and removing a boundary. The updater may create or change a role only when
  the role carries the boundary. So no template from the release bucket can give the
  installation IAM rights beyond it, whoever publishes it — the release publisher's reach into
  an installation stops there. Its name holds the stack's id, so the policy can name itself in
  its conditions.
- **The portal** may `UpdateStack` only its own stack, only with a template URL in the release
  bucket and only as the updater role (IAM conditions `cloudformation:TemplateUrl` and
  `cloudformation:RoleArn`), and pass only that role.
- **Kept on delete**: the updater role (CloudFormation deletes the stack as it) and the boundary
  (the updater may not delete it).
- **A build of its own** gets neither the role nor the boundary (the condition `IsRelease`): the
  deploy workflow's role, which may not create policies, can keep deploying it.

The other two custom resources, `TokenIssuer` and `Ports`, are ordinary Lambdas from
`setup.zip`. `Ports` signs its call to AgentCore by hand, because the field for the session
port may be newer than the AWS SDK of the Lambda runtime.
