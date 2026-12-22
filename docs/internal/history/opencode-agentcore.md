# OpenCode on AgentCore (cloud sessions)

Status: built and deployed to development with the real image; open: delete through the portal, token renewal and the 15-minute pause in a long-open tab (see **Where it stands**). Date: 2026-12-18.

## Goal

Run OpenCode the way Claude Code cloud sessions run today (`.claude/cloud/`): a web page where a
person starts a session, and each session runs in its own VM. **The main objective is a simple
solution** — when two options work, the one with fewer parts wins.

Everything is serverless and built with **plain CloudFormation** with parameters, so the setup can
be copied to another project. Nothing in the request path is billed while a session or a browser
tab is merely open.

## Decisions

| Topic                  | Decision                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where OpenCode runs    | Inside each session's own AgentCore Runtime microVM (`opencode serve`), one microVM per session                                                                  |
| Users                  | Several people; each sees only their own sessions                                                                                                                |
| Login                  | GitHub login (GitHub App user login); allowed when GitHub reports push access to the repository. Verified                                                        |
| Repository access      | One GitHub App installed on the repo; sessions get 1-hour tokens from a token Lambda through a git credential helper. Verified                                   |
| AWS access in sessions | The managed policies of `.claude/cloud/agent-policies.yaml` (deny statements kept, production denied) on the VM's execution role                                 |
| Model providers        | Same provider keys as the Docker sandbox, one shared set in Parameter Store under a path the VMs may read (not `/opencode-cloud/`)                               |
| Secrets                | Parameter Store SecureString under `/opencode-cloud/` (GitHub App client secret and private key); coding agents are denied that path                             |
| New session            | Like Claude cloud: optional first prompt only; branch `opencode/<generated-name>` from `main`; pushed only when the agent is told                                |
| Persistence            | Checkout and OpenCode's data live on the VM's local disk; after each turn the wrapper saves OpenCode's database and the unpushed work to session storage         |
| Idle stop              | 15 minutes without requests; the UI leaves OpenCode after 15 minutes without input so idle VMs can stop; a stopped session wakes on the next request             |
| Session limit          | None                                                                                                                                                             |
| UI                     | Statically hosted OpenCode 2.6.x web UI with all of the user's sessions in its server list, a small sessions page, and a "New session" button laid over OpenCode |
| Address                | CloudFront's own domain name                                                                                                                                     |
| Docker sandbox         | Unchanged (stays on OpenCode 2.2.5)                                                                                                                              |
| Infrastructure         | Plain CloudFormation in `.opencode-cloud/` — a deliberate exception to "everything in CDK", like `.claude/cloud/`                                                |

Rejected: Lambda MicroVMs (dearer for sessions that wait a long time between prompts), one central
OpenCode with remote tools (Daytona style), a custom OpenCode UI plugin (the 2.6.3 web build does
not run custom UI plugins — tested locally), IAM Identity Center and Cognito login (more parts;
Cognito stays the fallback if the STS token route ever breaks), a streaming Lambda in front of the
sessions (billed while a tab is open), Secrets Manager (Parameter Store is free), keeping the
checkout and OpenCode's database directly on session storage (SQLite locks, 1 GB is too small).

## Parts

```
Browser ── CloudFront ─┬─ S3: OpenCode 2.6.x web UI + sessions page + overlay script
                       ├─ /auth/*, /api/*  → Portal Lambda (GitHub login, STS token cookie,
                       │                     sessions: list / new / stop / delete) ── DynamoDB
                       └─ /s/<endpoint id>/* → that session's AgentCore endpoint (port 8081)
                             └─ microVM: wrapper (8080), forwarder (8081), opencode serve (local)
                                   ├─ Token Lambda → GitHub App token (git credential helper)
                                   ├─ Parameter Store (provider keys)
                                   └─ execution role (agent policies)
```

