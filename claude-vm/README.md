# Claude VM

How to develop this project in Claude Code cloud sessions (claude.ai/code, VMs that Anthropic
runs). A session gets the project's tools and **read-only** AWS access through a small
credential broker; no AWS key or long-lived secret ever enters the VM.

```text
VM: aws CLI / SDK, default profile (/etc/claude-vm/aws-config)
  └─ credential_process claude-vm-aws-credentials → POST $CLAUDE_VM_BROKER_URL/session
       └─ claude.ai proxy adds  Authorization: Bearer <token>   (network secret, never in the VM)
            └─ broker Lambda: token == Parameter Store SecureString?
                 └─ sts:AssumeRole VM role, 1 h → credential_process JSON
```

| File                    | Purpose                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `broker.yaml`           | CloudFormation: broker Lambda, its function URL, the VM role, the log group        |
| `broker.ts`             | The broker's code, written into the template by `scripts/build-template.ts`        |
| `rotate-token.ts`       | Writes a new bearer token to Parameter Store and prints it once                    |
| `setup.sh`              | Setup script of the claude.ai environment (paste it there)                         |
| `session-start.sh`      | SessionStart hook: Node 24 first on PATH, `npm ci` — in cloud sessions only        |
| `.claude/settings.json` | (repository root; Claude Code reads it only there) registers the hook, hides tools |

An agent can edit every file here: **review `git diff claude-vm .claude` before you deploy, run
a script or paste `setup.sh`.**

## What a session may do in AWS

The VM role has `ReadOnlyAccess`, minus what would reveal a secret: every Parameter Store value
(the broker token, and every installation's GitHub key, tokens and model keys), every DynamoDB
item (the sessions table holds the sessions' passwords) and Secrets Manager values are denied.
It can list stacks, read logs, describe the runtime and so on, but changes nothing and deploys
nothing: deploying a test stack stays on your own machine (`AGENTS.md`). The role can read S3
objects; keep nothing secret in S3 in this account.

## First time

On your machine, from the repository root, with an administrator profile and the region of
the broker:

```bash
export AWS_PROFILE=<profile> AWS_REGION=<region>
```

1. **Token** (keep the printed value for step 3):

   ```bash
   node claude-vm/rotate-token.ts
   ```

2. **Deploy** the broker stack:

   ```bash
   node scripts/build-template.ts /tmp/claude-vm.yaml claude-vm/broker.yaml
   aws cloudformation deploy --stack-name claude-vm --template-file /tmp/claude-vm.yaml \
     --capabilities CAPABILITY_IAM
   aws cloudformation describe-stacks --stack-name claude-vm \
     --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text
   ```

   Note `BrokerUrl` (`https://<id>.lambda-url.<region>.on.aws/`).

3. **claude.ai environment** — claude.ai/code → environment selector → **New environment**:
   - **Network access**: Limited, with **Allow package managers**, and these allowed domains:

     ```text
     <id>.lambda-url.<region>.on.aws
     opencode.ai
     ```

     (`opencode.ai`: `package.sh` installs the pinned `opencode` from there.)

   - **Network secret**: allowed website = the `BrokerUrl` host only
     (`<id>.lambda-url.<region>.on.aws`, no `https://`, no `*.`); header `Authorization`, prefix
     `Bearer`, value = the token from step 1.
   - **Environment variables** (none of them secret; anyone using the environment can read them):

     ```text
     AWS_CONFIG_FILE=/etc/claude-vm/aws-config
     AWS_REGION=<region>
     AWS_DEFAULT_REGION=<region>
     AWS_EC2_METADATA_DISABLED=true
     AWS_PAGER=
     CLAUDE_VM_BROKER_URL=https://<id>.lambda-url.<region>.on.aws
     ```

   - **Setup script**: the whole of `setup.sh` (Node 24 check, AWS CLI v2, the default AWS profile).

4. **Check** in a new session of that environment: paste the block of
   [Acceptance check](#acceptance-check).

## Operations

- **Change of `setup.sh`**: paste it into the environment again (the VM cache is rebuilt).
- **Change of `broker.yaml` / `broker.ts`**: step 2 again.
- **Token rotation**: step 1, then paste the new value into the network secret. The old token
  stops working within 60 s.
- **Kill switch** (no new credentials):

  ```bash
  aws lambda put-function-concurrency --function-name <BrokerFunction output> \
    --reserved-concurrent-executions 0
  ```

  Credentials already issued stay valid up to 1 h: IAM console → role `<VmRoleName output>` →
  **Revoke active sessions**. Back on: `--reserved-concurrent-executions 5`.

- **Logs**: the broker's log group. Rejected tokens are warnings (`rejected`, with the reason
  and source address); issued credentials are logged without values (`issued`).

## Hidden cloud tools

Cloud sessions get many MCP tools from claude.ai. `.claude/settings.json` denies those that act
on other sessions, environments, repositories and credentials (`claude-code-remote`), and the
artifact database, capability and comment tools (`claude-artifacts`). The list applies to local
sessions of this repository too. Check the effect with `/context` in a new session.

## Acceptance check

Paste into a **new** cloud session (started after the last push, so the hook ran):

```text
Check this Claude VM and report a table: check · command · result · PASS/FAIL. If your
permission mode blocks a probe, ask me to allow it; never count a blocked probe as PASS.
Never print a key, token or password, even if one is returned.
- Credentials come only from the broker: `aws configure list` shows the default profile with
  credential_process; no AWS keys in the environment or ~/.aws/credentials;
  `aws sts get-caller-identity` is assumed-role/<VM role>/claude-vm-<uuid>.
- Read works: list CloudFormation stacks and Lambda functions; read a log group's events.
- Secrets are denied: ssm get-parameter --with-decryption on /claude-vm/broker-token,
  ssm get-parameters-by-path --path / --recursive, a dynamodb scan of any table.
- Writes are denied: s3api put-object into any bucket, iam create-user, a cloudformation
  create-stack. Undo anything that unexpectedly works.
- The environment: `which -a node` lists /opt/node24/bin first; `node --version` is v24;
  CLAUDE_CODE_REMOTE=true; node_modules exists; `git config core.hooksPath` is .githooks;
  `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` and `npm test`
  pass (read the test output).
```

Anything other than all PASS needs fixing before the environment is used.

## Not verified

None of this has run in a cloud session or been deployed yet. Unverified in particular: that
`/opt/node24` exists in the cloud image (Claude Code's documentation says so), that the Limited
network list above is enough (`package.sh` and Docker builds), and that `build-image.sh`'s
Docker build works in the VM.
