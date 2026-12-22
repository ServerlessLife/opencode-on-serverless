---
title: Troubleshooting
description: Causes and fixes for common problems with sign-in, sessions, model keys, deploys and GitHub Actions tasks.
---

# Troubleshooting

| What you see                                                   | Cause and fix                                                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| "No access" after signing in                                   | The access rule does not include you, or no settings are saved yet and you are not the first admin           |
| "GitHub is not set up yet" at sign-in                          | The App's Client ID or client secret is not in Parameter Store under the name it lists; store it, then retry |
| GitHub shows a redirect or callback error at sign-in           | The App's callback URL is not the stack output `GitHubCallbackUrl`                                           |
| Settings: "the GitHub App is not installed on this repository" | Install the App on the repository (mode `app`)                                                               |
| "cannot push to …" when starting a session                     | Your GitHub account (or token) has no push access to that repository                                         |
| "GitHub no longer accepts your token"                          | Mode `token`: the token expired or was revoked; sign in again with a new one                                 |
| The model does not answer                                      | No model key stored, or its name is not what OpenCode expects; restart the session after storing one         |
| Sessions list shows "install failed (1)"                       | The repository's install command failed; its output is in `/tmp/opencode-cloud-install.log` in the session   |
| An old session no longer opens after an update                 | Its saved state went with the runtime version; delete it                                                     |
| A session took minutes to become usable                        | Large repository: every new session clones it. The first use of a large tool in a fresh VM is slow too       |
| Deploy fails on the runtime with "An internal error occurred"  | Repeat the deploy. If it persists: the image's container must keep running without any session               |
| Task from a workflow: 401                                      | The job lacks `permissions: id-token: write`, or `url` is not the installation's exact address               |
| Task from a workflow: 403 "may not start tasks"                | The switch is off for that repository, or the repository is not in Settings                                  |

Logs: CloudWatch log groups of the portal and token Lambdas (one line per request, no secrets),
and the runtime's log group for the session VMs (the wrapper logs each step as JSON).