- **Image** — from `.agent-sandbox/Dockerfile` without Claude Code, with OpenCode 2.6.x, a shallow
  repository snapshot and `node_modules`, so a session starts in seconds. The template takes the
  image address as a parameter; how the image is built is a README step.
- **Wrapper (port 8080)** — AgentCore's `/ping` and `/invocations`. A new session gets one `init`
  invocation (password, branch, optional first prompt); the wrapper stores it on session storage,
  creates the branch and starts OpenCode. A session that wakes up finds the stored `init`,
  restores the saved OpenCode database and unpushed work, and starts OpenCode at boot without any
  call. After each turn it saves again. `/ping` reports busy while a turn runs, so the 15-minute
  timer starts when work ends.
- **Forwarder (port 8081, `.opencode-cloud/front.mjs`)** — accepts HTTP/2 from AgentCore and
  forwards to OpenCode over HTTP/1.1; passes WebSocket connections through untouched. OpenCode
  itself listens on a local port, started with `--cors <public address>`.
- **Portal Lambda + DynamoDB** — one Lambda (Function URL behind CloudFront, origin access
  control) for login and sessions. Login: GitHub App user login, push-access check,
  `sts:GetWebIdentityToken` with the GitHub username as a tag; cookies `oc_jwt` (1 hour) and a
  signed `oc_session` (12 hours) from which `/auth/refresh` renews the token. Sessions: one table
  keyed by GitHub username and session id; the Lambda calls AgentCore with the caller's own token
  (a runtime with a JWT authorizer refuses AWS-signed calls) and stores the endpoint id and the
  session's random OpenCode password.
- **Token Lambda** — returns a 1-hour GitHub App installation token limited to the repository;
  callable only by the VM execution role (Function URL with IAM auth).
- **CloudFront function** — for `/s/<endpoint id>/…`: sets the origin to that session's endpoint,
  turns the cookie into the bearer token, moves OpenCode's own Basic credentials into the
  `auth_token` query parameter, and asks for HTTP/2 to the VM (`…-Session-Target-Transport: h2c`)
  on everything except WebSocket handshakes. A session is protected twice: AgentCore checks the
  login token, OpenCode checks the session's password, which only its owner receives.
- **Ports custom resource** — CloudFormation cannot set `allowedPorts` and drops it on every
  runtime update, so a small Lambda-backed custom resource sets it again after each update.
- **Sessions page and overlay** — the page lists sessions with New, Stop and Delete and writes the
  server list OpenCode's UI reads from browser storage (key `opencode.global.dat:server`); the
  overlay script adds a "New session" button on top of OpenCode. Both depend on undocumented
  OpenCode internals — pin the OpenCode version and re-check on upgrade.

## Verification (before any build)

Throwaway CloudFormation stack `opencode-verify-development` in **development** only, deployed by the
agent and deleted afterwards. Each item ends with pass/fail and its consequence written here.

| #   | Question                                                                                                                             | If it fails                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| 1   | Does AgentCore accept the STS-issued token (after GitHub login) on session endpoints, and does renewal each hour work unnoticed?     | Stop and re-analyse login                                    |
| 2   | Can one CloudFront address route to every session's endpoint (path or cookie based), including SSE and the terminal WebSocket?       | Ask the user: own domain with one sub-address per session    |
| 3   | Does OpenCode's password work next to AgentCore's `Authorization` header (password passed as `auth_token`, or added by CloudFront)?  | Find another way to pass it, or re-analyse                   |
| 4   | Do a shallow checkout and OpenCode's data fit in 1 GB of session storage, and does OpenCode's database work there (no hard links)?   | Ask the user: EFS, or a hidden safety copy on GitHub         |
| 5   | Start time, resume time, and the microVM's local disk size (image with `node_modules`)                                               | Adjust image contents; report times to the user              |
| 6   | Does the hosted 2.6.x UI work from a real HTTPS address: server list, prompts, live updates, a stopped session selected in the list? | Sessions page only opens one session at a time               |
| 7   | Does the overlay "New session" button work on top of OpenCode's canvas UI?                                                           | Ship without it; the sessions page stays                     |
| 8   | Does the GitHub App token flow work from the VM (clone, push, `gh`), and is outbound access open for npm, GitHub, providers, DSQL?   | Adjust tooling (e.g. DSQL over WebSocket as in Claude cloud) |

