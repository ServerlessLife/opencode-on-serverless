---
title: GitHub access for OpenCode sessions
description: Choose how people sign in and how sessions reach GitHub, with a GitHub App, personal fine-grained tokens, or an OAuth App.
---

# GitHub access

`GitHubMode` decides how people sign in and with which GitHub identity a session works. Choose
once at install; changing it later is a stack update.

| Mode    | People sign in with                        | A session's GitHub token                         | Pushes appear as    | Set up before install               |
| ------- | ------------------------------------------ | ------------------------------------------------ | ------------------- | ----------------------------------- |
| `app`   | "Sign in with GitHub" through a GitHub App | 1-hour installation token for its own repository | the App             | A GitHub App, two secrets           |
| `token` | Their own fine-grained token, pasted once  | That person's stored token                       | the person          | Nothing                             |
| `oauth` | "Sign in with GitHub" through an OAuth App | One shared token                                 | the token's account | An OAuth App, one secret, one token |

Recommendation: `token` to try it out or for one person; `app` for a team (no personal tokens,
tokens limited to one repository and one hour); `oauth` only where an organisation allows OAuth
Apps but not GitHub Apps.

## Mode `app`

The installer (`npx opencode-on-serverless`) can create the App and store its secrets for you.
By hand:

1. GitHub → Settings → Developer settings → **GitHub Apps → New GitHub App** (for a team: in
   the organisation's settings).
   - Homepage URL: anything.
   - Callback URL: a placeholder for now, e.g. `https://example.com/auth/callback`.
   - Webhook: switch **Active** off.
   - Repository permissions: **Contents: Read and write**, **Pull requests: Read and write**,
     **Actions: Read**, **Deployments: Read** (Metadata: Read is added by GitHub). Actions and
     Deployments let coding agents in sessions check workflow runs and deployments with `gh`.
     For an App that already exists, add these two permissions in its settings; the
     installation's owner must then approve the change on GitHub.
   - Organisation permissions: **Members: Read**, only if you will use the access rule
     "members of an organisation".
2. Note the **Client ID** (the App ID is not needed).
3. **Generate a client secret** and **generate a private key** (a `.pem` file downloads).
4. **Install the App** on every repository the sessions will work on (App page → Install App).
5. Store the Client ID and both secrets in Parameter Store, in the stack's region. The names
   are the defaults of the parameters `ClientIdParameter`, `ClientSecretParameter` and
   `PrivateKeyParameter`:

   ```bash
   aws ssm put-parameter --type String --name /opencode-cloud/github-app-client-id --value '<Client ID>'
   ```

   ```bash
   aws ssm put-parameter --type SecureString --name /opencode-cloud/github-app-client-secret --value '<client secret>'
   ```

   ```bash
   aws ssm put-parameter --type SecureString --name /opencode-cloud/github-app-private-key --value "$(cat <downloaded file>.pem)"
   ```

6. Install the stack with `GitHubMode=app`.
7. **After the install:** set the stack output `GitHubCallbackUrl` as the App's callback URL
   (GitHub has no way to do that for you).

The Lambdas read these three values from Parameter Store, not from the stack: steps 1–5 may
also come after the install (until then "Sign in with GitHub" says what is missing), and
replacing the App later means overwriting the parameters, without a stack update. A Lambda
that already read them keeps the old values until it is restarted (within minutes to hours;
publishing any change to the functions restarts them at once).

## Mode `token`

Nothing to set up. After the install, each person opens the address, lands on the sign-in page
and pastes a **fine-grained personal access token**
(GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens):

- Repository access: the repositories they will work on.
- Repository permissions: **Contents: Read and write**, **Pull requests: Read and write**,
  **Actions: Read**, **Deployments: Read**.

The portal asks GitHub whose token it is, stores it encrypted under
`UserTokenPath/<GitHub user>` and uses it for that person's sessions and for the access checks.
It is never shown again; signing in again replaces it. When GitHub stops accepting it (expired,
revoked), the person is asked to sign in again.

Limit of this mode: the access rule "members of an organisation" only works for people whose
token can see the organisation's members.

## Mode `oauth`

1. GitHub → Settings → Developer settings → **OAuth Apps → New OAuth App**. Callback URL: a
   placeholder for now. Note the **Client ID**, generate a **client secret**.
2. Create a GitHub token for the account all sessions will push as (a fine-grained token with
   the permissions listed under `token`, for all repositories of the installation).
3. Store the Client ID, and both secrets as `SecureString`:

   ```bash
   aws ssm put-parameter --type String --name /opencode-cloud/github-app-client-id --value '<Client ID>'
   ```

   ```bash
   aws ssm put-parameter --type SecureString --name /opencode-cloud/github-app-client-secret --value '<client secret>'
   ```

   ```bash
   aws ssm put-parameter --type SecureString --name /opencode-cloud/github-token --value '<token>'
   ```

4. Install with `GitHubMode=oauth`.
5. After the install, set the output `GitHubCallbackUrl` as the OAuth App's callback URL.

## Keeping the secrets from coding agents

Whoever can read `/opencode-cloud/*` in Parameter Store can act as the GitHub App. If coding
agents work in the same AWS account with broad read rights (for example `ReadOnlyAccess`),
deny them that path explicitly:

```yaml
- Effect: Deny
  Action: ssm:GetParameter*
  Resource: arn:aws:ssm:*:*:parameter/opencode-cloud/*
```

The session VMs of this tool are already denied all secret paths by the stack.

What a session does get is its own GitHub token. In mode `app` that token lasts one hour and works for
one repository; in the modes `token` and `oauth` it is the stored token itself, so create that token
with few repositories and a short expiry. See [Security model](../how-it-works/security.md).
