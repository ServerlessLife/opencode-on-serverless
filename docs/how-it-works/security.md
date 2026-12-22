---
title: Security model
description: How sessions prove who they are, what credentials they may get, what is protected against, and the known gaps.
---

# Security model

The coding agent runs shell commands as the same user as everything else in its VM, so whatever the
VM holds, the agent can read. The design therefore gives a VM only what its own session needs: a GitHub token, one-hour AWS
credentials, and the model keys of its owner and the shared ones. Stored credentials, such as the
GitHub App key and AWS keys, never enter it.

| Threat                                                                                | What prevents it                                                                                                                          |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A stranger opens a session                                                            | AgentCore refuses requests without the account-signed token; OpenCode also needs the session's password                                   |
| One person opens another person's session                                             | Passwords and endpoint ids are handed out by the portal to the owner only                                                                 |
| The agent reads the GitHub App key, AWS keys, or other people's tokens and model keys | They never enter a VM; the VM role is denied `ssm:*` on every secret path regardless of other policies                                    |
| A session asks for another session's or repository's credentials                      | The session secret; the repository is taken from the session record                                                                       |
| An admin of the tool points it at an arbitrary AWS role                               | The token Lambda may assume only roles matching `AgentRolePattern`, and only roles that trust its role                                    |
| Someone calls a broker's public URL                                                   | Without the entry's token it answers 401; the token is stored only encrypted in the installation, the broker holds its hash               |
| A person uses an entry meant for others (e.g. more AWS rights)                        | "Who may use this entry", checked at start and on every credential request of the session                                                 |
| A forged sign-in cookie                                                               | HMAC over login and expiry                                                                                                                |
| A forged or replayed workflow token                                                   | Signature against GitHub's published keys, issuer, expiry, and audience = this installation's address                                     |
| A workflow in an unrelated repository starts tasks                                    | The token's repository must have an entry in Settings with the tasks switch on, and its actor needs the same rights as for an own session |
| Direct calls to the Lambda URLs                                                       | Both URLs use IAM auth: the portal's only CloudFront may call (origin access control), the token Lambda's only the VM role                |

Known gaps, accepted so far:

- The VMs share write access to the status table, so a VM could overwrite another session's
  status record or a person's sleep setting. It is display data, not a credential.
- The agent can read the credentials of its own session; that is inherent. In mode `app` its GitHub
  token lasts one hour and works for one repository. In the modes `token` and `oauth`, and for a
  repository set to personal tokens, the session gets the **stored token itself**, which is valid for
  as long and for as many repositories as it was created for. Model keys are the real keys, too.
- A person removed from the access rule keeps the pages until their 12-hour cookie expires.
- No limits: everyone the rule admits can keep any number of VMs awake.

## What a session may get, and how it proves itself

All session VMs share one IAM role, so the role says nothing about which session is calling.
The portal therefore gives each session a random secret in `init` and stores only its SHA-256
hash. A VM calls the token Lambda's Function URL (signed with the VM role) with its user,
session id, secret and one of:

| `want`   | Answer                                                                                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `github` | A GitHub token for the session's repository: the App's 1-hour installation token limited to that repository, the owner's stored token (mode `token`, or mode `app` for a repository set to personal tokens), or the shared token |
| `env`    | The shared model keys overlaid with the owner's own                                                                                                                                                                              |
| `aws`    | One-hour credentials for the session's repository entry, in the AWS CLI's `credential_process` format (see below)                                                                                                                |

The repository entry comes from the session's record (`entry`, the entry's id; older sessions
have only `repository`, which was the id of an entry before entries had their own), never from
the caller, and so does how it
reaches GitHub: in mode `app` a repository may be set to personal tokens in Settings, and the
token Lambda reads that setting. The portal's own questions (may this person push, can the
installation reach a repository being added) carry the setting, because a repository being
added is not saved yet. git and `gh` in the VM
get their token through a credential helper that makes this call; the AWS CLI through
`credential_process`. On every call the token Lambda looks the entry up in the current settings
and checks that it still names the session's repository and that the session's owner may still
use it (admins always may); otherwise it refuses.

How the token Lambda gets the `aws` credentials, by the entry's method:

| Method   | Call                                                                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `role`   | `sts:AssumeRole` on the entry's role with the token Lambda's own role (allowed only for `AgentRolePattern`), with `ExternalId` only if one is set                           |
| `keys`   | With the IAM user's keys from Parameter Store: `sts:AssumeRole` on the entry's role if one is set, otherwise `sts:GetSessionToken` (the user's own permissions, one hour)   |
| `broker` | `POST` to the broker's Function URL with the entry's token from Parameter Store as a bearer token and `{session: "opencode-<user>"}`; the broker answers in the same format |

**The broker** (`project-account/agent-broker.yaml`, code `project-account/broker.ts`, written
inline into that template) is for a project account that may not trust other accounts. Its
stack holds a Lambda with a public Function URL (`AuthType NONE`), a role for the Lambda, and the
agent's role, which trusts only the Lambda's role. It knows only the SHA-256 of the token
(`TokenHash`), compares the digest of what it is sent in constant time, and assumes the role
for one hour; the role and duration come from its environment, never from the request. Settings
makes the token in the browser (32 random bytes), passes only the hash in the quick-create link,
and sends the token to the portal on save; the portal stores it as a `SecureString` and keeps
only the hash in the settings. One broker serves one entry, so revoking it is deleting its
stack. **The role template** (`project-account/agent-role.yaml`) holds only the agent's role,
trusting the installation's role (token Lambda), with an optional external id. Both templates
take `PolicyArns` (default `ReadOnlyAccess`) and `DenySecrets` (default on: denies reading
Parameter Store and Secrets Manager values and DynamoDB items), and `package.sh` puts them in
the release folder, where Settings links to them (`TEMPLATES_URL` of the portal).

The portal invokes the token Lambda directly with `action: permission | member | reach` to ask
what a GitHub user may do. That keeps every GitHub credential in one place.