Order: 1 → 2 → 3 first (they decide whether the design stands), then 4–8.

### Results so far (2026-12-18)

Test setup: stack `opencode-verify-development` (runtime `opencode_verify`, x86, platform
V2, session storage on `/mnt/session`, signed-fetch driver Lambda
`opencode-verify-driver`), image tag `opencode-verify-1` in the CDK assets
repository (Node 22 image + OpenCode 2.6.3 + a small wrapper, 2 GB). Still deployed.

| #   | Result                                                                                                                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3   | **Pass.** Through the session endpoint, a request with AWS authentication and `?auth_token=<base64 opencode:password>` returns 200; without the token OpenCode answers 401; without AWS authentication AgentCore answers 403. Tested with SigV4, not yet a JWT. |
| 4   | **Fail as planned.** SQLite on session storage fails with `database is locked`; hard links fail; a shallow checkout of this repo is 869 MB (402 MB `.git` + 468 MB files) — too close to 1 GB. Plain files, symlinks and fast writes (231 MB/s) work.           |
| 5   | First start 11–24 s, resume after stop 19 s (files on session storage survived, local disk was reset). Local disk 9.8 GB (6.9 GB free with the 2 GB image), 2 vCPU, 8 GB memory. Runtime create/update takes 3–5 minutes.                                       |
| 8   | Outbound from the VM: GitHub, npm registry, OpenRouter reachable; TCP 5432 to the development DSQL cluster is open. GitHub App token flow not tested (no App yet).                                                                                              |

Findings that change the design:

- **CloudFormation cannot set the session ports.** `AWS::BedrockAgentCore::Runtime` rejects
  `AllowedPorts`; without it no session endpoint exists. Setting it with `UpdateAgentRuntime`
  works. The template therefore needs a small custom resource (Lambda) that sets `allowedPorts`
  after the runtime is created, until CloudFormation supports the property.
- **Persistence becomes "save a snapshot", not "live on session storage".** The checkout and
  OpenCode's data stay on the VM's local disk (the image carries the repository). After each turn
  the wrapper copies OpenCode's database and a bundle of unpushed commits and uncommitted changes
  to session storage; at VM start it restores them. This also avoids the slow many-small-files
  writes seen on session storage (a 417 MB clone took 55 s).
- A stack update that touched only an IAM role still produced a new runtime version; every new
  version resets session storage (documented behaviour) — keep runtime updates rare.
