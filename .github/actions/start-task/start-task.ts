// Starts a task on an OpenCode cloud installation with the workflow run's own identity token.
// Run by action.yml; also works from a plain `run:` step with the same environment variables.
import crypto from 'node:crypto';
import fs from 'node:fs';

type IdentityToken = { value: string };
type StartedTask = { name: string; owner: string; branch: string; url: string };

const {
  TASK_URL,
  TASK_PROMPT,
  TASK_MODEL,
  TASK_ENTRY,
  ACTIONS_ID_TOKEN_REQUEST_URL,
  ACTIONS_ID_TOKEN_REQUEST_TOKEN,
  GITHUB_OUTPUT,
} = process.env;
if (!TASK_URL || !TASK_PROMPT) throw new Error('url and prompt are required');
if (!ACTIONS_ID_TOKEN_REQUEST_URL || !ACTIONS_ID_TOKEN_REQUEST_TOKEN)
  throw new Error('the job needs "permissions: id-token: write"');

const origin = new URL(TASK_URL).origin;

// The token is made out to this installation only, so no other service accepts it.
const identity = await fetch(
  `${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(origin)}`,
  { headers: { authorization: `Bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } },
);
if (!identity.ok)
  throw new Error(`GitHub gave no identity token: ${identity.status}`);
const { value: token } = (await identity.json()) as IdentityToken;

const body = JSON.stringify({
  prompt: TASK_PROMPT,
  model: TASK_MODEL || undefined,
  entry: TASK_ENTRY || undefined,
});
const response = await fetch(`${origin}/api/tasks`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-github-token': token,
    // CloudFront signs requests to the portal and needs the body's hash for that.
    'x-amz-content-sha256': crypto
      .createHash('sha256')
      .update(body)
      .digest('hex'),
  },
  body,
});
const text = await response.text();
if (response.status !== 201)
  throw new Error(`the task was not started: ${response.status} ${text}`);
const task = JSON.parse(text) as StartedTask;
console.log(
  `Session ${task.name} of ${task.owner} works on branch ${task.branch}: ${task.url}`,
);
if (GITHUB_OUTPUT)
  fs.appendFileSync(
    GITHUB_OUTPUT,
    `name=${task.name}\nbranch=${task.branch}\nurl=${task.url}\n`,
  );
