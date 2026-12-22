---
title: Develop OpenCode on Serverless
description: Repository layout, TypeScript build, local tests and OpenCode updates for people who change OpenCode on Serverless.
---

# Development

For people (and coding agents) who change this repository. The rules are in
[AGENTS.md](https://github.com/ServerlessLife/opencode-on-serverless/blob/main/AGENTS.md).

## Layout

| Path                                                           | Purpose                                                                                                                                                                                    |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `opencode-cloud.yaml`                                          | The source of the CloudFormation template (one stack); `#include` lines mark where code from `template/` goes                                                                              |
| `template/site-deploy.ts`                                      | Custom resource `SiteDeploy`: copies a release into the stack's buckets. Written into the template                                                                                         |
| `template/router.ts`, `cloudfront.d.ts`                        | The CloudFront router function, written into the template; types of CloudFront's runtime                                                                                                   |
| `scripts/build-template.ts`                                    | Writes the deployable template: the transpiled code in place of `#include <file>.ts`, the release's values in place of marks                                                               |
| `scripts/releases.ts`                                          | Adds a release to `releases.json`, the list of published releases in the release bucket                                                                                                    |
| `lambda/portal/index.ts`                                       | Portal Lambda: sign-in, sessions, settings, model keys, tasks, version and the switch to another release                                                                                   |
| `lambda/token/index.ts`                                        | Token Lambda: GitHub tokens, model keys, AWS credentials; GitHub questions                                                                                                                 |
| `lambda/setup/issuer.ts`                                       | Custom resource `TokenIssuer`: finds the account's token issuer, switches the feature on if it is off                                                                                      |
| `lambda/setup/ports.ts`                                        | Custom resource `Ports`: sets the session port on the runtime (hand-signed call) and waits until it is `READY`                                                                             |
| `lambda/setup/respond.ts`                                      | Shared by the two: sends a custom resource's answer to CloudFormation                                                                                                                      |
| `image/Dockerfile`                                             | The generic session image                                                                                                                                                                  |
| `image/wrapper.ts`                                             | Entry point in the VM: start, save, restore, sleep, status                                                                                                                                 |
| `image/front.ts`                                               | Forwarder on the session port (HTTP/2 → OpenCode, WebSocket pass-through)                                                                                                                  |
| `image/session-lambda.ts`                                      | Calls the token Lambda as this session (SigV4 + session secret)                                                                                                                            |
| `image/github-token.ts`, `git-credential-opencode-cloud`, `gh` | GitHub token for git and `gh`                                                                                                                                                              |
| `image/aws-credentials.ts`                                     | `credential_process` helper of the AWS CLI                                                                                                                                                 |
| `image/status.ts`, `aws.ts`                                    | Status record and sleep setting in DynamoDB; minimal signed AWS calls                                                                                                                      |
| `web/sessions.html`, `cloud.ts`                                | Sessions page; list component and overlay on OpenCode (served as `/cloud.js`)                                                                                                              |
| `web/settings.ts`, `style.ts`                                  | Settings; the shared look (served as `/settings.js`, `/style.js`)                                                                                                                          |
| `web/signin.html`, `signin.ts`                                 | Token sign-in form and its script (served as `/signin.js`)                                                                                                                                 |
| `scripts/fetch-ui.ts`                                          | Copies OpenCode's web UI out of the `opencode` binary                                                                                                                                      |
| `scripts/web-manifest.ts`                                      | Writes `web.json`: the list of a release's web files with their content types                                                                                                              |
| `package.json`, `tsconfig.json`, `tsconfig.build.json`         | Scripts `typecheck`, `lint`, `format`, `build`, `test`; compiler settings for everything; what the build compiles                                                                          |
| `config.example.env`, `versions.env`                           | Settings of an install from this folder (copy to the git-ignored `config.env`); the pinned versions                                                                                        |
| `build-image.sh`                                               | Builds and pushes the session image                                                                                                                                                        |
| `package.sh`                                                   | Builds a release's files: `portal.zip`, `token.zip`, `setup.zip`, `web/`, `web.json`, `content-hash`                                                                                       |
| `deploy.sh`                                                    | `package.sh` → your bucket → the template for that folder and your image → `aws cloudformation deploy`                                                                                     |
| `release.sh`                                                   | `package.sh` and the release's template → public bucket, adds it to `releases.json`; prints the launch-stack link                                                                          |
| `cli/`                                                         | The installer, published to npm as `opencode-on-serverless`                                                                                                                                |
| `.github/actions/start-task/`                                  | GitHub Action that starts a task                                                                                                                                                           |
| `tests/`                                                       | Local tests with stand-ins for AWS and GitHub                                                                                                                                              |
| `.github/workflows/release.yml`                                | Release on a version tag                                                                                                                                                                   |
| `cicd/github-actions-role.yaml`                                | Roles, image repository and bucket for the deploy workflow ([Deploy from GitHub Actions](../guide/deploy-from-ci.md))                                                                      |
| `claude-vm/`, `.claude/settings.json`                          | Developing in Claude Code cloud sessions: broker stack, setup script, hook ([claude-vm/README.md](https://github.com/ServerlessLife/opencode-on-serverless/blob/main/claude-vm/README.md)) |

## TypeScript and the build

All code is TypeScript. There is no bundler and no framework. Node 24 and newer runs a `.ts`
file directly by removing its types, so most of the code needs no build:

| Code                                                       | How it runs                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Session image scripts (`image/*.ts`)                       | From source, on the image's Node (`node /app/wrapper.ts`)                                  |
| GitHub Action (`.github/actions/start-task/start-task.ts`) | From source, on Node 24 that the action sets up                                            |
| Tests (`tests/*.ts`)                                       | From source; they load the Lambdas from source too                                         |
| Helper scripts (`scripts/*.ts`)                            | From source, called by `package.sh`, `deploy.sh` and `release.sh`                          |
| Lambdas (`lambda/portal`, `lambda/token`, `lambda/setup`)  | Compiled to `dist/lambda/<name>`; the Lambda runtime looks for a JavaScript handler file   |
| Browser pages (`web/*.ts`)                                 | Compiled to `dist/web/*.js`                                                                |
| Installer (`cli/install.ts`)                               | Compiled to `dist/cli`; Node does not strip types inside `node_modules`, where npx puts it |
| `template/site-deploy.ts`, `template/router.ts`            | Transpiled by `scripts/build-template.ts` and written into the template                    |

```bash
npm run typecheck
```

```bash
npm run build
```

- `npm run typecheck` is `tsc --noEmit` with `tsconfig.json` and covers everything, including
  the tests and the helper scripts.
- `npm run build` is `tsc -p tsconfig.build.json`: it compiles `lambda/`, `web/` and `cli/` to
  `dist/` (git-ignored), one JavaScript file per source file. `package.sh` runs the same build,
  adds a `package.json` with `{"type":"module"}` to each Lambda folder (the compiled Lambdas are
  ES modules) and zips it. The Lambdas use the AWS SDK of the Lambda runtime; the archives hold
  no `node_modules`.
- `scripts/build-template.ts` writes the deployable template (`opencode-cloud.yaml`, or the
  source template named as its second argument: `claude-vm/broker.yaml`). Every mark like
  `<<RELEASE_BUCKET>>` in it is replaced with the environment variable of that name, checked
  against a pattern; a mark without its variable fails the build. `deploy.sh` and `release.sh`
  set them (the list is `RELEASE_VALUES` in the script). `site-deploy.ts` and
  `claude-vm/broker.ts` are compiled to CommonJS with `esModuleInterop` (inline Lambda code is
  stored as `index.js` without a `package.json`; without the interop a default import of a
  Node built-in becomes `require(...).default`, which is undefined) and must not exceed 4096
  characters; `router.ts` is compiled to ES2019, because CloudFront's runtime knows neither `?.`
  nor `??`, and may contain no `${` other than `${AWS::Region}`, because the code goes through
  `!Sub`. The build fails when either rule is broken.
- The installer is built by `npm run build` in `cli/` (also its `prepack`), which copies
  `dist/cli` to `cli/dist`; the package publishes only that folder.

Rules for the code (the compiler enforces all but the second and third):

- Only syntax that can be erased (`erasableSyntaxOnly`): no enums, namespaces or parameter
  properties.
- `type`, not `interface`.
- No `any`.
- Relative imports are written with the `.ts` extension; the build rewrites it to `.js`.
- `strict` and `noUncheckedIndexedAccess`.

`package.json` lists development dependencies only: TypeScript, type packages, and the AWS SDK
clients for the type check and the local tests.

## Building and deploying from the folder

See [Install](../guide/install.md#from-this-folder). In short:

```bash
./build-image.sh
```

```bash
./deploy.sh
```

- `build-image.sh` is needed only when `image/`, `OPENCODE_VERSION` or `PLAYWRIGHT_VERSION`
  change. Always set a new `IMAGE_TAG` first: a deploy with a new image creates a new runtime
  version (about ten minutes) and erases the saved state of sleeping sessions.
- `deploy.sh` alone is enough for changes to the Lambdas, the pages and the template. An
  unchanged build has the same content hash and changes nothing.
- `deploy.sh` needs Node 24 or newer with npm (`package.sh` runs `npm ci` when `node_modules` is
  missing), zip, curl and the AWS CLI. It deploys the template that `package.sh` built, not
  `opencode-cloud.yaml` from the repository — that file still has its `#include` lines.
- Use a second stack for testing: copy `config.example.env`, change `STACK_NAME`, `NAME_PREFIX`,
  `RUNTIME_NAME` and the Parameter Store paths, run with `CONFIG=<file>`.

## Tests

```bash
npm ci
```

```bash
npm test
```

Run `npm run typecheck`, `npm run lint`, `npm run format`, `npm run build` and `npm test` after every change. Lint is oxlint (`.oxlintrc.json`: its correctness and suspicious rules, plus no `any`, `type` not `interface`, type-only imports), format is oxfmt (`.oxfmtrc.json`; it also formats the Markdown, YAML and JSON files). `npm ci` points git at `.githooks/`, whose pre-commit hook runs `npm run lint` and `npm run format:check`; the CI workflow runs the same two. The local tests run the real Lambda handlers against in-memory stand-ins; see
[../tests/README.md](https://github.com/ServerlessLife/opencode-on-serverless/blob/main/tests/README.md). They print one line per case for a person to read —
they are not assertions yet.

What has no automated test, and how it was checked by hand so far:

| Area                     | How                                                                                                                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages (`web/`)           | Playwright against a stand-in portal: routes fulfilled by the test, real `cloud.js` / `settings.js` / `style.js` (a browser needs the built files of `dist/web`; not repeated since the conversion to TypeScript) |
| Session VM (`image/`)    | A test stack and a test image whose entry point also accepts shell commands through `/invocations`; never deploy such an image to a real installation                                                             |
| Portal behind CloudFront | A test stack whose client-secret parameter holds a known value, so a script can sign `oc_session` cookies for test users                                                                                          |
| Installer                | `--dry-run`, a run against an existing stack, a fresh install and delete in mode `token`; App creation against stand-in GitHub servers                                                                            |

A proper end-to-end test (a fresh stack in mode `token`, one session, one prompt, an answer,
delete) is the most valuable missing piece; the tasks entry (`POST /api/tasks`) was built so
that such a test can start a session without a browser.

## Documentation and website

The Markdown files in `docs/` are both the documentation on GitHub and the website
[www.oc-serverless.com](https://www.oc-serverless.com), built with VitePress.

```bash
npm run docs:dev
```

```bash
npm run docs:build
```

- Link between pages with relative `.md` links, which work on GitHub and on the website. The build
  fails on a dead link.
- Every page has a `title` and a `description` of its own (search results show them) and an entry in
  the sidebar in `docs/.vitepress/config.ts`. The canonical address, the Open Graph tags, the
  structured data and the sitemap are made from these.
- `docs/internal/` is not part of the website.
- `website.yml` publishes to GitHub Pages. Once, in the repository's settings: Pages → Source
  "GitHub Actions" and the custom domain `www.oc-serverless.com`; at the DNS provider a `CNAME` record
  from `www.oc-serverless.com` to `serverlesslife.github.io`.

## GitHub Actions

All in `.github/workflows/`; they take effect once this folder is the root of its own
repository.

| Workflow              | Runs                                            | Does                                                                                                                                                                                                                                                                                                                          | Needs                                                                                                                       |
| --------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`              | Every push to `main`, pull requests, or by hand | Checks: `npm ci`, type check, lint, format check, local tests, the build, `scripts/build-template.ts`, `bash -n` on the shell scripts; builds the session image, starts the container and checks the health answer and the image's tools. Then, on `main` only: builds the image when it changed and deploys one installation | For the deploy: the setup of [Deploy from GitHub Actions](../guide/deploy-from-ci.md); without it the deploy job is skipped |
| `opencode-update.yml` | Mondays, or by hand                             | Opens a pull request when OpenCode has a newer version than the pin                                                                                                                                                                                                                                                           | Repository setting "Allow GitHub Actions to create and approve pull requests"                                               |
| `task.yml`            | By hand                                         | Starts a task on an installation for this repository (also the template to copy into other repositories)                                                                                                                                                                                                                      | Variable `OPENCODE_CLOUD_URL`; the tasks switch in Settings                                                                 |
| `release.yml`         | A tag `v*`                                      | Publishes a release, see [Publish a release](releasing.md)                                                                                                                                                                                                                                                                    | Variables `RELEASE_ROLE_ARN`, `RELEASE_BUCKET`, `IMAGE_REPOSITORY`                                                          |

Of these only `ci.yml` has run. The website has its own workflow, `website.yml`, see
[Documentation and website](#documentation-and-website). `ci.yml`, `release.yml` and the action that
`task.yml` calls set up Node 24. The version numbers come from `versions.env`.

## Updating OpenCode

`OPENCODE_VERSION` in `versions.env` pins both the server in the image and the web UI (taken from
the same binary), so they cannot drift apart. What can break on an update:

| Touch point                                                                                                                                                                           | Risk                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `web/cloud.ts` writing OpenCode's browser storage: server list `opencode.global.dat:server`, draft tab in `opencode.window.….dat:tabs`, `lastActiveUrl`, Home selection               | High — undocumented                                  |
| `web/style.ts` reading OpenCode's light/dark choice: `opencode.global.dat:settings.v3`, `…:rune.settings`, `…:theme`, `opencode-color-scheme`, and `<html data-scheme>` over OpenCode | Low — undocumented; falls back to the system setting |
| The `auth_token` query parameter OpenCode accepts instead of Basic credentials                                                                                                        | Medium                                               |
| Wrapper → OpenCode HTTP API: `GET /api/session/active`, `GET /api/session`, `POST /api/session` (`title`, `model: {providerID, id}`), `POST /api/session/<id>/prompt` (`text`)        | Medium                                               |
| `opencode serve --hostname --port --cors`, `OPENCODE_PASSWORD`                                                                                                                        | Low                                                  |
| OpenCode's service worker (`sw.js`) is removed from the web UI because it pins the start page's digest                                                                                | Low                                                  |

The server documents its API at `/openapi.json` on a running `opencode serve` — check it
instead of trusting memory.

After changing the version: build the image, deploy to a test stack, then check sign-in, the
session list, "+ New VM" landing in OpenCode's new-session window on the new VM, a prompt and
answer, sleep and wake.

## Conventions worth knowing before changing code

- **Portal responses** go through `json()`, `redirect()` or `page()`; one log line per request
  (`logRequest`), never a secret in a log.
- **Settings input** is validated in `settingsError()` / `awsError()` with `matches()` — which
  also rejects a missing value (`/x/.test(undefined)` is `true`, a bug that happened once).
- **A new portal route** under `/api/` must be added to the router function's list in
  `template/router.ts`, or CloudFront answers 404 at the edge.
- **A new kind of web file** (an extension `scripts/web-manifest.ts` does not know) needs its content
  type there, or `package.sh` fails.
- **Requests with a body to the portal** need the header `x-amz-content-sha256` (the body's
  SHA-256), because CloudFront signs requests to the Lambda URL. CloudFront also replaces the
  `Authorization` header, so a caller's own credential travels in another header.
- **A new secret path** needs three things in the template: the Lambda that uses it gets
  access, and the session role gets an explicit deny.
- **Anything the VM needs from AWS or GitHub** goes through the token Lambda with the session
  secret, never through the VM role.