- Outbound identity federation is **disabled** in the account; item 1 needs it enabled (account
  setting, user's decision) and the GitHub App. Item 2 (CloudFront) needs a JWT-capable runtime,
  so it waits for item 1.

### Results, second round (2026-12-18)

Outbound identity federation is now enabled (issuer
`https://a162256d-7ef8-4515-a6c8-433f9ba8bbe4.tokens.sts.global.api.aws`). Added to the test stack:
a second runtime `opencode_verify_jwt` with a JWT authorizer on that issuer, and a CloudFront
distribution with a routing function.

| #   | Result                                                                                                                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Pass (token part).** AgentCore accepts a token from `sts:GetWebIdentityToken` (RS256, audience check) on invocations and on the session endpoint; a wrong token gives 403, none gives 401. The username travels as `request_tags.github_login` inside the `https://sts.amazonaws.com/` claim. GitHub login itself and hourly renewal are not tested (no GitHub App yet). |
| 2   | **Pass for normal calls and WebSocket, fail for live streams.** One CloudFront address routes `/s/<endpoint id>/…` to any session (function sets the origin with `cf.updateRequestOrigin`, turns the cookie into the bearer token and appends `auth_token`). OpenCode API calls and a WebSocket handshake (101) work. See the stream problem below.                        |
| 3   | **Pass with a JWT too** (through CloudFront).                                                                                                                                                                                                                                                                                                                              |

**Open problem — streamed and compressed responses.** The session endpoint forwards a body-less
`GET` to the app with `Transfer-Encoding: chunked`. Whenever the app then answers with a streamed
or chunked response (OpenCode's live-update stream `GET /api/event`, or any gzip response), the
endpoint returns 400/500. With `Content-Length: 0` on the request everything works, but browsers
do not send that header and a CloudFront function may not set it (read-only header). Tried
without success: a close-delimited response, a response with a declared length.

- Compressed responses: fixed by not forwarding `Accept-Encoding` to the session (to verify).
- Live-update stream: needs a workaround. Candidate: a small streaming Lambda (Function URL)
  behind CloudFront only for `GET …/api/event`, which re-sends the request with
  `Content-Length: 0`. Not built or tested yet. If that fails, re-analyse (Lambda MicroVMs
  directly, or wait for a fix of the session endpoint).

Other observations: OpenCode's own UI loads correctly under the path prefix `/s/<id>/` (all its
URLs are relative); the session VM's internal host name ends in `lambda-microvm.<region>.on.aws`.

### Results, third round (2026-12-18)

Added to the test stack: a streaming Lambda (Function URL, `RESPONSE_STREAM`, IAM auth through a
CloudFront origin access control) behind the path `/s/*/api/event`. It reads the token from the
cookie and repeats the request to the session endpoint with `Content-Length: 0`.

- **Live-update stream: pass.** Events arrive in real time through CloudFront → Lambda → session.
- **Compressed responses: pass** once the CloudFront function removes `Accept-Encoding`.
- **Item 6, partly pass.** The OpenCode 2.6.3 UI, served from the CloudFront address (UI files
  supplied locally in the browser test, not from S3) with `?server=https://<address>/s/<id>`,
  connects to the session: project, sessions, models and agents load, the live stream opens, a
  WebSocket opens through CloudFront, a prompt is sent and the session title appears live. The
  model's answer itself was not seen (the VM has no provider key; OpenCode's free model was out of
  quota). Not tested: several sessions in the server list, a stopped session, service worker.
- **OpenCode must know its public address.** Without `opencode serve --cors https://<address>`
  the ticket calls that precede WebSocket connections answer 403 (origin check).
- **Remaining flakiness.** Now and then an ordinary `GET` still fails with 400 (same cause: the
  app answered in chunks); the UI retried and got 200. To remove it, send every HTTP request under
  `/s/*` through the Lambda and keep the direct CloudFront route only for WebSocket paths. Then
  the Lambda also does the ownership check, and the CloudFront function shrinks to the WebSocket
  case.
- Notes for the build: an early `end()` on the Lambda response stream returned 200 instead of the
  intended 401 (write before ending); the UI bundle requests `spell/en-US.*` and `spell.wasm`,
  which are missing from the bundle (spell check only); the 41 MB `app_bg.wasm` cannot be served
  from the session itself (connection reset) — the UI must come from S3, as planned.

### Results, fourth round (2026-12-18) — no Lambda in the request path

The streaming Lambda was rejected (it is billed for as long as a browser tab keeps the stream
open) and is removed from the test stack. Replacement, tested and passing:

- The CloudFront function adds `X-Amzn-Bedrock-AgentCore-Runtime-Session-Target-Transport: h2c` to
  every request that is not a WebSocket handshake (recognised by `Sec-WebSocket-Key`; the
  `Upgrade` header is not visible to the function). AgentCore then talks HTTP/2 to the VM, where
  the body-length problem does not exist.
- OpenCode does not speak HTTP/2, so a small forwarder in the VM (`.opencode-cloud/front.mjs`,
  about 30 lines, no dependencies) listens on the session port: HTTP/2 connections are forwarded
  to OpenCode over HTTP/1.1, anything else (WebSocket handshakes) is passed through untouched.
  OpenCode itself listens on a local port only.

