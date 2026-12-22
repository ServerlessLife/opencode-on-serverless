# Local tests

They run the real Lambda handlers (`lambda/portal`, `lambda/token`) and the action script on your
machine, with in-memory stand-ins for DynamoDB, Parameter Store, STS, AgentCore and GitHub. No
AWS account and no network are needed.

```bash
npm ci
```

```bash
npm test
```

| Script                   | What it exercises                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `portal-app.ts`          | Portal alone, `app` mode: first admin, access rules, settings, repository choice                                                                                                 |
| `token-app.ts`           | Token Lambda alone, `app` mode, against a stand-in GitHub App: the App's JWT (Client ID as issuer), a repository the App was removed from, repositories with people's own tokens |
| `portal-token-oauth.ts`  | Portal and token Lambda wired together; argument `token` or `oauth`: sign-in, rules, session proof, model keys, AWS access (role, keys, broker), repository entries              |
| `tasks.ts`               | `POST /api/tasks` with tokens signed by a stand-in GitHub Actions; argument `token` or `oauth`; entries named by tasks                                                           |
| `broker.ts`              | The broker Lambda of a project account (`project-account/broker.ts`): bearer token, role and session name                                                                        |
| `release.ts`             | Portal of a release: `/api/version` and an admin's switch to another release, against stand-ins for the release bucket and CloudFormation                                        |
| `action.ts`              | `.github/actions/start-task/start-task.ts` against a stand-in token service and portal                                                                                           |
| `hook.ts`, `sts-stub.ts` | Replace the AWS STS client for the scripts above                                                                                                                                 |

Node 24 or newer runs the scripts and the Lambdas from source (no build), and `npm run typecheck` checks their types with the rest of
the project. The Lambdas are loaded by address at run time, so the scripts describe the
handlers and their answers with small types of their own.

These are **not assertion tests yet**: each prints one line per case (`label  result`) and the
result is read by a person. A script that throws fails; a wrong answer does not. Turning the
lines into assertions is listed in `docs/internal/HANDOVER.md`.

`tasks.ts` cannot run in `app` mode; `portal-app.ts` covers the portal in that mode with the
token Lambda replaced by a stand-in, and `token-app.ts` the token Lambda with a key it generates.
