---
title: Start OpenCode tasks from GitHub Actions
description: Start an OpenCode session from a GitHub Actions workflow and let the agent work on a prompt, with no secret stored in GitHub.
---

# Tasks from GitHub Actions

A workflow can start a session that begins working on a prompt, for the workflow's own
repository. Nothing is stored in GitHub: the run's identity token (OpenID Connect) is the
credential, made out to your installation only.

1. An admin ticks **GitHub Actions workflows of this repository may start tasks** for a
   repository entry in Settings (off by default).
2. Add a workflow:

   ```yaml
   name: OpenCode task
   on:
     workflow_dispatch:
       inputs:
         prompt: { description: What the agent should do, required: true }
   permissions:
     id-token: write
   jobs:
     task:
       runs-on: ubuntu-latest
       steps:
         - uses: ServerlessLife/opencode-on-serverless/.github/actions/start-task@v1
           with:
             url: https://<address of the installation>
             prompt: ${{ inputs.prompt }}
             model: openrouter/<vendor>/<model> # optional
             entry: Shop API # optional, see below
   ```

| Input    | Required | Meaning                                                                                                                   |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `url`    | yes      | The installation's address (stack output `Address`)                                                                       |
| `prompt` | yes      | What the agent should do, up to 100,000 characters                                                                        |
| `model`  | no       | `<provider>/<model>` as OpenCode names it; empty = OpenCode's default                                                     |
| `entry`  | no       | The name of the repository entry (Settings), case ignored; needed only when several entries of the repository allow tasks |

Outputs: `name` (session name), `branch`, `url` (where the starter finds the session).

How it behaves:

- The task uses the entry of the workflow's repository that allows tasks. When several do, the
  workflow must name one with `entry`; otherwise it is refused with the names to choose from.
  The entry's "who may use this entry" list applies to the person who started the run.
- The session belongs to the person who started the run. They need what a session of their own
  needs: the access rule lets them in and they can push to the repository. In mode `token` they
  must have signed in once, because the session uses their stored GitHub token. A run nobody
  stands behind (a bot) is refused.
- It shows up in that person's session list like any other; they can open it, watch and go on.
- The workflow does not wait. The agent works in its VM, which goes to sleep when idle. What
  comes back comes through GitHub, so say so in the prompt ("push the branch and open a pull
  request").
- A prompt built from text other people write (an issue, a comment) lets them instruct an agent
  that has the starter's rights. Start tasks only from triggers trusted people can fire.
- Pull requests from forks get no identity token, so they cannot start tasks.
- Without the action: `POST <address>/api/tasks` with the token in the header `x-github-token`
  (audience: the address), the body's SHA-256 in `x-amz-content-sha256`, and a JSON body
  `{"prompt": "...", "model": "...", "entry": "..."}`.