Measured through CloudFront: live-update stream 6/6, compressed page 6/6, API calls 12/12 and
102/102 in parallel bursts, POST 3/3; in the browser the hosted UI loads with no failed call, the
WebSocket opens and carries frames both ways, and a prompt is sent. Seen once and not reproduced:
2 of 24 calls returned 500 in the first burst right after the forwarder started.

The "remaining flakiness" note of the third round no longer applies, and `Accept-Encoding` no
longer needs to be removed.

### Results, fifth round (2026-12-18) — GitHub App

GitHub App `6284247` (client `Iv23lip7hyPAWOtVzmae`) is installed on the repository; its client
secret and private key are in Parameter Store under `/opencode-cloud/`. Test assets are kept in
`.opencode-cloud/verify/`.

- **Item 8, pass.** Inside a session VM the execution role's credentials come from the metadata
  service (IMDSv2, role name `execution_role`). With them the VM calls the token Lambda's
  Function URL (IAM auth) and gets a 1-hour installation token limited to this repository
  (contents write, pull requests write). Through a git credential helper: shallow clone in 39 s
  (869 MB on local disk), push of a throwaway branch and its deletion both succeeded.
- **Login Lambda deployed, browser login not yet done.** `/auth/login` redirects to GitHub with
  the right client and callback; `/auth/callback` exchanges the code, checks push access to the
  repository, issues the STS token with the GitHub username and sets the cookies; `/auth/refresh`
  re-issues the token from a signed 12-hour session cookie. Needs one login by the user.
- The login and token Lambdas run only on login, renewal and git operations — nothing is billed
  while a session or a browser tab is merely open.

### Results, sixth round (2026-12-18) — login, session list, overlay, wake-up

Second test image (`opencode-verify-2`): the wrapper starts OpenCode (local port, `--cors` with the
public address) and the HTTP/2 forwarder at boot instead of on the first invocation.

- **Item 1, pass.** The user logged in with GitHub in a browser; the Lambda log shows the login,
  repository status 200 and push access, and the page showed the AWS token issued for that user.
- **Item 6, pass.** The stored server list with two sessions makes both appear on OpenCode's Home
  screen (green), and the UI calls both through the one CloudFront address with no failed call.
  The UI also lists its own address as a dead (red) server — cosmetic, to hide if possible.
- **Item 7, pass.** A script added to the hosted `index.html` draws a "New session VM" button over
  OpenCode's canvas; it is visible, clickable, and can rewrite the server list and reload.
- **Start time with the new image: about 5 s.**
- **A stopped session wakes by itself.** The first request to a stopped session's address returned
  200 after 5.7 s; no explicit resume call is needed. A session keeps the same endpoint id after
  stop and resume, so its address in the server list stays valid.
- **A stack update drops `allowedPorts`** (CloudFormation does not know the property): the custom
  resource must set it again after every runtime update.

Still open:

- Does an open browser tab keep listed sessions awake (the UI polls every server in its list)?
  If so, the 15-minute idle stop never triggers while a tab is open — measure before the build
  settles the idle design.
- `/auth/refresh` with a real session cookie (hourly renewal), and what the UI does when the token
  expires mid-use.
- UI files served from S3 (they were supplied locally in the browser tests); the service worker.
- A full model answer (needs a provider key in the VM).
- The save-and-restore of OpenCode's database and unpushed work to session storage (not built).

### Results, seventh round (2026-12-18) — what keeps a session awake

- **Requests to a session's address count as activity.** With one request per minute a VM was
  still the same one after 20 minutes (idle limit 15 minutes; a marker file on its local disk
  survived).
- **OpenCode's UI holds a live connection to every session in its list.** In a four-minute
  browser log the UI made its start-up calls to both listed sessions, opened the event stream to
  each and then made no further calls — the streams stay open.
