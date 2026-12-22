---
title: Working in sessions
description: Start, stop and delete OpenCode cloud sessions, set when they sleep, and know which of your work survives.
---

# Working in sessions

A session is one VM with one checkout of one repository. You see only your own sessions. Sessions of
different repositories run side by side.

## Start a session

**+ New VM** lists the repositories you may use, by the name an admin gave them. The new session gets
its own branch, `opencode/<session name>`, from the default branch, and OpenCode opens in its
new-session window, where you pick the model and write the prompt. The repository's install command
runs in the background; the session list shows "installing…" until it is done.

**No repository** starts a VM in an empty folder. Nothing is pushed anywhere, and its files are lost
when the session is deleted or the session image changes.

## The states

| State    | Meaning                                                       |
| -------- | ------------------------------------------------------------- |
| Starting | The VM starts, clones the repository and starts OpenCode      |
| Working  | An agent is running. You can close the tab                    |
| Ready    | Awake, no agent running; shows how long until it sleeps       |
| Asleep   | The VM is stopped. Opening the session wakes it               |
| Stopped  | You stopped it. Nothing wakes it until you press Start        |
| Failed   | It could not start; see [Troubleshooting](troubleshooting.md) |

The list can lag behind by a few seconds, and by up to 150 seconds when a session falls asleep.

## Sleep and wake

A session sleeps when nothing has happened for the time set in **Sleep after**: 5 minutes to 4 hours,
by default 15 minutes. It is one setting per person, in the sessions list and under **Settings → You**.
The agent working counts as activity, and so does a request that changes something, such as a prompt.
Running sessions pick up a change within a minute.

Opening a sleeping session wakes it, which takes up to about a minute, longer for large repositories.
A session can stay awake for at most 8 hours in one stretch.

## What survives a sleep or stop

| Survives                                   | Does not                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| OpenCode conversations                     | Ignored files (`node_modules`, build output): the install command runs again |
| The commits of the session's branch        | Other local branches                                                         |
| Uncommitted files that git does not ignore | What was staged and what was not                                             |
|                                            | Running processes                                                            |

> [!IMPORTANT]
> The saved state is erased after 14 idle days, and when an update brings a new session image. Push work
> that you want to keep.

## Stop, start and delete

- **Stop** ends the VM and keeps the session from being woken.
- **Start** puts it back.
- **Delete** removes the session. Branches you pushed stay on GitHub.

## Your own settings

**Settings → You** holds your sleep time, [your own model keys](model-keys.md) and, where a repository
needs one, [your own GitHub token](repositories.md#github-access-per-repository-mode-app).
