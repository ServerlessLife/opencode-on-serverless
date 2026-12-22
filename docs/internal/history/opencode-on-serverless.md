# opencode-on-serverless — the cloud sessions as a public tool

Status: in progress — build step 2 (generic image) done in `.opencode-cloud/`, see **Progress**. Date: 2026-12-20. Source: the working project-specific version in
`.opencode-cloud/` and its plan `docs/plan/opencode-agentcore.md`.

## Goal

Turn the OpenCode cloud sessions (one AgentCore microVM per session, one hosted OpenCode web UI
with all of a person's sessions) into a public open-source tool that anyone can install into
their own AWS account and use with their own GitHub repositories — without a Docker build, a
checkout or project-specific code. It lives in its own public repository,
**`opencode-on-serverless`**.

What stays as it is: everything serverless, one CloudFormation template, no Lambda in the request
path of a running session, OpenCode inside each session VM, sessions saved to AgentCore session
storage and Git, the sessions list with status and sleep setting.

## Decisions (interview of 2026-12-20)

| Topic                  | Decision                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| Audience               | Public open-source tool, kept as simple as possible                                                    |
| Home                   | Own public repository `opencode-on-serverless`; licence decided at publication                         |
| Repositories           | Several per installation; the repository is picked when a VM is created                                |
| Session image          | One generic ready-made public image; no per-project image                                              |
| Project setup          | An install command per repository, entered in the tool's settings (not a file in the repository)       |
| Install                | Launch-stack link **and** a CLI command                                                                |
| Regions                | Any region with AgentCore Runtime; the stack copies its code into the installer's account              |
| Settings               | Admin page in the UI; the first admin (a GitHub login) is named at install and can add others          |
| GitHub access          | GitHub App, or tokens where an app cannot be installed — chosen at setup                               |
| Sign-in without an app | The user's own fine-grained GitHub token, or a GitHub OAuth App                                        |
| Who may use it         | Push access to an allowed repository, an explicit list of users, or a whole GitHub organisation        |
| Model keys             | A shared set or personal keys; personal keys are entered in the sessions list                          |
| AWS access for agents  | Optional per repository: cross-account role, stored keys hidden from the agent, or login tokens (OIDC) |
| Limits                 | None                                                                                                   |
| Other uses             | None: interactive OpenCode sessions on GitHub repositories only                                        |
| First release          | Everything above at once                                                                               |

### Tension with "very simple" (accepted by the user, recorded)

- **Everything at once**: three sign-in modes, three access rules, three AWS access methods and
  two install paths multiply into many combinations; each one listed under **Verification** must
  be exercised before release. The recommendation was one path per topic first.
- **Generic image only**: every new VM clones the repository and runs the install command at
  start. For a large project that is minutes instead of today's 45 seconds.
- **No limits**: anyone the access rule admits can keep any number of VMs awake on the
  installer's bill, each for up to the longest sleep setting (4 hours) without activity.

## What changes against the working version

### 1. Settings become data

Today `config.env` and stack parameters fix one repository, its image, policies and GitHub App.
In the tool only installation-wide facts stay stack parameters (name prefix, first admin, GitHub
mode and its ids, token issuer); everything an admin changes later is data:

- **Settings table** (new; replaces nothing): the installation's settings and one record per
  allowed repository — `owner/name`, default branch, install command, AWS access method and its
  values, optional GitHub token parameter. Also the admins, the access rule (push access / user
  list / organisation) and the user list.
- **Admin page**: a section of the sessions page, shown to admins. Portal routes
  `/api/admin/...` check the admin list on every call.
- The sessions and status tables stay; a session record gains its repository.

### 2. Generic session image

- One public image (ECR Public): Ubuntu, git, `gh`, AWS CLI, Node, Python/uv, Playwright
  browser, OpenCode, the wrapper. No repository, no `node_modules`.
- **Start of a new session**: the wrapper receives repository and branch in `init`, makes a
  shallow clone of the default branch, creates the session branch, starts OpenCode at once and
  runs the repository's install command in the background (its output and exit code go to the
  session's status, shown in the list).
- **Save and restore**: today's thin pack is cut against the image's commit, which no longer
  exists. The wrapper stores the commit the branch started from and restores by cloning that
  commit again, then applying the pack. The install command runs again after a wake-up (ignored
  files such as `node_modules` are not saved). Alternative to measure: saving `node_modules` as
  an archive on session storage when the install is slow.
- OpenCode's version is the image's; the web UI published with a release matches it.

### 3. Install paths

- **Published per release**: the template, the Lambda code and web UI as archives in one public
  bucket, the image in ECR Public, a GitHub release with the launch link.
- **Launch-stack link**: opens the CloudFormation console with the template. A custom resource
  copies the archives into a bucket in the installer's account (Lambda code must be in the
  stack's region), which is what makes any AgentCore region work. Outputs list the remaining
  manual steps.
- **CLI command** (`npx opencode-on-serverless`): asks the same questions, can create the GitHub
  App through GitHub's app-manifest flow, stores secrets in Parameter Store, creates or updates
  the stack. Same template as the link — the command only automates around it.
- **Account feature**: sign-in tokens need `enable-outbound-web-identity-federation` once per
  account. To verify: whether a custom resource in the stack can do it; otherwise the CLI does it
  and the link documents it.

### 4. GitHub access and sign-in

One interface in the portal, three implementations, chosen at install:

| Mode       | Sign-in                                                              | Session's GitHub token                              | Pushes appear as    |
| ---------- | -------------------------------------------------------------------- | --------------------------------------------------- | ------------------- |
| GitHub App | App user login (as today)                                            | 1-hour installation token per repository (as today) | the app             |
| Own token  | User pastes a fine-grained token; portal reads its owner from GitHub | that user's token, encrypted per user               | the user            |
| OAuth App  | "Sign in with GitHub" through a classic OAuth App                    | one shared token from Parameter Store               | the token's account |

- Own tokens are stored like personal model keys (below) and handed to the user's sessions only.
  A token that GitHub rejects sends the user back to the token form.
- The token Lambda keeps its role: sessions never hold an app key; in the two token modes it
  returns the stored token to the session it belongs to.

### 5. Who may use an installation

Checked at sign-in and when a VM is created, by the access rule the admin picked: push access to
an allowed repository (GitHub answers), membership of a named organisation (GitHub answers), or
the admin's list of GitHub logins. Creating a VM for a repository always also needs push access
to that repository.

### 6. Model keys

- **Shared**: as today, SecureString parameters under one path, managed on the admin page.
- **Personal**: a form in the sessions list; the portal writes them as SecureString parameters
  under a per-user path; values are never shown again, only replaced or removed. A session gets
  the shared set overlaid with its owner's own keys.
- A session VM must receive only its owner's keys. The VMs share one role today, so they cannot
  read Parameter Store directly any more: the keys are passed by the portal when a session is
  created and by the token Lambda when it wakes (which must then know which session is asking —
  see **Open technical points**).

### 7. AWS access for the agent (optional, per repository)

| Method              | Project account sets up                                               | In the session                                                         |
| ------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Cross-account role  | A role trusting the installation's session role (with an external id) | AWS profile that assumes the role; no keys anywhere                    |
| Stored keys         | An IAM user allowed only to assume one role                           | A Lambda holds the keys and returns short-lived role credentials       |
| Login tokens (OIDC) | An identity provider for the installation's token issuer, and a role  | AWS profile using a web-identity token; access can be limited per user |

- Default: none — a session has no AWS access to anything but its own status record.
- "Hidden from the agent" holds only if the long-lived keys never enter the VM: the agent runs
  shell commands as the same user as the wrapper. Hence the Lambda in the stored-keys method;
  the agent sees temporary credentials only.

### 8. The new repository

`opencode-on-serverless`: `template.yaml`, `image/`, `lambda/` (portal, token, credentials),
`web/`, `cli/`, `README.md` (install, GitHub setup per mode, AWS access per method, limits of the
platform), release workflow (build image, package archives, publish, create the release with the
launch link). The verification material in `.opencode-cloud/verify/` is not carried over.

## Open technical points

1. **A session proving who it is.** Per-user keys and tokens, and per-repository AWS access,
   need the token/credentials Lambdas to know which session calls. Today all VMs share one role
   and the Lambda cannot tell them apart. Candidate: a per-session secret created by the portal,
   stored hashed in the sessions table and kept on session storage; the Lambdas look it up.
2. **Restore without an image commit** (section 2) — the base commit must still be fetchable
   after a force-push on the default branch; fall back to a full clone of the session branch if
   pushed, else keep a full pack.
3. **Start time with the generic image** for small, medium and large repositories; whether
   saving `node_modules` to session storage is worth it.
4. **Session storage size and limits** for large repositories.
5. **Enabling the account's token feature from the stack.**
6. **OpenCode internals**: the pages write OpenCode's server list and tab state in browser
   storage (2.6.x). A public tool pins the OpenCode version per release and needs a check in the
   release workflow that these still work.
7. **OAuth App restrictions**: organisations can block OAuth apps as well; the own-token mode is
   the fallback that always works.

## Verification before release

Each on a fresh account or stack, through the public install path:

- Install by launch link in two regions; install and update by CLI.
- GitHub App mode, own-token mode, OAuth App mode: sign-in, new VM, push from the session.
- Access rules: push access, organisation, user list — a person outside the rule is refused.
- Two repositories on one installation; install command success and failure shown in the list.
- New VM, save, sleep, wake with commit, uncommitted file and conversation back — with the
  generic image.
- Shared keys, personal keys, and that one user's session cannot obtain another user's keys or
  token.
- AWS access: none, cross-account role, stored keys (the long-lived keys are not readable in
  the VM), OIDC.
- Admin page closed to non-admins.

## Build order

1. New repository with the working version moved in unchanged; release workflow that publishes
   template, archives and image; install by launch link reproduces today's behaviour.
2. Generic image: clone at start, install command, restore without an image commit (open
   points 2–4).
3. Settings table, admin page, several repositories, access rules.
4. Session identity (open point 1), then personal keys and own-token mode on top of it.
5. OAuth App mode.
6. AWS access: cross-account role, OIDC, stored keys.
7. CLI installer, including GitHub App creation.
8. Verification list, README, licence, publication; the test stacks are removed.

## Progress

Built in `.opencode-cloud/` (the new repository could not
be attached to the building session; the code moves there at the end, so build step 1 comes
last).

### Step 2 — generic image (2026-12-20)

- The image holds no repository. `init` carries `repository`, `defaultBranch` and
  `installCommand` (for now from stack parameters; the settings table of step 3 replaces them).
- New session: shallow clone of the default branch, session branch, OpenCode, then the install
  command in the background; its state (`running`, `done`, `failed (<code>)`) is part of the
  status record and shown in the sessions list.
- Restore: `git init`, fetch the start commit from GitHub by its id, apply the saved thin pack,
  check out the branch, restore the uncommitted files; then the install command again. The saved
  `shallow` file and the image-commit check are gone.
- The named AWS profile is no longer baked into the image (AWS access is step 6).
- Measured on the test stack with this repository (402 MB `.git` at depth 1): new session
  usable after about 70 s (clone 45 s, OpenCode 11 s), `npm ci` done about 2 minutes later; a
  stopped session answered 57 s after a plain request (restore 38 s, OpenCode 13 s) with its
  commit, edited file, new file and branch back. A failing install command shows as
  `failed (1)`. Saved work for one small commit: a 643-byte pack.
- Open: restore when the start commit is no longer fetchable (open point 2); the real
  Dockerfile is still unbuilt in this form (the test image is the verification base without a
  repository); the user's stack `…-cloud-b-development` still runs the first version.

### Step 3 — settings as data, admin page, several repositories, access rules (2026-12-20)

- New `SettingsTable` with one item (`installation`): admins, access rule, organisation, user
  list and the repositories (name, default branch, install command). Stack parameters
  `Repository`, `DefaultBranch`, `InstallCommand` are gone; `FirstAdmin` is new and is the only
  person who can sign in until settings are saved.
- Admin page: "Settings" on the sessions list (admins only, `web/admin.js`, loaded on demand);
  portal routes `GET`/`PUT /api/admin/settings` check the admin list on every call. Saving
  refuses a repository the GitHub App cannot reach and an admin removing themselves.
- GitHub questions go through the token Lambda (it alone holds the App key): the portal invokes
  it with `permission` (may this user push to this repository) or `member` (organisation). VMs
  call its URL with `?repository=`; only repositories in the settings get a token.
- Access: the rule is checked at sign-in; creating a VM asks GitHub for push access each time.
  "+ New VM" asks which repository when there are several; a session record and the list show
  the repository.
- Checked: the real portal handler run locally against stand-in AWS clients and GitHub, 31
  cases (first admin, the three rules, saving and its refusals, repository choice, forged
  cookie) — pass. Admin dialog and repository chooser in a browser against a stand-in portal —
  pass. On the test stack the deployed token Lambda asked the real GitHub: the repository
  owner → push true; another user and a user that does not exist → false; a repository without
  the App → error (shown by the admin page as "cannot reach").
- End to end on test stack c, signed in as test users with a made-up sign-in secret (stack
  `opencode-testfixture-development`, allowed by the user for this): fresh
  installation shows the first admin only; a non-admin gets 403 on the admin route; saving an
  unreachable repository is refused; after saving this repository the admin without push access
  gets "cannot push", the owner gets a VM that reports starting, then idle with install running
  after 63 s and install done after 189 s; stop and delete work.
- Not checked: GitHub's own sign-in on the new version (only the user can); the organisation
  rule against a real organisation (the repository owner is a user account).
- Left for step 4: any VM can ask for a token of any allowed repository, because the VMs share
  one role (open point 1, session identity).

### Step 4, first part — session identity and model keys (2026-12-20)

- Session identity (open point 1, decided as proposed): the portal creates a secret per
  session, sends it in `init` and stores only its hash in the sessions table; the VM keeps it on
  session storage. The VM sends user, session id and secret to the token Lambda, which answers
  with what belongs to that session only. The repository now comes from the session record, so
  a VM can no longer ask for another repository's token.
- Model keys: shared under `SessionEnvPath`, personal under `UserEnvPath/<GitHub user>`; the
  token Lambda returns shared overlaid with the owner's own (`want: 'env'`). The VMs' role is
  denied `ssm:*` on both paths, whatever the session policies allow. Portal routes
  `/api/keys[/NAME]` and, for admins, `/api/admin/keys[/NAME]`: list names, store, remove; a
  value is never returned. Pages: "My keys" on the sessions list, "Shared model keys…" in
  Settings (`web/keys.js`).
- Checked on test stack c with a real VM and test paths: shared and personal keys stored through
  the portal; a non-admin is refused on the shared route; OpenCode's process had
  `TEST_BOTH=from-own TEST_OWN=own-1 TEST_SHARED=shared-1` and not the other user's key; the
  right secret got a token, a wrong secret, another session id and another user each got 403
  "unknown session"; the VM reading the keys path itself got AccessDenied. Keys dialog in a
  browser against a stand-in portal — pass (the value is a password field and not in the page
  after storing).
- Known and left: the VMs share the status table's write permission, so a VM could overwrite
  another session's status record or a user's sleep setting (display data only).
- Still to do in step 4: the own-token GitHub mode.

### Requirement noted by the user (2026-12-20): several projects at the same time

"I want to work in multiple projects at the same time as I can do with Claude and their cloud
VMs." Read as: sessions for different repositories running side by side in one installation.

- Covered since step 3: an installation holds several repositories, every VM is for one of
  them, VMs of different repositories run at the same time, and OpenCode lists them all; each
  repository has its own default branch and install command, and each session gets a token for
  its own repository only (step 4).
- Still to come for this: AWS access per repository (step 6), so that two projects can use
  different, unrelated AWS accounts.
- Not covered, and not planned unless asked: one VM that holds several repositories at once.
- To check when verifying: two VMs of two different repositories open at the same time in one
  OpenCode window (so far every test used one repository).

### Steps 4 (second part) and 5 — own-token and OAuth App modes (2026-12-20)

- Stack parameter `GitHubMode`: `app` (as before), `token`, `oauth`. One place decides where a
  GitHub token comes from (`githubToken` in the token Lambda): the App's installation token, the
  person's stored token, or the shared token. The portal asks the token Lambda the same three
  questions in every mode: may this user push, is this user a member, can this repository be
  reached (the last one replaces the App-only check when an admin adds a repository).
- `token` mode: `/auth/login` leads to `signin.html`; `POST /auth/token` asks GitHub whose token
  it is, stores it under `UserTokenPath/<user>`, applies the access rule and sets the cookies; a
  refused person's token is deleted again. The cookie is signed with a random key the portal
  creates once in the settings table (there is no client secret in this mode). A token GitHub
  no longer accepts, or a missing one, answers "sign in again". The CloudFront `/auth/*` route
  now accepts POST.
- `oauth` mode: sign-in is the same code as for the App (same GitHub endpoints); sessions get
  the token in `SharedTokenParameter`.
- The VMs' role is denied reading the token path and the shared token.
- Checked locally with the real portal and the real token Lambda wired together against
  in-memory tables and parameters and a stand-in GitHub: `token` mode 22 cases, `oauth` mode 15,
  `app` mode 31 — pass. This found and fixed: a non-member's own token asking about an
  organisation (GitHub answers 302), and a person with a valid cookie but a deleted token.
- Checked on test stack c in `token` mode, in a real browser: an unsigned visitor lands on the
  sign-in page; a made-up token shows "GitHub does not accept this token." This found and fixed
  the `/auth/*` route refusing POST.
- Not checked: a real GitHub token in `token` mode, and the whole `oauth` mode against GitHub —
  the agent has neither a personal token nor an OAuth App. Both need the user (or stay marked
  untested in the README until someone uses them).

### Step 6 — AWS access per repository (2026-12-20)

- **Deviation from the decision "all three methods": the login-token (OIDC) method is not
  possible.** AWS refuses an IAM identity provider for an STS issuer of the same partition
  ("Creating an OIDC provider with an STS issuer URL from the same partition is not supported.
  Within a partition, use AssumeRole instead"). Built: the cross-account role and the stored
  keys; both end in `sts:AssumeRole`.
- Per repository in Settings: method (none, role, keys), role ARN, region, optional profile
  name, external id (role; a random one is proposed), access keys (keys; stored under
  `AwsKeysPath/<owner>/<repository>`, never in the settings, removed when no longer used).
- The token Lambda answers a session's `want: 'aws'` with one-hour credentials in the form of
  the AWS CLI's `credential_process`; the wrapper writes `~/.aws/config` (default profile and the
  named one) and sets the project's region for OpenCode. Its role may assume only roles
  matching `AgentRolePattern` (default: any account, names `opencode-agent-*`), so an admin of
  the tool cannot point it at an arbitrary role of the installation's own account.
- `SessionPolicyArns` is now optional (empty by default) and remains the simple way for the
  installation's own account.
- Checked locally (portal and token Lambda together, stand-in STS): validation, both methods,
  keys kept and removed, no keys in the settings — pass; this found that a pattern check
  accepted a missing value (`/x/.test(undefined)`), fixed for every settings field.
- Checked on test stack c with a real VM and a permission-less test role (stack
  `opencode-testproject-development`, same account standing in for a project
  account): `~/.aws/config` written, OpenCode has the project's region, the helper returned
  temporary credentials valid 60 minutes, cached with mode 600; a wrong external id and a role
  outside the name pattern were refused by AWS; after switching to "none" nothing is returned.
- Not checked: the stored-keys method against AWS (it needs an IAM user with long-lived keys,
  which the agent does not create); a real second account; the AWS CLI itself in the session
  (the test image has none — the real image does).

### Steps 7 and 8 (what can be built here) — install paths, installer, release (2026-12-20)

- **One template, no packaging step.** Parameters `ReleaseBucket`/`ReleasePrefix` name a folder
  with `portal.zip`, `token.zip`, `web.zip`; the stack's custom resource copies the Lambda
  archives into its own `CodeBucket` (Lambda code must be in the stack's region) and unpacks the
  web UI, and empties both buckets when the stack is deleted. `package.sh` builds the folder,
  `deploy.sh` uploads it to your own bucket under a content hash, `release.sh` to a public
  bucket and prints the launch-stack link.
- **Open point 5 solved:** a custom resource finds the account's token issuer and switches the
  feature on if needed; `StsIssuer`/`STS_ISSUER` are gone. Only the "already on" path could be
  run (the account has it on).
- **Public image:** AgentCore's `ContainerUri` accepts `public.ecr.aws/...` (CloudFormation
  reference); `ImageRepositoryArn` is optional for that. Not run with a public image.
- **Installer** `cli/install.mjs` (`npx opencode-on-serverless`): asks stack, region, first
  admin and GitHub mode; in `app` mode creates the GitHub App through GitHub's app-manifest flow
  and stores its secrets; creates or updates the stack from the release's template; lists what
  is left to do. The callback URL of the App stays a manual step (it is known only after the
  stack exists and GitHub has no API to set it).
- **Release workflow** `.github/workflows/release.yml` (inactive until the folder is its own
  repository): image to ECR Public, `release.sh`, GitHub release with the launch link.
- Checked: test stack c redeployed through the new packaging (unchanged build → same content
  hash, nothing redeployed); the installer run against c ("already up to date", outputs and
  next steps printed); **a fresh installation with the installer in `token` mode into a new
  stack — CREATE_COMPLETE in about 13 minutes, sign-in page and OpenCode UI served, a made-up
  token refused by GitHub — and then deleted: the stack was removed completely.** The App
  creation was run against stand-ins for GitHub's site and API with a real browser (form sent,
  state checked, code exchanged).