- **Consequence:** an open tab keeps every listed session awake, and a request to a stopped
  session wakes it. Design answer (no extra parts): the overlay leaves OpenCode for the sessions
  page after 15 minutes without keyboard or mouse input unless an agent is working; the sessions
  page calls no session VM. Whether an open stream alone (no new requests) counts as activity is
  not measured separately — the pause covers both cases.
- Session VMs live at most 8 hours (`maxLifetime` default); the next request starts a new VM,
  which restores the saved state.

### Results, eighth round (2026-12-18) — first runs of the real stack

Second development stack `opencode-cloud-b-development` (address
`https://dmcmd5rmcwzxy.cloudfront.net`), small test image with the real wrapper.

- **The image's files load lazily and slowly in a VM**: about 8 MB/s on first access, about 13 MB/s
  with parallel reads, fast afterwards (writes 300 MB/s). A first `git status` took 51 s because
  the git index did not match the files' timestamps in the image, so git re-read 470 MB. Fix: the
  Dockerfile records a matching index (`core.checkStat minimal`, `core.trustctime false`,
  `git update-index --refresh`); `git status` then takes 3 s. Consequence for use: the first
  access to `node_modules` in a session (a first typecheck or test run) is slow once.
- **A bundle of the unpushed work contained the whole repository** (419 MB, 59 s) once `main` had
  moved after the image build: in a shallow checkout git does not see the image's commit as an
  ancestor. Fix: a thin pack that excludes the image's commit explicitly
  (`git pack-objects --thin --shallow`): 4 KB, 0.1 s.
- **Session storage is mounted shortly after the container starts**: a woken VM did not see its
  saved state. Fix: the wrapper waits for the mount before reading or writing it.
- **A waking session answered 502 until OpenCode was up.** Fix: the forwarder holds requests (up
  to 50 s) while OpenCode starts.
- Session start is too close to CloudFront's 60-second limit to wait for (first start after a
  runtime update 59 s; branch preparation 12–21 s, OpenCode start 14–18 s): the start runs in
  the background and the page waits for the session to answer.
- Passed: stack deploy with one script, web UI from S3, login redirect, session reachable only
  with the login cookie **and** its own password (wrong or missing password 401), live stream,
  sessions page, both sessions on OpenCode's Home screen, overlay button, stop with the login
  token, save of OpenCode's database and work to session storage.
- **Session storage appears in two steps**: at VM start `/mnt/session` is an empty placeholder
  disk (ext4) and the real storage (NFS) is mounted over it a moment later. The wrapper waits for
  the NFS mount before it reads or writes the folder.
- **A woken VM's saved files appear a moment after the mount, and the NFS client caches "no such
  file" for up to an hour** (mount options `acdirmin=3600`). Measured on a freshly woken VM: a
  lookup of the saved settings file failed twice three seconds apart and succeeded right after
  another file was created in the folder. The wrapper therefore creates and removes a small file
  before each look while it waits for a session.
- **AgentCore runs the container once without a session when a runtime version is created.** A
  container that exits then (the wrapper gave up waiting for storage after 60 s) makes the create
  or update fail with "An internal error occurred" and the stack roll back. The wrapper therefore
  never exits while it waits.
- After a runtime update, sessions of the previous version answer 409/502 — they have to be
  deleted (their saved state is gone, as documented).
- OpenCode's `?server=` link adds a second entry without the password (401s); the pages link to
  `/` instead.
- A CloudFormation custom resource whose Lambda fails before answering blocks the stack for an
  hour: the first stack (`opencode-cloud-development`) is being deleted for that
  reason. `cfnresponse` must be imported on a line of its own; the custom resources now have a
  `ServiceTimeout`.

### Where it stands (2026-12-18, end of the first build day)

Deployed: stack `opencode-cloud-b-development` (the names in `config.env`), address
`https://dmcmd5rmcwzxy.cloudfront.net`, runtime on the real image `opencode-cloud-1`.

