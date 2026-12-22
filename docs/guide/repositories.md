---
title: Repositories, people and settings
description: Sign in as the first admin, add repositories, and choose who may sign in and who may use each repository.
---

# Repositories, people and settings

Until an admin saves settings, only `FirstAdmin` can sign in. The first admin
opens the stack output `Address`, signs in, and opens **Settings**
(the Settings tab in the bar at the top of every screen, labelled "Serverless hosting"). It is laid out like
OpenCode's own settings: a menu on the left with **You** (sleep time, own model keys, own GitHub
token: everyone sees these, and they save at once) and, for admins only, **Repositories** (one
page per repository entry; everything on it applies only to sessions started with that entry) and
**Installation (everyone)** (who may sign in, admins, shared model keys). **Save** stores the
repository and installation pages together; "Back" asks before it drops unsaved changes there.
On a phone the menu and one page take turns.

## Repository entries

For each: a **name** (required, unique in the list, case ignored; up
to 80 characters), `owner/name`, **who may use this entry**, default branch, install script,
GitHub access (mode `app` only, see [below](#github-access-per-repository-mode-app)), AWS access, tasks switch. The same repository can
be added more than once, each time with its own name and settings — for example "Shop API"
with read-only AWS access for everyone and "Shop API: deploy" with more AWS rights for two
people. **Duplicate entry** copies an entry's settings (not its name and not stored keys or
broker tokens). New VM lists every entry by its name, and the session list shows the name of
the entry a session was started with.

## Who may use an entry

GitHub user names, separated by spaces or commas. Empty: everyone
who may use the repository. Admins always may. It is checked when a session starts and again
every time a session asks for GitHub or AWS credentials, so removing someone takes effect at
once for their running sessions too. A session refers to its entry by an id the portal
assigns, so renaming an entry keeps its sessions; removing an entry takes GitHub and AWS
access away from its sessions.

## What happens when a session starts

A session starts on a new branch
`opencode/<session name>` from the default branch; the install script (one command such as
`npm ci`, or a whole bash script of up to 16,000 characters, run with `bash -lc` in the
repository's folder) runs in the background when a session starts or wakes, and the sessions list shows
"installing…" or its failure. Saving refuses a repository the installation cannot reach
(mode `app`: the App is not installed on it, or for "each person's own GitHub token" your
stored token cannot see it; `token`: your token cannot see it; `oauth`: the shared token
cannot see it).

## GitHub access per repository (mode `app`)

_The GitHub App_ (default), or _each person's
own GitHub token_ for a repository the App cannot be installed on. For the latter, everyone
who works on it stores a fine-grained token (Contents and Pull requests: Read and write,
Actions and Deployments: Read) under Settings → You → **My GitHub token** (shown while such a
repository exists); its sessions
push with that token, as that person. The token must belong to the signed-in account; like
the model keys it is never shown again. Sign-in stays "Sign in with GitHub" through the App.
Such a repository does not let anyone in under the rule "everyone who can push": nobody has
stored a token before their first sign-in. People who work only on such repositories need
the rule "members of an organisation" or "only the users listed here", or must be admins.
If the App is removed from a repository that uses it, nobody can start a session there any
more; everything else keeps working.

## Who may sign in

- _Everyone who can push to one of the repositories_ (default) — GitHub decides.
- _Members of a GitHub organisation_ — name the organisation.
- _Only the users listed here_ — GitHub user names.

Admins can always sign in. Starting a session for a repository always also needs push access
to that repository, whatever the rule. The rule is checked at sign-in, so a person removed
from it keeps the page for up to 12 hours, but cannot start a session for a repository they
can no longer push to.

## Admins

GitHub user names. You cannot remove yourself.

## Shared model keys

See [Model keys](model-keys.md).

## When changes take effect

Settings take effect at once. A session that already exists keeps the default branch and
install command it started with; access rules and AWS access apply to it at once.
