---
title: Life of a session
description: How an OpenCode session starts, saves its work, sleeps when idle and wakes with its conversation, commits and files.
---

# Life of a session

What happens inside, step by step. How to use sessions is in [Working in sessions](../guide/sessions.md).

## Create

A session is created by `POST /api/sessions` with the repository entry's id, or by a task. The portal checks
that the person may use the entry ("who may use this entry") and can push to its repository,
invents a name, an id, an OpenCode password and a session secret, and calls the runtime's
`/invocations` with `action: init` using the person's own token. AgentCore answers with the
session's endpoint; the portal stores the session record (with the hash of the secret).

## Start in the VM

`wrapper.ts` does these steps in order: wait for session storage to be mounted → shallow clone of
the default branch → branch `opencode/<name>` → ask the token Lambda for the model keys → write
`~/.aws/config` if the repository has AWS access → start `opencode serve` → run the install
command in the background → write `init.json` to session storage → send the first prompt if
one came with the session.

## A session without a repository

It is chosen under "+ New VM", with a warning. The portal sends
no repository, so the VM starts in an empty folder on a local branch `opencode/<name>`, gets no
GitHub token and no AWS access. Its start commit is an empty commit with fixed author and dates,
the same in every VM: saving works as for a repository (a pack against the start commit), and a
woken session makes that commit again instead of fetching it. Its files therefore live only in
session storage, which deleting the session or a new runtime version erases.

## While awake

Every 5 seconds the wrapper asks OpenCode whether an agent is working. After
every turn and every 5 minutes it saves; once a minute and on every change it writes its
status record.

## Save

What is saved: OpenCode's SQLite database (a consistent backup) and the work that GitHub does not
have — the branch's commits and all uncommitted, non-ignored files as a snapshot commit —
packed as a thin pack against the start commit. For a small change that is a few hundred bytes.

## Sleep

The wrapper answers AgentCore's `/ping` with `HealthyBusy` while the agent works or
the last activity is younger than the owner's sleep time, then `Healthy`. AgentCore's own idle
time is set to its minimum (60 seconds) and only follows, so the VM stops a minute or two
later. The browser overlay leaves OpenCode after the same time without input, because
OpenCode's UI keeps a connection to every listed session and would keep them awake.

## Wake

Any request to the session's address starts a new VM with the same session storage.
The wrapper finds `init.json`, restores the database, fetches the start commit from GitHub
again, applies the pack, checks out the branch and the uncommitted files, starts OpenCode and
runs the install command again.

## Stop, start and delete

Stop ends the VM and marks the session, which keeps it out of
OpenCode's server list so nothing wakes it. Start removes the mark. Delete stops it and removes
its records.

## What survives

| Survives a sleep or stop                   | Does not                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------- |
| OpenCode conversations                     | Ignored files (`node_modules`, build output) — the install command runs again |
| The branch's commits                       | Other local branches                                                          |
| Uncommitted files that git does not ignore | The git index (staged versus unstaged)                                        |
|                                            | Running processes                                                             |

## Measured times

Measured with a 400 MB repository: a new session usable after about 70 seconds (clone 45 s,
OpenCode 11 s), `npm ci` done two minutes later; a woken session answering after about a
minute.