Passed in real session VMs, driven with test login tokens (the portal's part played by a script):
new session ready in 43–50 s (branch from `main` 16–21 s, OpenCode start 17–18 s); save of
OpenCode's database and the unpushed work in under a second; stop; **a stopped session woke on a
plain request to its address and was ready after 36 s with its commit, uncommitted edit, new file
and OpenCode conversation restored**; hosted UI from S3 shows the session green on Home with no
failed call to it; overlay button and panel.

**Real image (2026-12-20):** `opencode-cloud-1`, built and deployed by the user on 2026-12-18
(2.2 GB), replaced the test image and its command channel. A session on it, driven with a test
login token: running after about 45 s (branch from `main` 24 s, OpenCode start 21 s); runs as
`agent` on its own branch with `node_modules` in place; `gh` reaches the repository; the project's AWS
profile resolves to the session role; Node 26, Playwright 1.65.0. The first `aws`
call took about a minute (lazy image loading). Free disk in the VM: 1.9 GB of 9.8 GB.

Not done or not tested:

- **Portal with a real login (2026-12-20), confirmed by the user:** login, session list, "New
  session", a model answer (OpenCode Go / OpenRouter keys in Parameter Store), Stop, and Start of
  a stopped session with its conversation back. Delete has not been used yet.
  Changes made on the way: the OpenCode UI polls its own address (`/api/project`, `/api/session`,
  `/api/session/active`, about 45 calls a minute per open tab), which reached the portal Lambda —
  the CloudFront function now answers those with 404 at the edge. Stop is remembered
  (`stoppedAt` in the sessions table): a stopped session shows "(stopped)" with a Start button
  and is left out of OpenCode's server list, because OpenCode connects to every listed session
  and would wake it again. A VM that stopped by itself after the idle time is not marked.
- **"+ New VM" instead of the prompt panel (2026-12-20, asked by the user):** OpenCode 2.6 draws
  its UI on a canvas and its plugins are compiled packs, so nothing can be added inside its
  new-session window. The overlay is now two small buttons ("Sessions", "+ New VM"); New VM
  creates the VM and writes a draft tab into OpenCode's stored window state (`….dat:tabs`,
  `lastActiveUrl`, Home selection), so OpenCode reloads into its own new-session window on the
  new VM, with its own model picker. Tested in a browser on the deployed site with a real VM and
  the portal calls mocked. The portal still accepts an optional first prompt; the pages no
  longer send one.
- **Sessions list in OpenCode, more data, sleep setting (2026-12-20, asked by the user):**
  - _List:_ one list component, shown as a panel over OpenCode ("Sessions") and on the page a
    login lands on (that page stays: the paused state must not load OpenCode). It refreshes
    every 5 s while on screen.
  - _Data without waking VMs:_ a request to a VM wakes it and counts as activity, so the list
    reads a second table (`StatusTable`) that each VM writes itself: once a minute, and when the
    agent starts or finishes. Record: state, last activity, commits on the branch, commits not
    pushed (`git ls-remote`), changed files, number of conversations and the latest title. The
    VMs share one role and get read/write on that table only — the sessions table holds the
    session passwords. A VM cannot report that it fell asleep; the portal shows a session
    without a report for 150 s as asleep.
  - _Sleep time:_ one setting per person ("Sleep after", 5 min – 4 h, default 15), stored in
    the status table and read by the VMs every minute. The wrapper counts from the last activity
    (agent working, or a request through the forwarder that is not GET/HEAD/OPTIONS) and answers
    `/ping` with `HealthyBusy` until then; AgentCore's own idle time is set to its minimum
    (60 s) and only follows. The browser's pause uses the same setting. No countdown (dropped by
    the user).
  - _Bug fixed:_ `/ping` reported the current time as `time_of_last_update` on every call. AWS's
    troubleshooting page says that restarts the idle count each time, so a session would run
    until the 8-hour maximum. It now reports when the status last changed.
  - _Measured on a separate test stack_ (`opencode-cloud-c-development`, test image):
    AgentCore keeps VMs ready for minutes before a session gets one (process start 08:11, session
    08:14), so the activity clock starts at session start, not process start. After the answer
    turned `Healthy` the VM's reports stopped 1–2 minutes later: the VM does stop by itself.
    Full cycle with the sleep time set to 3 minutes: a request at 08:37:53 moved the sleep to
    08:40:55 (`Healthy`), the last report came at 08:41:26; woken by a plain request in 26 s with
    its commit, untracked file and conversation back, and reporting again. The status record
    showed 1 commit, 1 not pushed, 1 changed file, 1 conversation with its title.
  - _Not tested:_ the portal's merged list and the settings call against real tables (they need
    a GitHub login; the pages were tested in a browser against a mocked portal), and the real
    image (`opencode-cloud-2`, to be built by the user).
