---
title: AWS access for the coding agent
description: Give OpenCode sessions one-hour AWS credentials through a role, a broker or access keys, without a long-lived key in the session.
---

# AWS access for the coding agent

By default a session can do nothing in AWS. Two ways to give it access:

## Per repository entry, in any account

Settings → the repository entry → **AWS access**. Sessions of that entry get one-hour
credentials. The AWS CLI and SDKs in the session find them by themselves (default profile, plus
a named profile if you enter one under "Advanced" because the project's scripts use it), in the
region you enter. No key ever reaches a session: the token Lambda gets the credentials when the
session asks for them, after it has checked the session's entry and its user.

The **project account** is the AWS account the agent should work in: this installation's own
account or another one. Choose one of three methods; each shows numbered steps in Settings.

| Method                                               | Use it when                                                                                         | What you create in the project account   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **Role that trusts this installation** (recommended) | The project account may trust this installation's account (always true when it is the same account) | One role, from a link                    |
| **Broker in the project account**                    | The project account may not trust other accounts                                                    | One small Lambda and a role, from a link |
| **Access keys**                                      | You only have an IAM user's access keys                                                             | Nothing (or a role the user may assume)  |

The two links open the AWS console's "Quick create stack" page with the template of this
release (`agent-role.yaml`, `agent-broker.yaml`, uploaded next to the main template) and the
values filled in. **Sign in to the AWS console of the project account first**: the stack is
created in whatever account the browser is signed in to. With a build of your own (`deploy.sh`)
the templates are in your artifact bucket, so the console can open them only for someone who
may read that bucket; for another account, deploy the files `agent-role.yaml` or
`agent-broker.yaml` of the release yourself. On that page you choose what the agent may do:

| Parameter     | Default                                  | Meaning                                                                                                                     |
| ------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `PolicyArns`  | `arn:aws:iam::aws:policy/ReadOnlyAccess` | Managed policies of the agent's role, separated by commas (for example `PowerUserAccess`, or one of your own)               |
| `DenySecrets` | `true`                                   | `true`: the role may not read Parameter Store values, Secrets Manager values or DynamoDB items, whatever the policies allow |

### Role that trusts this installation

1. In Settings, choose the method and click **Create role in AWS** (signed in to the project
   account). The stack is named `opencode-agent-<entry name>`, and so is the role, which is the
   name the installation may assume (`AgentRolePattern`, default `opencode-agent-*`). Create
   the stack.
2. Copy the role ARN from the stack's **Outputs** tab into Settings, enter the region, save.

Already have a role? Its trust policy must allow `sts:AssumeRole` to the installation's role
(Settings shows its ARN), and its name must match `AgentRolePattern`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "AWS": "<the installation's role ARN shown in Settings>" },
      "Action": "sts:AssumeRole"
    }
  ]
}
```

**External id** (under "Advanced", optional). Leave it empty when you run both accounts. It
matters only when the project account belongs to someone else who sets up roles for several
outside parties: they put an id they agreed with you into the role's trust policy
(`"Condition": {"StringEquals": {"sts:ExternalId": "<id>"}}`, or the template's `ExternalId`
parameter), and you enter the same id in Settings. It is not a secret. When the role's trust
policy has an external id, Settings must have exactly the same one, or AWS refuses the role
(`AccessDenied` in the token Lambda's log).

### Broker in the project account

For an account whose rules do not allow roles that trust other accounts. A small Lambda in the
project account (the broker) assumes a role there and hands one-hour credentials to this
installation, which proves itself with a secret token. One broker serves one repository entry.

1. In Settings, choose the method. Settings makes a new random token and shows its
   fingerprint (the token's SHA-256); the token itself is stored, encrypted, only when you
   save.
2. Click **Create broker in AWS** (signed in to the project account). The link passes only the
   fingerprint (`TokenHash`), never the token. Create the stack (`opencode-broker-<entry name>`).
3. Copy `BrokerUrl` from the stack's **Outputs** tab into Settings, enter the region, save.

The broker's URL is public, but it answers only a request that carries the token; it compares
fingerprints, so the token is not stored in the project account either. **Replace token…**
makes a new token: then update the broker stack's `TokenHash` parameter with the new
fingerprint (CloudFormation → the stack → Update → use current template) and save Settings.
Until both are done, sessions of that entry get no AWS credentials. To stop all access at once,
delete the broker stack.

### Access keys

1. Enter the access key id and secret access key of an IAM user. They are stored encrypted
   (Parameter Store `SecureString`), used only by the token Lambda and never shown again or
   sent to a session; leave the two fields empty later to keep them.
2. **Role ARN (optional).** Empty: sessions get temporary credentials of the user itself
   (`sts:GetSessionToken`), with the user's permissions. Set: the keys are used only to assume
   that role (the user needs `sts:AssumeRole` on it, and the role must trust the user), and
   sessions get the role's permissions. With a role, the user's keys can be limited to that one
   permission.

Changing an entry's method deletes the stored keys or broker token it no longer uses.

## In the installation's own account, for all sessions

`SessionPolicyArns` attaches managed policies to the role of all session VMs. Simple, but every
session of every repository gets the same rights.

## What the agent can and cannot see

The agent can read the short-lived credentials its own session gets — it runs the same commands
a person would. It cannot reach long-lived keys, other repositories' roles, or the model keys
and GitHub tokens of other people.
