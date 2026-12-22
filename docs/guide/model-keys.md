---
title: Model keys for OpenCode
description: Store shared and personal model provider keys, such as OPENROUTER_API_KEY, for your OpenCode sessions.
---

# Model keys

OpenCode needs a key of at least one model provider. A key is named like the environment
variable OpenCode reads, for example `OPENROUTER_API_KEY`, `OPENCODE_API_KEY`,
`ANTHROPIC_API_KEY` (capital letters, digits, underscores).

- **Shared** — Settings → Shared model keys. Every session gets them.
- **Personal** — Settings → You → My model keys. Only that person's sessions get them; a
  personal key replaces a shared key of the same name.

Values are stored as `SecureString` parameters and never shown again: only the names are
listed, and a key can be replaced or removed. A session reads its keys when it starts or wakes,
so a changed key reaches a running session after it has slept or been stopped and started.