- Not checked: the App creation against GitHub itself (it needs a signed-in person);
  `release.sh` against a public bucket and the launch link in the console; the release
  workflow; a region other than eu-west-1.

### Tasks from GitHub Actions (2026-12-20, asked for after the plan)

- **Why:** a workflow should be able to start a session that works on a prompt; the same entry
  serves a later automatic check of OpenCode updates.
- **Portal:** `POST /api/tasks` with the run's OpenID Connect token in the `x-github-token`
  header (CloudFront signs with `Authorization`). The portal checks signature (GitHub's
  published keys, re-read at most once a minute), issuer, audience (the installation's own
  address) and expiry. The session is for the token's `repository`, owned by its `actor`, who
  must pass the access rule and the push check. Off by default: per-repository switch `tasks`
  in the settings.
- **VM:** the wrapper's first prompt now takes a model (`<provider>/<model>`, set on the
  OpenCode session). Needs a new image; without it the prompt works and the model is ignored.
- **Action:** `action/` (composite; `start-task.mjs`), README section with the workflow.
- **Checked locally** (real portal and token Lambda, stand-in GitHub): refusals for no token,
  wrong key, unknown key id, `alg: none`, other audience or issuer, expired, changed claims,
  repository without the switch, actor without rights, bot actor; a task starts with prompt,
  model and install command, appears in the actor's list, and its VM proves itself.
