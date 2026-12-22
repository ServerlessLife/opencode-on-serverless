---
title: Architecture of OpenCode on Serverless
description: How a browser reaches an OpenCode session in an AgentCore microVM through CloudFront, with no Lambda in the request path.
---

# Architecture

The parts, how a request reaches a session, and where data is kept. Why it is built this way is in
[Design decisions](design-decisions.md).

## The parts

```
Browser ── CloudFront ─┬─ S3 (SiteBucket): OpenCode web UI + sessions page + overlay script
           + router    ├─ /auth/*, /api/*  → portal Lambda ── DynamoDB (settings, sessions, status)
           function    │                        └─ invokes the token Lambda for GitHub questions
                       └─ /s/<endpoint id>/* → that session's AgentCore endpoint (port 8081)
                             microVM: wrapper (8080) · forwarder (8081) · opencode serve (8090, local)
                               └─ token Lambda (Function URL, IAM auth + session secret)
                                    → GitHub token · model keys · AWS credentials of that session
```

| Part                    | Where                                                                                                                 | Does                                                                                                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CloudFront distribution | template `Distribution`                                                                                               | The one public address; three origins: site bucket, portal Lambda, session VMs                                                                                                        |
| Router function         | `template/router.ts` (CloudFront Function `RouterFunction`)                                                           | Sends `/s/<endpoint id>/…` to that session's VM, turns the sign-in cookie into a bearer token; answers OpenCode's polling of its own address at the edge                              |
| Site bucket             | `SiteBucket`                                                                                                          | OpenCode's web UI of the pinned version, `sessions.html`, `signin.html`, and the compiled pages `cloud.js`, `settings.js`, `style.js`, `signin.js`                                    |
| Portal Lambda           | `lambda/portal/index.ts`                                                                                              | Sign-in, session list, create/stop/start/delete, settings, model keys, tasks from workflows                                                                                           |
| Token Lambda            | `lambda/token/index.ts`                                                                                               | The only holder of GitHub credentials, model keys and AWS keys; answers a session with what belongs to it, and the portal's questions about GitHub                                    |
| AgentCore runtime       | `Runtime`                                                                                                             | One microVM per session from the session image; JWT authorizer; session storage                                                                                                       |
| Session image           | `image/`                                                                                                              | Ubuntu, git, `gh`, AWS CLI, Node, uv, Playwright's Chromium, OpenCode, the wrapper. No repository                                                                                     |
| Wrapper                 | `image/wrapper.ts`                                                                                                    | Starts a session, saves and restores its work, decides when the VM may sleep, reports status                                                                                          |
| Forwarder               | `image/front.ts`                                                                                                      | Accepts HTTP/2 from AgentCore, forwards to OpenCode over HTTP/1.1, passes WebSockets through                                                                                          |
| Tables                  | `SettingsTable`, `SessionsTable`, `StatusTable`                                                                       | See [Data](#data)                                                                                                                                                                     |
| Custom resources        | `TokenIssuer` (`lambda/setup/issuer.ts`), `Ports` (`lambda/setup/ports.ts`), `SiteDeploy` (`template/site-deploy.ts`) | Find or switch on the account's token issuer; set the runtime's session port after each runtime update and wait until the runtime is ready; copy the release into the stack's buckets |

## Sign-in

The AgentCore runtime accepts only requests that carry a token signed by the AWS account
itself (IAM outbound identity federation, `sts:GetWebIdentityToken`). That is what lets a
browser reach a VM without a Lambda in between.

1. `/auth/login` — mode `app` / `oauth`: redirect to GitHub; `/auth/callback` exchanges the code
   and reads the GitHub user name. Mode `token`: `signin.html` posts the pasted token to
   `/auth/token`, GitHub says whose it is, the token is stored.
2. The portal applies the access rule (asking the token Lambda where GitHub must answer).
3. It sets two cookies:
   - `oc_session` — `<login>.<expiry>.<HMAC>`, 12 hours. The HMAC key is the App's client
     secret (modes `app`, `oauth`) or a random key the portal creates once in the settings
     table (mode `token`).
   - `oc_jwt` — the account-signed token with the GitHub user name as a tag, 1 hour (the
     longest STS allows). `/auth/refresh` issues a new one from `oc_session`; the pages call it
     before it expires.

## A request to a session

`https://<address>/s/<endpoint id>/<path>`:

1. The router function reads `oc_jwt`, sets `Authorization: Bearer <token>`, moves OpenCode's
   own Basic credentials into the `auth_token` query parameter (AgentCore takes the
   Authorization header for itself), asks for HTTP/2 to the VM (except WebSocket handshakes)
   and sets the origin to `8081--<endpoint id>.runtime.bedrock-agentcore.<region>.on.aws`.
2. AgentCore checks the token against the account's issuer and audience and wakes the VM if it
   sleeps.
3. The forwarder passes the request to OpenCode, which checks the session's own password.

A session is therefore protected twice: AgentCore checks that the caller is signed in, OpenCode
checks the session's password, which only the session's owner receives from the portal.

## Data

| Table           | Key           | Holds                                                                                                                                              | Written by          |
| --------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `SettingsTable` | `id`          | Item `installation`: `{admins, accessRule, organisation, users, repositories[]}`; item `signing-key` (mode `token`)                                | Portal              |
| `SessionsTable` | `login`, `id` | Per session: name, repository, entry id, branch, endpoint id, OpenCode password, hash of the session secret, `stoppedAt`                           | Portal              |
| `StatusTable`   | `login`, `id` | Per session: state, last activity, install state, commits, unpushed commits, changed files, conversations; item `settings` per person (sleep time) | Session VMs, portal |

A repository entry in the settings: `{id, label, name, users[], defaultBranch, installCommand,
tasks, github?, aws: {method: none|role|broker|keys, region, profile, roleArn?, externalId?,
brokerUrl?, tokenHash?, hasKeys?}}`. `id` is made by the portal (12 hex digits) when an entry is
first saved and never changes; `label` is the name people see; `name` is the repository, which
can appear in several entries. Settings saved before entries existed have neither: the portal
and the token Lambda read such an entry with `id` and `label` equal to the repository.

The sessions list reads only the tables, never a VM: a request to a VM would wake it and count
as activity. A VM cannot report that it fell asleep, so a session without a report for 150
seconds is shown as asleep. While on screen the list is read again every second. The states shown:
Working (an agent runs), Ready (awake, no agent running; with "sleeps in N min", from the last
activity and sleep time the VM reported, up to a minute old), Asleep, Stopped, Starting, Failed.
Whether an agent runs is checked by the VM every 5 seconds, so Working and Ready can lag by that.

Parameter Store: the GitHub App's Client ID (`String`), client secret and private key, or the
shared token (`SecureString`), written at install; each person's GitHub token, shared and
personal model keys, and per repository entry under `AwsKeysPath/<entry id>` either an IAM
user's keys or a broker's token (`SecureString`, written by the portal, deleted when the entry
stops using them). The App's
values are not stack parameters, so an App can be set up or replaced without a stack update.
The token Lambda signs the App's JWT with the Client ID as issuer, which GitHub accepts in place
of the App ID.

## The pages

- `sessions.html` — where a sign-in lands: the session list. It must not load OpenCode, so that
  an idle browser tab can sit there without waking anything.
- `cloud.js` — the sessions page, and one bar shared by every screen, always at the right end
  of a title strip: "Serverless hosting" (so that none of it is taken for OpenCode's own), a
  status ("1 working ▾") that opens the short list of sessions, the tabs Sessions, Settings and
  OpenCode with the current one marked, and "+ New VM". Our pages copy OpenCode's frame (a grey
  strip, the screen in a panel below it); Settings opens over the sessions page
  (`/sessions.html#settings` opens it from elsewhere). Over OpenCode's UI the bar sits in the
  empty right end of its title strip. On a phone only the status shows; its sheet holds the
  tabs and "+ New VM". Loaded into OpenCode's `index.html` by one added script tag. Without
  a running session OpenCode would fall back to the installation's own address, where no
  OpenCode answers ("Can't reach OpenCode"): the OpenCode tab is then disabled, and OpenCode
  opened at `/` goes back to the sessions page.
- `settings.js` — Settings, loaded on demand: a full-window dialog under the shared bar, in OpenCode's settings style; leaving with unsaved changes asks first,
  with "You" for everyone and the repository and installation groups for admins.
- `style.js` — the look all pages share: OpenCode's fonts (served with its web UI), its colours in
  light and dark, buttons, rows and dialogs, which become bottom sheets on a phone. Light or dark as OpenCode is set: over OpenCode its own script marks `<html data-scheme>`;
  our pages read the same choice from OpenCode's browser storage (`followOpenCodeScheme`) and
  follow it, also when it changes in another tab.
- `signin.html` with `signin.js` — the token form of mode `token`.
- `serverless-logo-light.svg`, `serverless-logo-dark.svg`, `serverless-icon.svg` — the logo and the
  browser icon of our pages, copied by `package.sh` from `docs/public/`. OpenCode keeps its own icon.

The scripts are written in TypeScript (`web/cloud.ts`, `settings.ts`, `style.ts`, `signin.ts`); the
browser loads the compiled files under the `.js` names above.

OpenCode's web UI draws on a canvas and cannot be extended from inside, so the integration goes
through its browser storage: the tool writes the list of servers OpenCode shows on its Home
(`opencode.global.dat:server`) and, for "+ New VM", a draft tab in its stored window state
(`opencode.window.….dat:tabs`), so OpenCode reloads into its own new-session window on the new
VM with its own model picker. These are undocumented internals of OpenCode 2.6.x — the reason
the version is pinned.
