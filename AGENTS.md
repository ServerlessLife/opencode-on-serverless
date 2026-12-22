# Coding Agent Rules (opencode-on-serverless)

Read first: `README.md`, `docs/how-it-works/architecture.md`, and `docs/internal/HANDOVER.md` (where the work
stands).

---

## What this project is

A public tool that runs OpenCode sessions in the cloud, each in its own Amazon Bedrock AgentCore
Runtime microVM, installed with one CloudFormation template. The main objective is a **simple
solution**: when two designs work, take the one with fewer parts.

Standing decisions — do not change them without asking:

- **Everything serverless.** Nothing billed while no session runs.
- **No always-billed Lambda in the request path** of a running session (no streaming or proxy
  Lambda between the browser and a VM).
- **Plain CloudFormation**, one template, no CDK.
- **All code is TypeScript.** No Python unless really needed. No bundler and no framework. Node
  24+ runs `.ts` files directly, so only what Node cannot run from source is compiled (see
  [TypeScript](#typescript)).
- **Parameter Store `SecureString`, not Secrets Manager** (it is free).
- **OpenCode runs unchanged** inside each session VM; its own web UI is hosted statically.
- **No project-specific code**: no repository, account id or company name baked into code or
  defaults. Project values live in `config.env` and the Settings page.

---

## Structure

- `opencode-cloud.yaml` — the template's source (`scripts/build-template.ts` writes the
  deployable template, with the release written in; `deploy.sh` and `release.sh` run it)
- `template/` — code that is written into the template: `site-deploy.ts`, `router.ts`
- `lambda/portal/`, `lambda/token/` — the two Lambdas (one file each); `lambda/setup/` — the
  custom resources `TokenIssuer` and `Ports`
- `image/` — session image: Dockerfile, wrapper, forwarder, helpers
- `web/` — sessions page, overlay script, dialogs, sign-in form
- `cli/` — installer (`npx opencode-on-serverless`); `.github/actions/start-task/` — GitHub Action
- `cicd/` — roles for the deploy workflow; `.github/workflows/` — CI (checks, then deploy), release, OpenCode update, task
- `claude-vm/` — developing this project in Claude Code cloud sessions: credential broker,
  setup script, SessionStart hook (registered in `.claude/settings.json`)
- `tests/` — local tests
- `docs/` — documentation and, built from it with VitePress, the website www.oc-serverless.com:
  `why/` (purpose), `guide/` (how to use), `how-it-works/`, `contributing/`; `.vitepress/` (site
  configuration and theme), `public/` (logo, images). `docs/internal/` — work notes, not on the
  website, to be removed later
- `build-image.sh`, `package.sh`, `deploy.sh`, `release.sh` — scripts; `scripts/fetch-ui.ts`,
  `scripts/build-template.ts`, `scripts/web-manifest.ts`, `scripts/releases.ts` — their helpers
- `package.json`, `tsconfig.json`, `tsconfig.build.json` — type check, build, tests
- `.oxlintrc.json`, `.oxfmtrc.json`, `.githooks/pre-commit` — lint, format, and the check before
  a commit

---

## TypeScript

- **What runs from source** (Node 24+ strips the types, no build): the session image's scripts
  (`image/*.ts`), the GitHub Action (`.github/actions/start-task/start-task.ts`), the tests (`tests/*.ts`) and the
  helper scripts (`scripts/*.ts`).
- **What is compiled**: `npm run build` (`tsc -p tsconfig.build.json`) writes to `dist/` only
  what Node cannot run from source — the Lambdas (`dist/lambda/<name>`, zipped with a
  `{"type":"module"}` `package.json`), the browser pages (`dist/web/*.js`) and the installer
  (`cli/`, because Node does not strip types inside `node_modules`). `package.sh` runs that
  build. `dist/` is never committed.
- **The two files in `template/`** are transpiled by `scripts/build-template.ts`, which puts them in
  place of the `#include <file>.ts` lines of `opencode-cloud.yaml`. `site-deploy.ts` must stay
  under 4096 characters of output (the build checks it).
- **Only erasable syntax** (`erasableSyntaxOnly`): no enums, namespaces or parameter properties.
- `type`, never `interface`. No `any`.
- Relative imports carry the `.ts` extension (the build rewrites it to `.js`).
- `strict` and `noUncheckedIndexedAccess` are on; do not loosen `tsconfig.json`.

---

## Before Starting Work

- **Always critically evaluate** every request before implementing: check whether an existing
  solution already covers it, and propose a better path if one exists — even if the request is
  clear.
- **Ask when in doubt.** If the request is redundant or worse than what exists, warn the user
  and ask for confirmation before changing anything.
- A design question that is the user's to decide is asked, not assumed.

---

## Git Safety

- **Never** stage, commit, or discard changes unless explicitly requested. Leave the user's
  staged and unstaged changes exactly as they are.
- **Never** commit secrets, tokens, credentials, private keys, or a `config.env` with someone's
  real secrets.

---

## Deploying and AWS

- **NEVER** deploy (`deploy.sh`, `aws cloudformation deploy`, the installer) without explicit
  user permission. A standing permission for a named test stack covers that stack only.
- **Never update a stack that people are using without asking**: a new image or runtime change
  resets its sessions.
- Test on a **separate stack** (own `STACK_NAME`, `NAME_PREFIX`, `RUNTIME_NAME`, own Parameter
  Store paths, via `CONFIG=<file>`).
- **Everything goes in the template** — never configure a resource with the AWS CLI. A custom
  resource only where CloudFormation cannot do it (the runtime's session port, the account's
  token issuer, copying the release). The template that is deployed is the one `deploy.sh` or
  `release.sh` builds, never `opencode-cloud.yaml` as it is in the repository.
- A successful exit code does **not** prove a deploy applied the change — check the stack's
  status and, when it matters, the resource itself.
- **Never test with a real person's sign-in or secrets.** Tests use a test stack whose secrets
  are made up for the test.
- A test image that accepts shell commands must **never** be deployed to a real installation.

---

## Security rules of the design

These are what the tool promises its users. A change that breaks one is a bug.

- **No long-lived secret ever enters a session VM** — not the GitHub App key, stored GitHub
  tokens, model keys of other people, or AWS keys. The agent in the VM can read everything the
  VM holds.
- The **session role is explicitly denied `ssm:*`** on every secret path. A new secret path
  gets a deny in the same change.
- A VM gets credentials only from the **token Lambda**, after proving its session with the
  session secret; what it gets is decided from the **session's record**, never from what the
  caller says.
- **Only the token Lambda holds GitHub credentials.** The portal asks it; it does not read them.
- **Values of keys and tokens are never returned** by any route and never logged.
- **Least privilege** in every IAM policy of the template; no `*` resource where an ARN works.
- Everything from a browser, a workflow or a VM is **validated** before use (`matches()`,
  `settingsError()`); a missing value is invalid.

---

## Errors and configuration

- **Never** hide errors: no `.catch(() => undefined)`, no `catch` that logs without re-`throw`.
  The two deliberate exceptions are background work in the VM that must not kill the session
  (`save()`, `report()`): they record the failure in the session's status and log it.
- **Never** fall back on a missing environment variable in the Lambdas — throw at start, so a
  bad configuration shows in the logs instead of running with wrong data.

---

## Code Quality

- **Top priority:** clean, well-organized, readable, maintainable code — and little of it.
- Comments in English, only where they add real value: non-obvious logic, a platform limit
  being worked around, a decision. No noise comments.
- No new dependency without a strong reason. The Lambdas use only the AWS SDK that the Lambda
  runtime provides; the VM scripts and the installer only Node's standard library. What
  `package.json` lists (TypeScript, type packages, the AWS SDK clients) is for development
  only: nothing of it is shipped.
- Keep the places that describe the same thing in step: the template's parameters,
  `deploy.sh` / `config.example.env`, the deploy workflow's list of settings, and `cli/install.ts`.

---

## After Finishing Work

- Run `npm run typecheck` (`tsc --noEmit`, covers all code), `npm run build` and the local
  tests: `npm test` (read the output — they print results, they do not assert).
- Run `npm run lint` (oxlint) and `npm run format` (oxfmt, rewrites the files). The pre-commit
  hook in `.githooks/` and the CI workflow refuse code that fails `npm run lint` or
  `npm run format:check`.
- For changes to `web/`, check the behavior in a real browser (Playwright against a stand-in
  portal is enough) and look at the console for uncaught errors.
- For changes to `image/` or the template, deploy to a test stack and exercise a real session
  before reporting done; say plainly what was not tested.
- **Update the documentation in the same change**: `docs/guide/` for anything a user
  sets or does, `docs/how-it-works/` for how it works, `docs/why/status.md` for what is tested, and
  `docs/internal/HANDOVER.md` for what is now done or open. A new page also goes into the sidebar in
  `docs/.vitepress/config.ts` (the build fails otherwise); run `npm run docs:build`, which also
  finds dead links.

---

## OpenCode version

- `OPENCODE_VERSION` pins the server in the image and the web UI together; never let them
  differ.
- The pages depend on undocumented OpenCode internals (listed in `docs/contributing/development.md`). Check
  them after every version change, and check OpenCode's HTTP API in `/openapi.json` of a running
  server rather than from memory.

---

## Documentation and communication

- **Always respond in English**; English for code, comments, identifiers and documentation.
- Keep responses clear, concise and well-structured.
- Write "OpenCode" as one word with a capital O and C. The name is a trademark of Anomaly: keep the
  notes that this project is not a fork and not affiliated.
- The logo is the user's (`docs/public/serverless-logo-*.svg`, used by the website, the README and, copied
  by `package.sh`, the tool's pages). Do not redraw it.
- Documentation states what was verified and what was not; never present an untested path as
  working.