- **Not checked:** a real workflow run (needs the action on a default branch).

### Documentation for the move (2026-12-20)

The folder now carries everything it needs to stand alone: `README.md`, `docs/configuration.md`
(install and every setting), `docs/architecture.md`, `docs/development.md`, `AGENTS.md` (the
rules that apply to the tool), `docs/HANDOVER.md` (state, tests, open points, next steps) and
copies of both plans under `docs/history/`. The local test scripts moved from the session's
scratch folder to `tests/` (`npm test`).

## What is left, and who can do it

Only the user can do these (the building session cannot reach the new repository, has no
public bucket or ECR Public repository, and cannot sign in to GitHub):

1. Move `.opencode-cloud/` to the root of `opencode-on-serverless` (plus this plan), choose the
   licence, create the public release bucket and the ECR Public repository, fill the
   repository variables and `cli/package.json` → `release`, push a tag.
2. Build the real session image (`build-image.sh`) — its Dockerfile has not been built since it
   became generic — and deploy to stack b (resets its sessions; then add the repository in
   Settings). `config.env` changed: `FIRST_ADMIN`, `GITHUB_MODE`, the parameter paths; `STS_ISSUER`
   and the repository settings are gone.
3. Try with a real sign-in: GitHub App sign-in on the new version, `token` mode with a real
   token, `oauth` mode, the organisation rule, App creation by the installer, stored AWS keys,
   two repositories open at once in OpenCode.
4. Afterwards remove the test stacks
   (`…-cloud-c-development`, `…-verify-development`, `…-testfixture-development`,
   `…-testproject-development`), the test images `opencode-cloud-test-*` and the archives under
   `opencode-cloud/` in the CDK assets bucket, and the test parameters under
   `/opencode-cloud-development-test/`.

Open technical points still open: 2 (restore after a force-push of the default branch), 3 and 4
(start time and storage for large repositories), 6 (a release check that OpenCode's browser
storage format still fits), and the shared write access of the VMs to the status table.
