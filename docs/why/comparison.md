---
title: Compared with a laptop, server or hosted agent
description: How OpenCode on Serverless compares with running a coding agent on your computer, on an always-on server, or in a hosted cloud service.
---

# Compared with the alternatives

|                                   | OpenCode on Serverless                    | OpenCode on your computer  | OpenCode on an always-on server | A hosted agent service          |
| --------------------------------- | ----------------------------------------- | -------------------------- | ------------------------------- | ------------------------------- |
| Goes on when the laptop is closed | Yes                                       | No                         | Yes                             | Usually                         |
| Isolation between sessions        | One microVM each                          | None, unless you add it    | None, unless you add it         | Depends on the service          |
| Where your code runs              | Your AWS account                          | Your computer              | Your server                     | The provider's infrastructure   |
| Choice of model provider          | Any that OpenCode supports                | Any that OpenCode supports | Any that OpenCode supports      | Often the provider's own models |
| Cost while nothing runs           | Nothing for sessions                      | Nothing                    | The server                      | Often a subscription            |
| What you look after               | One CloudFormation stack                  | Nothing extra              | Operating system, access, disk  | Nothing                         |
| Time until a session is ready     | About a minute, more for big repositories | At once                    | At once                         | Depends on the service          |

## Choose something else when

- **You work alone, with one task at a time, at your desk.** OpenCode on your computer starts at
  once and needs no AWS account.
- **You need sessions that answer in a second.** A new or woken session clones the repository and
  runs its install command again. [Measured times](../how-it-works/session-life.md#measured-times).
- **You do not want to run anything in AWS.** A hosted service is less work.

Technical alternatives that were considered while building this tool, such as Lambda microVMs or
one shared OpenCode server, are in [Design decisions](../how-it-works/design-decisions.md).