- Hourly token renewal in a long-open tab and the pause after 15 minutes without input
  (written, not exercised).
- Cosmetic: OpenCode's Home also lists its own address as a locked entry.
- Test leftovers to remove when the plan is done: `.opencode-cloud/verify/`, stack
  `opencode-verify-development`, test images `opencode-verify-*` and
  `opencode-cloud-test-*` in the CDK assets repository, web archives under `opencode-cloud/` in
  the CDK assets bucket.

### Secrets (decided 2026-12-18)

Parameter Store instead of Secrets Manager (free): SecureString parameters
`/opencode-cloud/github-app-client-secret` and `/opencode-cloud/github-app-private-key`. Because
`ReadOnlyAccess` lets the agent role read every parameter, `DenyOpencodeCloudSecrets` in
`.claude/cloud/agent-policies.yaml` (and the sandbox inline policy) blocks `/opencode-cloud/*` —
never drop it. The policy stack must be deployed by an administrator before the parameters are
created. Provider keys that session VMs must read go under a different path.

## Build steps

1. Measure whether an open browser tab keeps listed sessions awake (decides the idle design).
2. `.opencode-cloud/opencode-cloud.yaml` — one template: AgentCore runtime (JWT authorizer,
   session storage), ports custom resource, execution role, portal Lambda, token Lambda, DynamoDB
   table, S3 bucket, CloudFront distribution and function. Parameters: repository, GitHub App id
   and client id, STS issuer, image address, agent policies, idle timeout.
3. `.opencode-cloud/Dockerfile`, the wrapper and the forwarder.
4. Sessions page, overlay script and the upload of the OpenCode UI bundle to S3.
5. `.opencode-cloud/README.md` — one-time setup (create the GitHub App, store its key and the
   provider keys in Parameter Store, enable IAM outbound identity federation, deploy), upgrade
   notes, how to move the setup to another project.
6. Deploy to development as stack `opencode-cloud-development` (allowed by the user as
   long as it stays on separate stacks) and run one real session end to end.
7. Delete `.opencode-cloud/verify/` and the stack `opencode-verify-development`.

## User steps (cannot be done by the agent)

- Done: GitHub App created and installed, its client secret and private key stored in Parameter
  Store, outbound identity federation enabled, the deny rule for `/opencode-cloud/*` deployed.
- Open: store the model provider keys in Parameter Store (path to be fixed in the build).
- Open: delete the test images `opencode-verify-1` and `-2` from the CDK assets repository (the
  agent role cannot delete images).

## Open points

- The open items at the end of the sixth round.
- Session storage is a preview feature and is reset when the runtime version changes — a deploy of
  a new image erases stopped sessions' saved state (pushed branches are unaffected); the README
  must say so.
- The agent role can write only to the CDK assets bucket, so the UI upload to the stack's own
  bucket needs another route (a custom resource in the stack, or the user).
- Cost estimate (4 sessions, 20 days a month, US prices): about $18 a month; not measured.
