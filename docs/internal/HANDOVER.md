# Handover

> **To do: remove later.** Internal work notes, not on the website, but readable in the repository.
> See [README.md](README.md).
>
> On 2026-12-22 the documentation was split up. Where the text below names a file of `docs/`, it means:
> `configuration.md` → `docs/guide/`, `cicd.md` → `docs/guide/deploy-from-ci.md`, `architecture.md` →
> `docs/how-it-works/`, `development.md` → `docs/contributing/`.

Everything needed to continue this project. Started on 2026-12-20.

The two plans the work followed are kept in [history/](history/): the first build
(`opencode-agentcore.md`, with eight rounds of technical verification) and the generalisation
into a public tool (`opencode-on-serverless.md`, with a progress section per build step). Read
them when a "why" is not answered here. Paths in them refer to an
earlier folder layout.

- [The user's decisions](#the-users-decisions)
- [What is built](#what-is-built)
- [What was tested, and how](#what-was-tested-and-how)
- [What was never tested](#what-was-never-tested)
- [First things to do in the new repository](#first-things-to-do-in-the-new-repository)
- [Road to the first release](#road-to-the-first-release)
- [Open technical points](#open-technical-points)
- [Ideas discussed but not built](#ideas-discussed-but-not-built)
- [Lessons that cost time](#lessons-that-cost-time)
- [State on 2026-12-21](#state-on-2026-12-21)
- [TypeScript conversion — 2026-12-21](#typescript-conversion--2026-12-21)
- [Claude VM — 2026-12-21](#claude-vm--2026-12-21)
- [GitHub App values out of the stack — 2026-12-21](#github-app-values-out-of-the-stack--2026-12-21)
- [Personal tokens per repository — 2026-12-21](#personal-tokens-per-repository--2026-12-21)
- [Versions and switching releases — 2026-12-21](#versions-and-switching-releases--2026-12-21)
- [Repository entries and AWS access methods — 2026-12-22](#repository-entries-and-aws-access-methods--2026-12-22)
- [Website, documentation split, licence — 2026-12-22](#website-documentation-split-licence--2026-12-22)

## The user's decisions

In the user's words where they were firm. These are not to be reopened without asking.

| Topic                      | Decision                                                                                                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Objective                  | "the main objective is a simple solution"; a public open-source tool, "it still need to be very simple solution"                                                                        |
| Platform                   | Everything serverless; OpenCode inside each session's own AgentCore microVM                                                                                                             |
| Request path               | An always-billed Lambda in front of the sessions: "Not. That is not acceptable"                                                                                                         |
| Infrastructure             | "Build the solution with CloudFormation, so it is easy to move to other projects"                                                                                                       |
| Secrets                    | Parameter Store, not Secrets Manager ("It is free")                                                                                                                                     |
| UI                         | The statically hosted OpenCode web UI with all sessions in it; creating a VM from inside it; the new-session window is OpenCode's own (model picker) — "Create VM only"                 |
| Sessions list              | Lists sessions with live state without waking them; no countdown                                                                                                                        |
| People                     | Several people, each with their own sessions                                                                                                                                            |
| Repositories               | Several per installation; "I want to work in multiple projects at the same time as I can do with Claude and their cloud VMs"                                                            |
| Image                      | One generic ready-made image; no per-project image                                                                                                                                      |
| Project setup              | An install command per repository, entered in Settings                                                                                                                                  |
| Settings                   | An admin page; the first admin named at install                                                                                                                                         |
| GitHub access              | GitHub App, or tokens where an App cannot be installed — chosen at setup (since 2026-12-21 also per repository in mode `app`); sign-in without an App by own token **and** by OAuth App |
| Who may use it             | Push access, a user list, or an organisation                                                                                                                                            |
| Model keys                 | "Shared or personal." No Anthropic default: "I will use OpenCode Go and OpenRouter"                                                                                                     |
| AWS access for the agent   | "optional access via role or API keys that assume the role, so agent do not see the keys"; none by default                                                                              |
| Install                    | A launch-stack link **and** a CLI                                                                                                                                                       |
| Regions                    | Any region with AgentCore                                                                                                                                                               |
| Limits                     | None                                                                                                                                                                                    |
| Scope of the first release | "Everything at once"                                                                                                                                                                    |
| Home                       | Own public repository `opencode-on-serverless`; licence MPL-2.0 (2026-12-22)                                                                                                            |
| Language (2026-12-21)      | All code is TypeScript; no Python unless really needed; still no bundler and no framework                                                                                               |

Accepted tensions with "very simple" (the user was told and chose anyway): three GitHub modes ×
three access rules × two AWS methods × two install paths are many combinations to verify; a
generic image means every new session clones and installs (minutes for a large project); no
limits means anyone admitted can keep VMs awake on the installer's bill.

One decision could not be kept: a third AWS access method through login tokens (OIDC). AWS
refuses an identity provider for the account's own token issuer — see
[Lessons](#lessons-that-cost-time).

## What is built

All of it is in this folder; `docs/architecture.md` describes how it works. The states below
were reached with the JavaScript version (custom resources in Python). On 2026-12-21 all code
was converted to TypeScript and **nothing has been deployed since** — see
[TypeScript conversion — 2026-12-21](#typescript-conversion--2026-12-21).

| Piece                                                                  | State                                                                                          |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Template (one stack)                                                   | Done; deployed many times in eu-west-1                                                         |
| Portal Lambda                                                          | Done: three sign-in modes, sessions, settings, model keys, tasks                               |
| Token Lambda                                                           | Done: GitHub token per mode, model keys, AWS credentials (role, stored keys), GitHub questions |
| Generic session image                                                  | Done; built and deployed by the user as `opencode-cloud-3`                                     |
| Wrapper (start, save, restore, sleep, status, first prompt with model) | Done. The model for a first prompt is in the code but **not in image `opencode-cloud-3`**      |
| Pages (sessions list, overlay, Settings, keys, token sign-in)          | Done                                                                                           |
| Install from a release (launch link, installer, `deploy.sh`)           | Done; no public release exists yet                                                             |
| Stack finds / enables the account's token issuer                       | Done; only the "already on" path has run                                                       |
| Tasks from GitHub Actions (`POST /api/tasks`, action)                  | Done; never run from a real workflow                                                           |
| GitHub Actions workflows (test, OpenCode update, task, release)        | Written, never run (they activate in the new repository)                                       |
| Local tests                                                            | Print-and-read scripts in `tests/`; no assertions                                              |
| Documentation                                                          | `README.md`, `docs/`, `AGENTS.md`                                                              |

## What was tested, and how

**By the user, with a real sign-in, on their installation** (first, project-specific version):
sign-in through the GitHub App, session list, new session, a model answer with OpenCode Go and
OpenRouter keys, Stop, Start with the conversation back, "+ New VM" landing in OpenCode's
new-session window. The generalised version was deployed there on 2026-12-20; the user had not
yet reported the result of a session on it when this was written.

**Locally** (`tests/`, real handlers, stand-in AWS and GitHub): first admin, the three access
rules, saving settings and every refusal, repository choice, forged cookie; modes `token` and
`oauth` with the token Lambda wired in: sign-in, refused tokens, session proof (wrong secret,
other session, other user → 403), model keys shared/personal/overlaid, AWS methods `role` and
`keys`, keys never in the settings and removed when unused; tasks: every refusal and a
successful start; the action script against stand-in servers.

**In a browser against a stand-in portal** (Playwright): sessions list, Settings dialog
including AWS fields per method and the tasks switch, repository chooser, keys dialog (value is
a password field and gone after storing), token sign-in page.

**On a test stack with real session VMs**, signed in as test users through a made-up client
secret:

- fresh installation shows only the first admin; a non-admin gets 403 on admin routes; an
  unreachable repository is refused; an admin without push access cannot start a session;
- a session for a real repository: idle after about 60–70 s, `npm ci` done at about 190 s;
  stop and delete;
- restore after a stop: commit, edited file, new file, branch and conversation back;
- sleep: with the sleep time at 3 minutes the VM stopped by itself and woke on a request in
  26 s;
- model keys: OpenCode's process had exactly the shared keys overlaid with the owner's own; the
  VM reading a key path itself got AccessDenied;
- session proof against the deployed token Lambda: wrong secret, other session id, other user →
  403;
- AWS method `role` with a permission-less test role: `~/.aws/config` written, region set,
  credentials valid 60 minutes and cached with mode 600; wrong external id and a role outside
  the name pattern refused by AWS; "none" returns nothing;
- the real GitHub through the token Lambda in mode `app`: owner → push true; another user and a
  non-existent user → false; a repository without the App → error;
- mode `token` in a real browser: an unsigned visitor lands on the sign-in page, a made-up
  token is refused by GitHub;
- the tasks entry through CloudFront: no token and a made-up token → 401; a session started
  with a prompt and a model had that model on its OpenCode session and the prompt as its first
  message.

**Installer**: dry run; a run against an existing stack ("already up to date"); a fresh install
in mode `token` into a new stack (CREATE_COMPLETE in about 13 minutes, pages served) and its
complete removal by deleting the stack. App creation against stand-in GitHub servers with a
real browser.

## What was never tested

Say so in the documentation until each is done.

1. GitHub App sign-in **on the generalised version** and a full session after it (the user's
   stack has it now).
2. Mode `token` with a real token; mode `oauth` against GitHub at all.
3. The access rule "members of an organisation" against a real organisation.
4. GitHub App creation by the installer against GitHub itself.
5. AWS method "stored keys" against AWS; any AWS access across two real accounts; the AWS CLI
   itself in a session with these credentials.
6. A task started by a real GitHub Actions run (the token check ran only against a stand-in
   signer).
7. A public release bucket, a public image, the launch-stack link in the console, the release
   workflow, publishing the installer to npm.
8. Any region other than eu-west-1; `ImageArchitecture: ARM64`.
9. The custom resource switching the account's token feature **on** (the account had it on).
10. Two sessions of two different repositories open in one OpenCode window.
11. Hourly renewal of the sign-in token in a tab left open, and the overlay leaving OpenCode
    after the sleep time without input (written, not exercised).
12. Delete of a session by the user in the real UI.
13. The workflows `ci.yml` (including the image build on GitHub's runner),
    `opencode-update.yml` and `task.yml`.
14. **Everything in AWS since the conversion to TypeScript** — the whole deployed chain; see
    [TypeScript conversion — 2026-12-21](#typescript-conversion--2026-12-21).
15. **Switching releases from Settings** (the updater role, the permissions boundary, the
    portal's `UpdateStack`) and `releases.json` — see
    [Versions and switching releases](#versions-and-switching-releases--2026-12-21).

## First things to do in the new repository

1. **Done on 2026-12-21:** `config.env` is no longer in the repository (git-ignored;
   `config.example.env` is the neutral template, `versions.env` holds the pinned versions),
   and `verify/` is deleted. The author's values are in the deploy workflow's GitHub
   variables, or in a local `config.env`.
2. **Lint and format.** Done on 2026-12-21: oxlint (`.oxlintrc.json`) and oxfmt
   (`.oxfmtrc.json`: single quotes, 80 columns — the style the code already had, so only the
   key order of the two `package.json` files changed). `npm run lint` and
   `npm run format:check` run in the pre-commit hook (`.githooks/pre-commit`, switched on by
   `npm ci`) and in the CI workflow.
3. **Names.** The stack, files and default paths still say "opencode-cloud"
   (`opencode-cloud.yaml`, `/opencode-cloud/…`, `/opencode-cloud-session/…`, the cookie names
   `oc_*`). The plan named the template `template.yaml`. Renaming is
   optional; Parameter Store defaults should stay, because an existing installation uses them.
4. **`cli/package.json` → `release`** is empty; the installer needs `--release-bucket` and
   `--release-prefix` until it is filled. `appManifest()` in `cli/install.ts`
   names the repository URL `ServerlessLife/opencode-on-serverless`.
5. **The action reference** in the documentation (`ServerlessLife/opencode-on-serverless/.github/actions/start-task@v1`)
   works once the repository is public and a tag `v1` exists.
6. **Paths in documentation and comments**: everything here is written relative to the folder
   root. `docs/history/` still says `.opencode-cloud/` — it is history, leave it.
7. **Licence** — the user decides at publication.
8. Run `npm ci`, `npm run typecheck`, `npm run build` and `npm test` (Node 24 or newer) to see
   that the copy is complete.

## Road to the first release

In this order; each step is small.

1. The clean-up above.
2. **First deploy from the new repository** ([cicd.md](../guide/deploy-from-ci.md)): the role stack, the GitHub
   environment and variables, then the CI workflow. It builds the image (never built since
   the TypeScript conversion) and creates the stack — to a test stack name first, because this
   is the first run of everything listed under
   [TypeScript conversion](#typescript-conversion--2026-12-21). Then set the GitHub App's
   callback URL and add the repositories in Settings.
3. **Real workflow run of a task** on that stack (item 6 above): add a `workflow_dispatch`
   workflow to a repository of the installation, tick the switch, run it.
4. **An end-to-end check that needs no person**: fresh stack in mode `token` with a test
   account's token, start a task, wait until the session's status is idle, read that an
   assistant message exists, delete the stack. About 20 minutes and a few cents. It needs an
   IAM role for GitHub Actions, a GitHub token of a test account and one model key as secrets.
   This was recommended as the first automated test because it is the only one of the whole
   chain.
5. **Turn `tests/` into assertions** and run them in a workflow on every push.
6. **Release infrastructure** (public bucket, ECR Public repository, role, variables — see
   `docs/development.md`), tag `v0.1.0`, check the launch link and `npx opencode-on-serverless`
   from a clean account or region.
7. Work through [What was never tested](#what-was-never-tested); move each item into the
   documentation as verified or as a known limit.
8. Publish.

## Open technical points

1. **Restore after the default branch was force-pushed.** A woken session fetches its start
   commit from GitHub by id; if the commit is gone the restore fails. Idea: fall back to a
   clone of the session branch if it was pushed, else keep a full pack instead of a thin one.
2. **Start time and storage for large repositories.** Every new and every woken session clones
   (depth 1) and runs the install command. Measured only with one 400 MB repository. Idea to
   measure: saving `node_modules` as an archive on session storage (1 GB limit).
3. **OpenCode internals.** The pages write OpenCode's browser storage. A release needs a check
   that they still work with the pinned version (step 4 above, plus a browser test).
4. **The VMs share write access to the status table** — a VM could overwrite another session's
   status or a person's sleep setting. Display data only. A fix would route status through the
   token Lambda (costs a Lambda call a minute per awake session) or use per-session conditions.
5. **A session cannot report that it fell asleep**; the list infers it from a missing report.
6. **First prompt failure fails the whole start.** If OpenCode rejects the session creation
   (for example an unknown model format), the session shows as failed instead of starting
   without the prompt.
7. **Key refresh.** A changed model key reaches a running session only after it slept.
8. **No limits and no cost view.** Decided, but worth a number in the sessions list one day.
9. **The local tests do not cover `app` mode with the real token Lambda** (it needs an App
   key); a generated test key and a stand-in for GitHub's installation-token endpoint would
   close that.

## Ideas discussed but not built

- **Regular OpenCode updates.** Proposed: a weekly workflow compares the pin with OpenCode's
  latest release and opens a pull request changing `OPENCODE_VERSION`; the checks on it are a
  container-level test (image starts, wrapper and OpenCode answer, browser test of the pages),
  then the end-to-end check on a throwaway stack; a person merges and tags. Each installation
  updates deliberately, because a new image resets sessions.
- **A workflow that waits for a task's result** and reads the answer. The task entry returns at
  once; results come back through GitHub.
- **Scheduled tasks** need a fixed owner in Settings, because a scheduled run has no person
  behind it in a useful sense.
- **One VM holding several repositories** — not planned unless asked.

## Lessons that cost time

- **AgentCore refuses AWS-signed calls on a runtime with a JWT authorizer.** The portal uses
  the signed-in person's token.
- **CloudFormation cannot set the runtime's session port** and loses it on every update → the
  `Ports` custom resource.
- **HTTP/1.1 to a session endpoint breaks streamed responses** → HTTP/2 from CloudFront, a
  forwarder in the VM.
- **`/ping` with the current time as `time_of_last_update` keeps a VM awake for 8 hours.**
- **The container must survive without a session** at runtime-version creation, or the deploy
  fails with "An internal error occurred".
- **Session storage mounts late and its client caches "no such file".**
- **OpenCode's UI polls its own address** about 45 times a minute per tab; without the edge
  answer in the router function that would hit the portal Lambda all day.
- **OpenCode connects to every listed session**, so a stopped session must leave the list or it
  wakes again.
- **OpenCode 2.6's web UI cannot be extended** (canvas, compiled plugins); the integration is
  through its browser storage.
- **CloudFront origin access control for a Lambda URL**: requests with a body need the body's
  SHA-256 in `x-amz-content-sha256`; the `Authorization` header is replaced; behaviours must
  allow the methods (`/auth/*` once refused POST).
- **An OIDC identity provider for the account's own STS issuer cannot be created** ("Creating
  an OIDC provider with an STS issuer URL from the same partition is not supported. Within a
  partition, use AssumeRole instead").
- **`/pattern/.test(undefined)` is `true`** for many patterns — hence `matches()`.
- **GitHub answers 302 on an organisation-membership question** when the asking token is not a
  member itself; in mode `token` that means "not a member".
- **A runtime update takes about ten minutes and resets session storage**; a stack create about
  thirteen.
- **Editing the template by search-and-replace on a common string** (`def handler`, when the
  custom resources were inline Python) once removed the wrong block; edit with enough context to
  be unique. The code is no longer in the template's source: it is in `template/` and
  `lambda/setup/`.
- **OpenCode's API**: model on a session is `{providerID, id}`, not a string; the prompt
  endpoint takes `text`; `/openapi.json` on a running server is the reference.

## State on 2026-12-21

- The user deleted every stack of this work that morning, including their
  own installation. **No installation exists.** The next one is created by the deploy workflow
  (`docs/cicd.md`) or by `deploy.sh`.
- CI/CD set up that day for the repository's own installation: role stack `opencode-cloud-cicd`
  in eu-west-1 of the account of the user's default AWS CLI profile, for an installation named `opencode-cloud`; GitHub environment `installation` (branch
  `main` only) and the repository variables. Mode `app`. **Open before the first Deploy run:**
  the variables `GH_APP_ID` and `GH_APP_CLIENT_ID`, and the App's two secrets in Parameter
  Store of that account (none are there). The deploy job itself has not run.
- Found while doing it: GitHub refuses variable names that start with `GITHUB_`, so the
  workflow reads `GH_MODE`, `GH_APP_ID`, `GH_APP_CLIENT_ID` and writes the optional settings
  into a `config.env` (the loop was tried locally, not in a run). The Test workflow's image job
  failed on the first push — the container needs `STATUS_TABLE`; the job now passes one (not
  yet rerun).
- Later that day: `test.yml` and `deploy.yml` became one workflow, `ci.yml` (checks, then the
  deploy on `main`; the deploy no longer filters by path — an unchanged release changes nothing
  in the stack). The first deploy run failed at the sign-in: the repository has immutable
  token subjects (`owner@id/name@id`), so the role template now accepts that form and the role
  stack was updated with it. The image job failed a second time on `gh --version` (the wrapper
  needs a session); it now calls `/usr/bin/gh`. **`ci.yml` has not run yet**, so the sign-in,
  the image job and everything after them in the deploy are still unproven.
- First full `ci.yml` run (same day): checks, image job, sign-in with the corrected role and
  the image build and push all passed. Creating the stack failed: the inline `SiteDeploy`
  function copied the release but could not answer CloudFormation — its code is built as
  CommonJS, where `import https from 'node:https'` was undefined without `esModuleInterop`
  (now set in `scripts/build-template.ts`; the built code was run locally up to the request).
  The stack ended in `ROLLBACK_FAILED` and was deleted by hand.
- The next run, with that fix, created the installation: stack `opencode-cloud` in eu-west-1,
  `CREATE_COMPLETE`, its address answers with 200. **Nobody can sign in yet:** the App's Client
  ID and two secrets are not in Parameter Store (the ids are no longer GitHub variables, see
  [GitHub App values out of the stack](#github-app-values-out-of-the-stack--2026-12-21)),
  and the App's callback URL (stack output `GitHubCallbackUrl`) has to be set after that. No
  session has been started on it.
- New that day, all unrun: `cicd/github-actions-role.yaml` (validated with
  `validate-template` only), `.github/workflows/deploy.yml`, and `deploy.sh` passing only the
  settings that are set. The reworked `deploy.sh` got as far as creating a change set and
  starting a stack before it was stopped at the user's request ("Do not deploy"); the stack it
  had started was deleted again.
- The first real deploy therefore tests three new things at once: the reworked `deploy.sh`,
  the CloudFormation role's permissions, and the image build on GitHub's runner — and, since
  later that day, everything in the next section.

## TypeScript conversion — 2026-12-21

All code was converted from JavaScript and Python to TypeScript (the user's decision: all code
TypeScript, no Python unless really needed, still no bundler and no framework). How the code is
built and run now is in [development.md](../contributing/development.md#typescript-and-the-build).

What changed besides the language:

- Every `.mjs` file is a `.ts` file. The pages are `web/cloud.ts`, `settings.ts`, `style.ts`, and
  the inline script of `signin.html` is `web/signin.ts`; the browser loads the compiled `.js`
  files.
- The three custom-resource functions that were inline Python in the template are TypeScript:
  `lambda/setup/issuer.ts` (`TokenIssuer`), `lambda/setup/ports.ts` (`Ports`, with a
  hand-signed SigV4 call) and `template/site-deploy.ts` (`SiteDeploy`). The CloudFront router
  function is `template/router.ts`.
- `opencode-cloud.yaml` in the repository is now the template's source; `scripts/build-template.ts`
  writes the deployable one. `deploy.sh` and `release.sh` use the built one.
- The release layout: `portal.zip`, `token.zip`, `setup.zip`, `web/` (unpacked), `web.json`,
  the built template. There is no `web.zip` any more; `SiteDeploy` copies the files that
  `web.json` lists.
- The workflows install with `npm ci`; `ci.yml` runs the type check, the tests, the build
  and `scripts/build-template.ts`.

**What was checked: only locally.** `npm run typecheck`, `npm run build` and `npm test` (the
print-and-read tests, on Node's type stripping).

**What was not checked: everything in AWS.** Nothing was deployed after the conversion, and no
installation exists (all stacks were deleted that morning). None of the following has ever
run:

- the TypeScript custom resources: `TokenIssuer` (`issuer.ts`), `Ports` (`ports.ts`, including
  its hand-written request signing and the wait for `READY`) and `SiteDeploy`
  (`site-deploy.ts`, as inline CommonJS code produced by `scripts/build-template.ts`);
- the generated router function in CloudFront's runtime;
- the new release layout: `setup.zip`, `web/` with `web.json`, copying file by file with
  content types, from a private or a public bucket;
- the Lambda archives as ES modules (compiled `.js` files with a `{"type":"module"}`
  `package.json`) in the Lambda runtime, with the AWS SDK that runtime provides;
- the session image with `.ts` scripts on Node's type stripping (`node /app/wrapper.ts`, the
  credential helpers), in a container or in a VM — the image was not built;
- the action running `start-task.ts` from source on a GitHub runner, and the compiled
  installer from npm;
- the pages in a browser as compiled files;
- the workflows with their new steps.

The results in [What was tested, and how](#what-was-tested-and-how) therefore describe the
JavaScript version. **The first deploy from the new repository is the first real test of all of
the above**, together with the three new things of the section before. Plan for failures:
deploy to a test stack first, and read the CloudWatch logs of the custom-resource functions
when the stack stops.

## Claude VM — 2026-12-21

`claude-vm/` (runbook: [claude-vm/README.md](../claude-vm/README.md)) prepares Claude Code
cloud sessions for developing this project. The user's decisions: a broker of its own, everything in `claude-vm/` (only the hook registration is in `.claude/settings.json`,
where Claude Code reads it), and **read-only** AWS access: the VM role has `ReadOnlyAccess`
minus Parameter Store values, DynamoDB items and Secrets Manager values, and deploys nothing.

`scripts/build-template.ts` takes a second argument, the source template, so the broker's
TypeScript is written into `claude-vm/broker.yaml` the same way as `SiteDeploy`'s.

Checked locally: type check, both templates built within the 4096-character limit, and the
compiled broker run against stand-ins for Parameter Store and STS (404, 405, 401 for a missing,
malformed or wrong token, credentials for the right one). **Not checked:** the broker stack was
not deployed, no cloud session has run `setup.sh` or the hook, and the README's acceptance
check has never run.

## GitHub App values out of the stack — 2026-12-21

The deploy workflow created the stack `opencode-cloud` (eu-west-1) that day: every resource
`CREATE_COMPLETE`, runtime `READY`, the static site served. Sign-in failed: the stack had mode
`app` with empty `GitHubAppId` and `GitHubAppClientId`, so the portal threw at start (502 on
every route) and no App secrets were in Parameter Store.

The user's decision: the App's ids are not stack parameters. Now:

- `GitHubAppId` and `GitHubAppClientId` are gone. The Client ID is a `String` parameter in
  Parameter Store (`ClientIdParameter`, default `/opencode-cloud/github-app-client-id`), next to
  the client secret and private key. The App ID is not used: the token Lambda's JWT has the
  Client ID as `iss`, which GitHub's documentation allows and recommends.
- The portal reads the Client ID and client secret on first use; while one is missing,
  `/auth/login` answers 503 "GitHub is not set up yet" and names it. Both Lambdas forget a
  failed read, so a parameter stored later works at the next request.
- `GitHubMode` stays a stack parameter (it decides the flow and permissions).
- Fixed on the way: the session role's `ssm:*` deny did not list the client secret and the
  private key; it does now.
- The installer stores the Client ID (`--app-id` is gone); `deploy.sh`, `config.example.env`
  and `ci.yml` no longer pass the ids. GitHub variables `GH_APP_ID` / `GH_APP_CLIENT_ID`, if
  set, are ignored and may be deleted.

Checked: type check, build, lint, format, `npm test` (new case: oauth sign-in before the Client
ID is stored, then after), `validate-template` on the built template, and a one-off run of the
token Lambda in mode `app` with stand-ins: the JWT carries the Client ID as `iss` and verifies
with the key. **Not checked:** a real GitHub App accepting that JWT, a real sign-in, and the
stack update itself (pushed to `main`, which deploys the installation).

## Personal tokens per repository — 2026-12-21

The user's decision: in mode `app`, a repository the App cannot be installed on uses each
person's own GitHub token. The decision table above says "chosen at setup" (per installation);
now it is per repository within mode `app`. Modes `token` and `oauth` are unchanged.

- Settings: per repository "GitHub access": the App (default) or each person's own token
  (`github: 'token'` in the stored settings). Saving checks reach again when the choice changes.
- Sessions list: "My GitHub token" (shown while such a repository exists) — `PUT` / `DELETE
  /api/github-token`, mode `app` only. The token must belong to the signed-in account; it is
  stored under `UserTokenPath/<login>` as in mode `token` and never read back by the portal.
  The CloudFront router passes `/api/github-token` to the portal.
- Token Lambda: a token source per repository (`app`, `own`, `shared`). The portal's questions
  carry the repository's setting; a VM's request takes it from the stored settings.
- Fixed on the way: a repository whose App was removed made `permission` throw, so under the
  rule "everyone who can push" every non-admin sign-in failed with 500. It now answers "no
  push"; a VM of that repository gets 403 "the GitHub App is not installed".
- Limit: such a repository does not count for the sign-in rule "everyone who can push" (no
  token is stored before a first sign-in).

Checked: type check, build, lint, format, `npm test` with new cases in `portal-app.ts` and a new
`tests/token-app.ts` (the token Lambda in mode `app` against a stand-in GitHub App: JWT issuer,
App removed, own tokens, VM tokens), and the pages in Chromium against a stand-in portal (the
token dialog: store, refusal, remove; the Settings choice shown in mode `app` and hidden in mode
`token`, saved as chosen; no uncaught errors). **Not checked:** against real GitHub and in the
deployed installation.

Later that day, found at the first sign-in: "Open OpenCode" with no session showed OpenCode's
"Can't reach OpenCode — nothing answered at <address>" (with an empty server list OpenCode
connects to its own address). The link is now shown only while a session runs, and OpenCode at
`/` without a running session goes back to the sessions page. Checked in Chromium against a
stand-in portal (zero and one session), not yet in the installation.

## VMs without a repository — 2026-12-21

The user's request: a new VM may have no repository, with a warning. "+ New VM" now always
opens the chooser: the repositories, "No repository" and a warning (empty folder, nothing
pushed, files lost on delete or a new session image). `POST /api/sessions` takes
`repository: null` for it (an empty body still means the only repository, as before); the
session record has no `repository`. The wrapper starts such a session with `git init` and a
fixed empty start commit (same author and dates everywhere), so save and restore work unchanged
and a woken session recreates the start commit instead of fetching it. The token Lambda answers
404 for its GitHub token and AWS credentials. Delete warns that all its files will be lost.

Checked: type check, build, lint, format, `npm test` (new cases: a VM without a repository in
`portal-app.ts`; its GitHub and AWS requests in `token-app.ts`), the git commands of save and
restore run by hand in two folders (the start commit came out identical; a commit and an
uncommitted file came back), the pages in Chromium against a stand-in portal (chooser, warning,
`{"repository":null}`, the delete prompt). **Not checked:** the changed wrapper in a real VM
(start, sleep and wake of such a session). This change builds a new session image: deploying
it replaces the runtime version, which erases the saved state of sleeping sessions.

Same day: the install command in Settings is now an "Install script": a full-width monospace
box that grows with the script (up to 20 lines), with a limit of 16,000 characters instead of
1,000 (the portal checks it; all settings share one DynamoDB item of at most 400 KB). Checked in
Chromium with `claude-vm/setup.sh` (2,123 characters) pasted and saved unchanged.

Same day, after the user found the chooser confusing without any repository: "+ New VM" with no
repository says "No repository is set up yet"; an admin gets "Add a repository in Settings",
which opens Settings and brings the chooser back after a save (with repositories, admins keep
"Add a repository in Settings…" in the list); others are told to ask an admin. "No repository"
stays below with its warning. Checked in Chromium against a stand-in portal (admin: add, save,
chooser lists the repository; non-admin: no Settings button).

## Settings page in OpenCode's style — 2026-12-21

The user found Settings confusing: one flat form mixed what applies to one repository with what
applies to everyone. Three prototypes were drawn; the user chose the sidebar layout, styled like
OpenCode's own settings. Settings is now a full-window page: a menu on the left with
**Repositories** (one page per repository, titled with its name and "Applies only to sessions
of …") and **Installation (everyone)** (Who may sign in, Admins, Model keys, each "Applies to
the whole installation…"). Settings are rows in cards: name and description on the left, the
control on the right; the install script and the AWS fields take the full width. It uses
OpenCode's fonts (`/fonts/InterVariable.woff2`, `/fonts/OpenMono-Regular.woff2`, served with its
web UI) and follows the light or dark system setting. One Save sends all pages in the same
`PUT /api/admin/settings` as before (no portal change). "Back to app" and Escape ask before
dropping unsaved changes. "Add a repository in Settings" in the New VM chooser opens it on a new
repository.

Checked: type check, build, lint, format, `npm test` (unchanged output), and in Chromium against
a stand-in portal: switching pages, a new repository's menu label following its name, removing
one, the sign-in rule's extra fields, the saved body, the prompt on leaving, light, dark and a
420 px wide window, no page errors. **Not checked:** on the deployed site and inside the
OpenCode overlay.

Same day, after a session's coding agent could not read CI/CD runs with `gh` (403: the GitHub
App lacked Actions): the GitHub setup instructions (docs/configuration.md), the sign-in page and
the "My GitHub token" dialog now ask for **Actions: Read** and **Deployments: Read** too, and
the installer's App manifest requests them. Checked: type check, build, lint, format, `npm test`.
**Not checked:** a newly created App or token against real GitHub. Existing GitHub Apps must
have the two permissions added and approved by the installation's owner.

## All pages in OpenCode's style, phone-friendly — 2026-12-21

After a review of the other screens (plain browser styling, one crowded toolbar, a table that
did not fit a phone, dialogs that differed), the user chose prototypes and then asked to build
them, mobile-friendly. One shared style (`web/style.ts`: OpenCode's fonts and colours, light and
dark; buttons, rows, dialogs that become bottom sheets under 600 px) is used by every page.

- **Sessions page** (its header later moved into the shared bar, see below): Settings, Open OpenCode and a highlighted "+ New VM";
  each session a row (state dot, title and name, repository, work and chats, state and time),
  with Open or Start and a "⋯" menu holding Stop and Delete. On a phone the rows stack.
- **New VM**: the repositories and "No repository" as radio choices; the warning shows only for
  "No repository"; Cancel and Start VM apart; admins get "Add a repository in Settings". The
  start screen has a progress bar.
- **Settings** (`web/settings.ts`, was `admin.ts`; `keys.ts` is gone): a "You" group for
  everyone (sleep time, My model keys, My GitHub token; these save at once), and for admins the
  repository and installation groups (Save as before; shared model keys now a page). The
  sessions toolbar lost "Sleep after", "My keys" and "My GitHub token". On a phone the menu and
  a page take turns.
- **Over OpenCode**: one bar in the empty right end of OpenCode's title strip ("Sessions · N
  working", "⚙ Settings" and "+ New VM", after the label "Serverless hosting"; on a phone the gear alone, left of
  OpenCode's counter); "Sessions" opens a short list (click to open, a stopped one starts) and
  "All sessions". The bar, the list, the sessions page and Settings say "Serverless hosting", so they are not taken for OpenCode's
  own settings. Stop and Delete stay on
  the sessions page. The old full panel is gone.
- **Sign-in** (mode `token`): a centred box.

No portal change. Checked: type check, build, lint, format, `npm test` (unchanged output), and
in Chromium against a stand-in portal with OpenCode's real web UI behind the bar, at 1280 px
light and dark and as an iPhone 13: sessions page, the ⋯ menu, the chooser and its warning,
`{"repository":null}` sent, the start screen, Settings as admin and as a member (only "You"),
storing a key, the sleep time saved, Back, the bar and its list, sign-in. OpenCode's own page
logs two service-worker errors in the stand-in (its `sw.js` is not served there); none from
these pages. **Not checked:** on the deployed site, and the bar over OpenCode with a real
session open (OpenCode may show more in its title strip then).

## Session states: "Ready" with a countdown, list read every second — 2026-12-21

The user read "Idle" as "not running". It is now "Ready", with "sleeps in N min" (from the
`lastActivityAt` and `idleMinutes` the VM reports; the report can be a minute old, so the
countdown errs early). The sessions page and the list over OpenCode reload every second while
shown (was 5 s); each reload is one portal call that reads DynamoDB only. The VM still checks
for a running agent every 5 s (`BUSY_POLL_MS` in `image/wrapper.ts`); making that faster needs a
new image, which resets sessions, so it was left. Checked in Chromium against the stand-in
portal; not on the deployed site.

## One bar for Sessions, Settings and OpenCode — 2026-12-21

The user found the Settings entry unclear (the gear read as a sun) and asked that everything of
this project be marked "Serverless hosting", with one clear way between Sessions, Settings and
OpenCode. They chose a shared tab bar over keeping the old buttons:

- Every screen shows the same bar: "Serverless hosting", the tabs **Sessions**, **Settings**,
  **OpenCode** (the current one marked), and "+ New VM". On the sessions page it runs along the
  top (on a phone the tabs take a second row); Settings is a full-window dialog under its own
  copy of the bar; over OpenCode the bar sits in its title strip.
- Over OpenCode, Sessions opens the short list ("▾"), headed "Serverless hosting · your
  sessions". Settings there links to `/sessions.html#settings`. On a phone only the Sessions
  button fits; its sheet holds "+ New VM", Settings and "All sessions".
- The OpenCode tab is disabled while no session runs (it replaces the hidden "Open OpenCode").
- Settings lost "← Back": the tabs and Escape leave it, and with unsaved admin changes both ask
  first. Its menu is titled "Settings".
- Page titles: "Sessions – Serverless hosting", "Sign in – Serverless hosting".

Checked in Chromium against the stand-in portal (desktop light and dark, iPhone 13, member):
the bar on each screen, Settings from the bar over OpenCode opens on the sessions page, its
OpenCode tab goes back to `/`, the phone bar shows only Sessions, and leaving Settings through a
tab with an unsaved change asks (No keeps it open, Yes closes it). **Not checked:** the deployed
site, and the bar over OpenCode with a real session open.

## Versions and switching releases — 2026-12-21

The user's decisions: an installation shows our version and the OpenCode version it contains,
everyone is told on the sessions page when a newer release exists, any admin installs any
published release from Settings — newer or older — with a button, no compatibility promise for
older releases ("We are still experimenting"), no release-notes summary (a link), and builds
of one's own (`deploy.sh`, the deploy workflow) take no part.

What changed:

- **The release is written into the template, not passed as parameters.** `ImageUri`,
  `ImageRepositoryArn`, `ReleaseBucket` and `ReleasePrefix` are gone; `scripts/build-template.ts`
  replaces marks like `<<RELEASE_BUCKET>>` with environment variables (bucket, folder, image,
  private repository, release version, OpenCode version). `package.sh` no longer writes the
  template; `deploy.sh` and `release.sh` do. The launch link carries only the template URL; the
  installer lost `--image` and `--image-repository-arn` (an image of one's own means
  `deploy.sh`).
- **`releases.json`** in the release bucket, kept by `release.sh` (`scripts/releases.ts`); the
  release workflow passes the GitHub release as notes.
- **Portal**: `GET /api/version` (everyone) and `POST /api/admin/update` (admins), see
  architecture.md, "Releases and switching between them". New environment: `RELEASE_VERSION`,
  `RELEASE_BUILD`, `RELEASE_BUCKET`, `OPENCODE_VERSION`, `STACK_ID`, `UPDATER_ROLE_ARN`.
- **Template, a release only** (condition `IsRelease`): `UpdaterRole` and the `Boundary`
  permissions boundary on every role, both kept on stack delete; the portal may update its own
  stack only with release-bucket templates and only as the updater. The template now needs
  `CAPABILITY_NAMED_IAM` (the boundary is named after the stack's id); `deploy.sh` and the
  installer pass it. A build of its own creates neither, so the deploy workflow's CloudFormation
  role needs nothing new.
- **Pages**: the note on the sessions page (closable per release), Settings → Version (admins).

Checked: type check, lint, format, build, `npm test` with the new `tests/release.ts` (list
order v1.10.0 > v1.2.0-rc.1 > v1.1.0, cached list, admin-only, refusals, the exact
`UpdateStack` call with `UsePreviousValue` and the updater role, running and rolled-back states,
an older release, a list with a template outside the bucket refused); both templates (a release
and an own build) built, `aws cloudformation validate-template` and `cfn-lint` clean (only the
expected "condition is always true/false" warnings); the pages in Chromium against a stand-in
portal (the note for an admin, a user, closed, running, failed; the Version page of a release
and of an own build; a switch to an older release with its confirmation), no script errors.

**Not checked — no part of the switch has run on AWS** (no release bucket or public release
exists, and the agent had read-only AWS access):

- creating a release stack with the boundary on every role, and the generated policy name the
  boundary's own conditions rely on (`<stack>-boundary-<stack id>`);
- the updater role's permissions for a real update (CloudFormation reading the release template
  with the portal's rights, the condition keys `cloudformation:TemplateUrl` and
  `cloudformation:RoleArn`, `GetTemplateSummary` against a public cross-account bucket);
- a stack delete run as the updater role, with the role and the boundary kept;
- `release.sh` writing `releases.json`, and the release workflow passing the notes URL.

**Checked on AWS (own build only):** the push to `main` on 2026-12-21 (`1ba6faa`) ran `ci.yml`
through to the deploy. The stack `opencode-cloud` ended `UPDATE_COMPLETE` without the four
removed parameters and with `CAPABILITY_NAMED_IAM`; the portal's environment holds the build
(`RELEASE_BUILD`), OpenCode 2.6.3 and an empty `RELEASE_VERSION` and `UPDATER_ROLE_ARN`; no
`UpdaterRole` or `Boundary` was created; the runtime was not changed (no sessions reset); the
portal logged no errors after it. Settings → Version on that installation was not opened with a
real sign-in.

Next: publish two test releases into a test bucket, install the older one on a test stack,
switch up, down, force a rollback, and delete the stack — then record it here.

## The bar redesigned (prototype B2), light or dark as OpenCode — 2026-12-21

The user found the bar inconsistent (left on our pages, right over OpenCode) and asked for
prototypes; they chose B, then its stronger version B2 (canvas page "Navigation").

- Every screen now uses OpenCode's frame: a grey title strip and the screen in a panel below it.
  The bar is always at the right end of the strip: a raised pill with "Serverless hosting" (blue,
  with a cloud), a status ("1 working ▾", else "Sessions") that opens the short list of sessions
  on every screen, the Sessions / Settings / OpenCode tabs (current one in blue) and "+ New VM".
- On a phone only the status shows (cloud and dot); its sheet holds the brand, the tabs, the list
  and "+ New VM".
- Settings asks before leaving with unsaved changes through anything that leaves the screen: the
  tabs, + New VM, and the sessions in the list (`oc-leave`).
- Our pages follow OpenCode's light/dark choice (its storage keys, read as its start script
  does); over OpenCode they follow its `data-scheme`. Listed in `docs/development.md` as an
  undocumented touch point; if the keys change, the pages fall back to the system setting.
- The status over OpenCode is updated when the list is opened and at the minute check; on our
  pages every second.

Checked in Chromium against the stand-in portal (desktop light and dark, iPhone 13, member): the
bar on each screen, the list from the status, Settings from the bar over OpenCode, unsaved
changes asked about, the phone sheet, and a stored OpenCode "dark" turning the sessions page dark
on a light system. **Not checked:** the deployed site, with OpenCode's own theme switch (the key
it writes was read from its start script, not seen written).

## Repository entries and AWS access methods — 2026-12-22

The trigger: a session's agent had no AWS access. The entry's role trusted the installation with
one external id, while Settings had proposed and saved a different one, so `sts:AssumeRole`
failed (`AccessDenied` in the token Lambda's log). The user decided on a redesign (prototypes
approved on a design canvas: Settings artboard as drawn, New VM as one flat list where the
entry's name is the main text):

- **Repository entries.** A repository can be added more than once, each entry with its own
  **name** (required, unique, case ignored), its own settings and an optional **"who may use this
  entry"** list (empty = everyone allowed for the repository; admins always). Entries get a
  12-hex id made by the portal; sessions store it as `entry`. Old settings and sessions still
  work: an entry without an id reads as id = name = repository, and a session without `entry`
  uses its repository as the id. `GET /api/sessions` answers `entries` (id, label, repository,
  AWS method, limited) instead of `repositories`; `POST /api/sessions` takes `{entry}`
  (`null` = no repository). "Duplicate entry" in Settings copies an entry without its name and
  secrets.
- **AWS methods**: `role` (external id now optional and no longer proposed by Settings),
  `broker` (new) and `keys` (role now optional: without one, `sts:GetSessionToken` with the
  user's keys). Settings shows numbered steps per method and quick-create links to two new
  templates in the release: `agent-role.yaml` (the role, trusting the installation) and
  `agent-broker.yaml` (a Lambda with a public Function URL that checks the SHA-256 of a bearer
  token, and the agent's role). Both take `PolicyArns` (default `ReadOnlyAccess`) and
  `DenySecrets` (default on). The broker token is made in the browser; only its hash goes into
  the link and the stored settings; the portal stores the token under `AwsKeysPath/<entry id>`
  (already denied to the session role, so no new path). One broker per entry.
- **Tasks** name an entry with the action's new `entry` input (the entry's name); without it,
  the repository's single entry with tasks on is used, and several are refused with their names.
- The portal needs `TEMPLATES_URL` (the release folder; the template writes it from its
  `<<RELEASE_BUCKET>>` and `<<RELEASE_PREFIX>>` marks). `package.sh` builds the two templates
  into the release folder, so `deploy.sh` and `release.sh` upload them with the rest.
- Merged with the pages' redesign done in parallel (`web/settings.ts`, `web/style.ts`): the
  entry fields and AWS steps were carried into `settings.ts`, and New VM keeps the new radio
  list with each entry's name first, its repository and AWS method below.

Checked: type check, build, lint, format, `npm test` with new cases — in
`portal-token-oauth.ts` (both modes): role without external id, keys without a role
(GetSessionToken), half a key pair, a broker URL that is not a Function URL, a broker without a
token, broker save (only the hash stored, token kept on a later save, refused token), switching
method deletes the secret, the same repository twice with different AWS methods and a users
list, names required and unique, an unknown entry id, removing a person from an entry cuts
their running session off; in `tasks.ts`: several entries with tasks, an entry named (case
ignored), unknown entry, entry limited to someone else; in `portal-app.ts`: settings saved
before entries existed; in `action.ts`: the `entry` input is sent; a new `tests/broker.ts` for
the broker Lambda (no token, wrong token, GET, the role cannot be chosen by the caller, session
names). Both new templates pass `aws cloudformation validate-template`; the broker's inline
code is under 4096 characters. Before the merge, in Chromium against a stand-in portal: New VM lists every entry
by name (with repository and AWS method; "only some people" for limited entries) and sends the
entry's id; the session list shows the entry's name; Settings: the required name stops Save,
Duplicate entry, the role and broker steps, the link's `TokenHash` equals the SHA-256 of the
token that is saved, a stored broker sends no token; no page errors. After the merge, again in
Chromium against a stand-in portal: the radio list in New VM sends the entry's id and the start
screen names the entry; the session list shows the entry's name; Settings shows the entry pages
(name, who may use it, Duplicate) and the AWS steps; switching an entry to a broker puts a new
token in the save and its hash in the link. `package.sh` builds a release folder with both
templates; a template built as `deploy.sh` builds it fills `TEMPLATES_URL` and passes
`validate-template`.

**Not checked:** the deployed installation; the two project-account templates deployed in AWS
(stack creation, the broker answering through its real Function URL, the quick-create links
opening the console with the values filled in); a project account other than the installation's
(only one account is available, so the cross-account paths of `role`, `broker` and `keys` are
untested); `GetSessionToken` against real STS.

To deploy: this changes the Lambdas, the pages and the template (a new portal variable), not the
session image, so sessions are not reset. The author's installation still needs its entry's
external id to match the role's trust policy (or the role's condition removed and the id left
empty in Settings).

## Website, documentation split, licence — 2026-12-22

- **The user's decisions:** name "OpenCode on Serverless" with a clear trademark note; documentation
  split into purpose, use and how it works; these notes in a folder that is not published; licence MPL-2.0, as CDK Booster; the repository
  becomes public as soon as this change is ready.
- **Built:** the website from `docs/` with VitePress (`docs/.vitepress/`), `website.yml` for GitHub
  Pages, `LICENSE`. Text was moved, not rewritten, except new pages: overview, costs, comparison,
  status, quick start, working in sessions.
- **Corrected while moving:** the security table said stored tokens never enter a VM. In the modes
  `token` and `oauth` (and for repositories set to personal tokens) the session gets the stored token
  itself; the pages now say so.
- **Logo:** the user's own (a bird with code brackets, and OpenCode's wordmark above "on serverless"), on
  the website, in the README, and on the sessions, Settings and sign-in pages; the bird is the icon. The
  tool's pages keep their blue accent. OpenCode's brand page asks for permission to use its name in a
  product name and against words next to its wordmark; the user was told.
- **Open:** analytics (none so far),
  Pages settings and DNS. The workflow has not run.
