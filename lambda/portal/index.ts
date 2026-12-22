// Portal behind CloudFront: GitHub login (/auth/*), the caller's own sessions (/api/sessions),
// tasks started by GitHub Actions workflows (/api/tasks), the installation's settings for
// its admins (/api/admin/settings), and its version with the switch to another release
// (/api/version, /api/admin/update).
import crypto from 'node:crypto';
import type { JsonWebKey } from 'node:crypto';
import {
  CloudFormationClient,
  DescribeStacksCommand,
  GetTemplateSummaryCommand,
  type Stack,
  UpdateStackCommand,
} from '@aws-sdk/client-cloudformation';
import {
  type AttributeValue,
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  DeleteParameterCommand,
  GetParameterCommand,
  GetParametersByPathCommand,
  PutParameterCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import { GetWebIdentityTokenCommand, STSClient } from '@aws-sdk/client-sts';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';

type GitHubMode = 'app' | 'token' | 'oauth';

/** The environment as it is once the checks below have passed. */
type Environment = {
  GITHUB_MODE: GitHubMode;
  CLIENT_ID_PARAMETER?: string;
  CLIENT_SECRET_PARAMETER?: string;
  USER_TOKEN_PATH?: string;
  FIRST_ADMIN: string;
  TOKEN_FUNCTION: string;
  AUDIENCE: string;
  TABLE: string;
  STATUS_TABLE: string;
  SETTINGS_TABLE: string;
  SHARED_ENV_PATH: string;
  USER_ENV_PATH: string;
  AWS_KEYS_PATH: string;
  TOKEN_ROLE_ARN: string;
  TEMPLATES_URL: string;
  RUNTIME_ARN: string;
  AWS_REGION?: string;
  RELEASE_VERSION: string; // empty for a build of its own
  RELEASE_BUILD: string;
  RELEASE_BUCKET: string;
  OPENCODE_VERSION: string;
  STACK_ID: string;
  UPDATER_ROLE_ARN: string; // empty for a build of its own
};

type AwsMethod = 'none' | 'role' | 'broker' | 'keys';

/**
 * How an entry's sessions reach AWS, as the settings hold it. `hasKeys` (keys) and `tokenHash`
 * (broker, the token's SHA-256) say that the secret is stored in Parameter Store.
 */
type AwsAccess = {
  method: AwsMethod;
  roleArn?: string;
  region?: string;
  profile?: string;
  externalId?: string;
  brokerUrl?: string;
  tokenHash?: string;
  hasKeys?: boolean;
};

/**
 * One entry of the repository list. A repository can be added more than once, each time with
 * its own settings: `id` names the entry (sessions keep it), `label` is the name people pick it
 * by, `name` is the repository (owner/name). `users`: only they (and admins) may start
 * sessions with it; empty, everyone who may use the repository. `github: 'token'`: in mode
 * app, the sessions use the person's own stored GitHub token instead of the App (for a
 * repository the App cannot be installed on).
 */
type Repository = {
  id: string;
  label: string;
  name: string;
  users?: string[];
  github?: 'token';
  defaultBranch: string;
  installCommand: string;
  tasks?: boolean;
  aws?: AwsAccess;
};

/** The installation's settings, as the admin page writes them. */
type Settings = {
  admins: string[];
  accessRule: 'push' | 'users' | 'organisation';
  organisation: string;
  users: string[];
  repositories: Repository[];
};

/** An entry's AWS access as an admin sent it, once awsError() found nothing wrong. */
type AwsInput = Omit<AwsAccess, 'hasKeys' | 'tokenHash'> & {
  accessKeyId?: string;
  secretAccessKey?: string;
  brokerToken?: string;
};

/** Settings as an admin sent them, once settingsError() found nothing wrong. A new entry has no id. */
type SettingsInput = Omit<Settings, 'organisation' | 'repositories'> & {
  organisation?: string;
  repositories: (Omit<Repository, 'aws' | 'github' | 'id'> & {
    id?: string;
    github?: 'app' | 'token';
    aws?: AwsInput;
  })[];
};

type Text = { S: string };

/** A published release, as `releases.json` in the release bucket lists it. */
type Release = {
  version: string;
  opencode: string;
  date: string;
  template: string;
  notes?: string;
};

/** The switch to another release an admin started last (the settings-table item `update`). */
type UpdateItem = { target: Text; from: Text; by: Text; at: Text };

/** A settings-table item: the installation's settings or the cookie signing key. */
type SettingsItem = { value: Text };

/** A session as the sessions table holds it. */
type SessionItem = {
  id: Text;
  name: Text;
  entry?: Text; // none: a session from before entries had ids, or one without a repository
  repository?: Text;
  branch: Text;
  endpointId: Text;
  password: Text;
  createdAt: Text;
  stoppedAt?: Text;
};

/** A status-table item as plain values: what a VM last reported, or the user's settings. */
type Status = {
  updatedAt: string;
  state?: string;
  idleMinutes?: number;
  [detail: string]: string | number | undefined;
};

/** A new session: what the portal stores about it and answers with. */
type Session = {
  id: string;
  name: string;
  entry?: string; // the repository entry's id
  repository?: string; // none: the VM starts in an empty folder
  branch: string;
  password: string;
  createdAt: string;
  endpointId?: string;
};

/**
 * What a request for a new session may hold; nothing of it is checked yet. `entry` is the id of
 * a repository entry; `entry: null` asks for a VM without a repository.
 */
type SessionInput = { entry?: unknown; prompt?: unknown; model?: unknown };

/** What the token Lambda answers, by what it was asked. */
type GitHubAnswers = {
  permission: { push: boolean; rejected?: boolean };
  member: { member: boolean };
  reach: { reachable: boolean };
};

type GitHubQuestion<Action extends keyof GitHubAnswers> = {
  action: Action;
  login: string;
  repository?: string;
  github?: 'token';
  organisation?: string;
};

/**
 * The claims of a GitHub Actions token that this portal reads. The first four are checked with
 * the signature; the others are whatever the token holds.
 */
type WorkflowClaims = {
  iss: string;
  aud: string | string[];
  exp: number;
  nbf: number;
  actor?: string;
  repository?: string;
  workflow_ref?: string;
  run_id?: string;
};

type PortalResponse = APIGatewayProxyStructuredResultV2;

/** A route's answer, and who asked when that is known. */
type Routed = { user?: string; response: PortalResponse };

// GITHUB_MODE: how people sign in. `app` and `oauth`: "Sign in with GitHub" through a GitHub App
// or an OAuth App (CLIENT_ID_PARAMETER, CLIENT_SECRET_PARAMETER: both values are read from
// Parameter Store, so the App can be set up after the install). `token`: a person pastes their own
// GitHub token, which is stored for their sessions (USER_TOKEN_PATH). In mode `app`, a person
// stores one the same way for the repositories that use personal tokens.
const {
  GITHUB_MODE,
  CLIENT_ID_PARAMETER,
  CLIENT_SECRET_PARAMETER,
  USER_TOKEN_PATH,
  FIRST_ADMIN,
  TOKEN_FUNCTION,
  AUDIENCE,
  TABLE,
  STATUS_TABLE,
  SETTINGS_TABLE,
  SHARED_ENV_PATH,
  USER_ENV_PATH,
  AWS_KEYS_PATH,
  TOKEN_ROLE_ARN,
  TEMPLATES_URL,
  RUNTIME_ARN,
  AWS_REGION,
  RELEASE_VERSION,
  RELEASE_BUILD,
  RELEASE_BUCKET,
  OPENCODE_VERSION,
  STACK_ID,
  UPDATER_ROLE_ARN,
} = process.env as Environment;
if (
  !FIRST_ADMIN ||
  !TOKEN_FUNCTION ||
  !AUDIENCE ||
  !TABLE ||
  !STATUS_TABLE ||
  !SETTINGS_TABLE ||
  !SHARED_ENV_PATH ||
  !USER_ENV_PATH ||
  !AWS_KEYS_PATH ||
  !TOKEN_ROLE_ARN ||
  !TEMPLATES_URL ||
  !RUNTIME_ARN
) {
  throw new Error(
    'FIRST_ADMIN, TOKEN_FUNCTION, AUDIENCE, TABLE, STATUS_TABLE, SETTINGS_TABLE, SHARED_ENV_PATH, USER_ENV_PATH, AWS_KEYS_PATH, TOKEN_ROLE_ARN, TEMPLATES_URL and RUNTIME_ARN are required',
  );
}
// A build of its own has no version, release bucket or updater role: the three are empty then.
if (
  RELEASE_VERSION === undefined ||
  RELEASE_BUCKET === undefined ||
  UPDATER_ROLE_ARN === undefined ||
  !RELEASE_BUILD ||
  !OPENCODE_VERSION ||
  !STACK_ID ||
  (RELEASE_VERSION && (!RELEASE_BUCKET || !UPDATER_ROLE_ARN))
) {
  throw new Error(
    'RELEASE_VERSION, RELEASE_BUCKET and UPDATER_ROLE_ARN (all empty for a build of its own), RELEASE_BUILD, OPENCODE_VERSION and STACK_ID are required',
  );
}
if (!['app', 'token', 'oauth'].includes(GITHUB_MODE)) {
  throw new Error('GITHUB_MODE must be app, token or oauth');
}
const OWN_TOKENS = GITHUB_MODE === 'token';
const APP = GITHUB_MODE === 'app';
if (
  ((OWN_TOKENS || APP) && !USER_TOKEN_PATH) ||
  (!OWN_TOKENS && (!CLIENT_ID_PARAMETER || !CLIENT_SECRET_PARAMETER))
) {
  throw new Error(
    'USER_TOKEN_PATH (GITHUB_MODE token, app) and CLIENT_ID_PARAMETER and CLIENT_SECRET_PARAMETER (app, oauth) are required',
  );
}

const TOKEN_SECONDS = 3600; // the longest an STS web identity token may live
const LOGIN_SECONDS = 12 * 3600;
const SETTINGS_ID = 'settings'; // the status-table item with a user's settings (also read by the VMs)
const IDLE_CHOICES = [5, 15, 30, 60, 120, 240]; // minutes without activity before a session sleeps
const DEFAULT_IDLE_MINUTES = 15;
const INSTALLATION_ID = 'installation'; // the settings-table item the admin page writes
/** Why a repository cannot be added, by how its sessions reach GitHub. */
function unreachable(repository: Pick<Repository, 'github'>) {
  if (OWN_TOKENS) return 'your GitHub token cannot see this repository.';
  if (!APP)
    return "the installation's GitHub token cannot see this repository.";
  return repository.github === 'token'
    ? 'your GitHub token cannot see this repository (store one under "My GitHub token").'
    : 'the GitHub App is not installed on this repository.';
}
const UPDATE_ID = 'update'; // the settings-table item with the last switch to another release
const RELEASES_MAX_AGE_MS = 5 * 60_000; // how long the list of releases is kept
// Where the releases are; a release's template must be in the same bucket.
const RELEASES_ORIGIN = `https://${RELEASE_BUCKET}.s3.amazonaws.com/`;
const VERSION_PATTERN = /^v\d+\.\d+\.\d+(-[\w.]+)?$/;
const OPENCODE_PATTERN = /^\d+\.\d+\.\d+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ROLLED_BACK = ['UPDATE_ROLLBACK_COMPLETE', 'UPDATE_ROLLBACK_FAILED'];
const SIGNING_KEY_ID = 'signing-key'; // the settings-table item with the cookie signing key (token mode)
const ACCESS_RULES = ['push', 'users', 'organisation'];
const LOGIN_PATTERN = /^[a-z\d](?:[a-z\d-]{0,38})$/i; // a GitHub user or organisation name
const REPOSITORY_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const BRANCH_PATTERN = /^[\w./-]+$/;
const INSTALL_COMMAND_MAX = 16_000; // a whole setup script; all settings share one 400 KB item
const AWS_METHODS = ['none', 'role', 'broker', 'keys']; // how an entry's sessions reach AWS
const ROLE_ARN_PATTERN = /^arn:aws[a-z-]*:iam::\d{12}:role\/[\w+=,.@/-]+$/;
const EXTERNAL_ID_PATTERN = /^[\w+=,.@:/-]{2,1224}$/;
// Only a Lambda function URL: the token Lambda sends the broker's token to it.
const BROKER_URL_PATTERN =
  /^https:\/\/[a-z\d]+\.lambda-url\.[a-z\d-]+\.on\.aws\/?$/;
const BROKER_TOKEN_PATTERN = /^[\w-]{32,128}$/;
// An entry's id: random hex for a new one; owner/name for one saved before entries had ids.
const ENTRY_ID_PATTERN = /^[\w.-]+(\/[\w.-]+)?$/;
const LABEL_MAX = 80;
const REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d$/;
const PROFILE_PATTERN = /^[\w-]{1,64}$/;
const MODEL_PATTERN = /^[\w.-]+\/[\w.:/@-]+$/; // <provider>/<model>, as OpenCode names models
const PROMPT_MAX = 100_000;
// GitHub Actions gives every workflow run a signed token that says which repository runs it
// and who started it.
const ACTIONS_ISSUER = 'https://token.actions.githubusercontent.com';
const ACTIONS_TOKEN_HEADER = 'x-github-token'; // not Authorization: CloudFront signs with that one
const KEY_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/; // an environment variable name
const KEY_VALUE_MAX = 4096; // what a standard parameter holds
const REPORT_MAX_AGE_MS = 150_000; // a running VM reports every minute; older means it is asleep
const SESSION_ID_HEADER = 'x-amzn-bedrock-agentcore-runtime-session-id';
const ENDPOINT_HEADER = 'x-amzn-bedrock-agentcore-runtime-session-endpoint-url';
const RUNTIME_URL = `https://bedrock-agentcore.${AWS_REGION}.amazonaws.com/runtimes/${encodeURIComponent(RUNTIME_ARN)}`;
const NAME_PARTS: [string[], string[]] = [
  [
    'amber',
    'brisk',
    'calm',
    'clever',
    'eager',
    'gentle',
    'keen',
    'lucky',
    'quiet',
    'swift',
  ],
  [
    'badger',
    'falcon',
    'heron',
    'lynx',
    'marten',
    'otter',
    'raven',
    'stork',
    'trout',
    'wren',
  ],
];

const dynamo = new DynamoDBClient();
const lambda = new LambdaClient();
const ssm = new SSMClient();
const sts = new STSClient();
const cloudFormation = new CloudFormationClient();

/** A value AWS always returns, though the SDK's types call it optional. */
function present<Value>(value: Value | undefined, what: string): Value {
  if (value === undefined) throw new Error(`AWS returned no ${what}`);
  return value;
}

/**
 * A parameter read once per Lambda start. A failed read is not kept, so storing a missing
 * parameter takes effect on the next request.
 */
function cached(name: string | undefined): () => Promise<string> {
  let promise: Promise<string> | undefined;
  return () => {
    promise ??= ssm
      .send(new GetParameterCommand({ Name: name, WithDecryption: true }))
      .then((result) => present(result.Parameter?.Value, name ?? 'parameter'))
      .catch((error: unknown) => {
        promise = undefined;
        throw error;
      });
    return promise;
  };
}

const clientId = cached(CLIENT_ID_PARAMETER);
const clientSecret = cached(CLIENT_SECRET_PARAMETER);

/** Modes app and oauth: the parameters still missing before people can sign in. */
async function missingSetup() {
  const reads: [string | undefined, () => Promise<string>][] = [
    [CLIENT_ID_PARAMETER, clientId],
    [CLIENT_SECRET_PARAMETER, clientSecret],
  ];
  const missing = await Promise.all(
    reads.map(([name, read]) =>
      read().then(
        () => undefined,
        (error: Error) => {
          if (error.name !== 'ParameterNotFound') throw error;
          return name;
        },
      ),
    ),
  );
  return missing.filter((name) => name !== undefined);
}

function cookie(name: string, value: string, maxAge: number) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function readCookie(event: APIGatewayProxyEventV2, name: string) {
  const found = (event.cookies ?? []).find((entry) =>
    entry.startsWith(`${name}=`),
  );
  return found?.slice(name.length + 1);
}

function json(
  statusCode: number,
  body: unknown,
  cookies?: string[],
): PortalResponse {
  return {
    statusCode,
    cookies,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

function redirect(location: string, cookies?: string[]): PortalResponse {
  return {
    statusCode: 302,
    cookies,
    headers: { location, 'cache-control': 'no-store' },
  };
}

function page(statusCode: number, title: string, text: string): PortalResponse {
  return {
    statusCode,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
    body: `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;max-width:40rem;margin:3rem auto"><h1>${title}</h1><p>${text}</p><p><a href="/auth/login">Try again</a></p></body>`,
  };
}

let signingKeyPromise: Promise<string> | undefined;

/**
 * The key that signs the login cookie: the App's client secret, or without an App (token mode)
 * a random key the portal creates once and keeps in the settings table.
 */
function signingKey() {
  if (!OWN_TOKENS) return clientSecret();
  const key = { id: { S: SIGNING_KEY_ID } };
  signingKeyPromise ??= dynamo
    .send(
      new PutItemCommand({
        TableName: SETTINGS_TABLE,
        Item: { ...key, value: { S: crypto.randomBytes(32).toString('hex') } },
        ConditionExpression: 'attribute_not_exists(id)',
      }),
    )
    .catch((error: Error) => {
      // The key exists already: every start but the first.
      if (error.name !== 'ConditionalCheckFailedException') throw error;
    })
    .then(() =>
      dynamo.send(
        new GetItemCommand({
          TableName: SETTINGS_TABLE,
          Key: key,
          ConsistentRead: true,
        }),
      ),
    )
    .then((result) => (result.Item as SettingsItem).value.S);
  return signingKeyPromise;
}

async function sign(value: string) {
  return crypto
    .createHmac('sha256', await signingKey())
    .update(value)
    .digest('base64url');
}

async function issueToken(login: string) {
  const result = await sts.send(
    new GetWebIdentityTokenCommand({
      Audience: [AUDIENCE],
      SigningAlgorithm: 'RS256',
      DurationSeconds: TOKEN_SECONDS,
      Tags: [{ Key: 'github_login', Value: login }],
    }),
  );
  return present(result.WebIdentityToken, 'web identity token');
}

/** The GitHub login from the signed 12-hour cookie, or undefined. */
async function readLogin(event: APIGatewayProxyEventV2) {
  const raw = readCookie(event, 'oc_session');
  if (!raw) return undefined;
  const split = raw.lastIndexOf('.');
  const payload = raw.slice(0, split);
  const expected = Buffer.from(await sign(payload));
  const given = Buffer.from(raw.slice(split + 1));
  if (
    expected.length !== given.length ||
    !crypto.timingSafeEqual(expected, given)
  )
    return undefined;
  const expirySplit = payload.lastIndexOf('.');
  if (Number(payload.slice(expirySplit + 1)) < Date.now() / 1000)
    return undefined;
  return payload.slice(0, expirySplit);
}

async function startLogin(event: APIGatewayProxyEventV2, publicHost: string) {
  if (OWN_TOKENS) return redirect('/signin.html');
  const missing = await missingSetup();
  if (missing.length) {
    return page(
      503,
      'GitHub is not set up yet',
      `Store the GitHub App's Client ID and client secret in Parameter Store (missing: ${missing.join(', ')}); see docs/guide/github-access.md.`,
    );
  }
  const state = crypto.randomBytes(16).toString('hex');
  const callback = encodeURIComponent(`https://${publicHost}/auth/callback`);
  return redirect(
    `https://github.com/login/oauth/authorize?client_id=${await clientId()}&redirect_uri=${callback}&state=${state}`,
    [cookie('oc_state', state, 600)],
  );
}

/** The installation's settings; before an admin saves any, only the first admin may sign in. */
async function installation(): Promise<Settings> {
  const result = await dynamo.send(
    new GetItemCommand({
      TableName: SETTINGS_TABLE,
      Key: { id: { S: INSTALLATION_ID } },
    }),
  );
  if (result.Item) {
    const settings = JSON.parse(
      (result.Item as SettingsItem).value.S,
    ) as Settings;
    // An entry saved before entries had ids and names: its repository is both.
    settings.repositories = settings.repositories.map((entry) => ({
      ...entry,
      id: entry.id ?? entry.name,
      label: entry.label ?? entry.name,
    }));
    return settings;
  }
  return {
    admins: [FIRST_ADMIN],
    accessRule: 'push',
    organisation: '',
    users: [],
    repositories: [],
  };
}

// GitHub names differ only by case, so lists are compared without it.
const includesName = (list: string[], name: string) =>
  list.some((entry) => entry.toLowerCase() === name.toLowerCase());

/** Whether the user may start sessions with the entry: admins always, others if it lists them. */
const mayUseEntry = (login: string, settings: Settings, entry: Repository) =>
  !entry.users?.length ||
  includesName(entry.users, login) ||
  includesName(settings.admins, login);

/** Asks the token Lambda, which holds the GitHub App's key, what a GitHub user may do. */
async function askGitHub<Action extends keyof GitHubAnswers>(
  question: GitHubQuestion<Action>,
) {
  const result = await lambda.send(
    new InvokeCommand({
      FunctionName: TOKEN_FUNCTION,
      Payload: JSON.stringify(question),
    }),
  );
  const answer = JSON.parse(
    Buffer.from(present(result.Payload, 'answer')).toString(),
  ) as GitHubAnswers[Action] & { errorMessage?: string };
  if (result.FunctionError) throw new Error(answer.errorMessage);
  return answer;
}

/**
 * { push, rejected }: `rejected` when the person's own token is needed and GitHub does not
 * accept it, or none is stored.
 */
const askPush = (login: string, repository: Repository) =>
  askGitHub({
    action: 'permission',
    repository: repository.name,
    github: repository.github,
    login,
  });

/** The allowed repositories the user can push to. */
async function pushable(login: string, settings: Settings) {
  const answers = await Promise.all(
    settings.repositories.map(
      async (repository) => (await askPush(login, repository)).push,
    ),
  );
  return settings.repositories.filter((_repository, index) => answers[index]);
}

/** Whether the installation's access rule lets the GitHub user in; admins always get in. */
async function mayUse(login: string, settings: Settings) {
  if (includesName(settings.admins, login)) return true;
  if (settings.accessRule === 'users')
    return includesName(settings.users, login);
  if (settings.accessRule === 'organisation') {
    const { member } = await askGitHub({
      action: 'member',
      organisation: settings.organisation,
      login,
    });
    return member;
  }
  return (await pushable(login, settings)).length > 0;
}

/** After GitHub said who signs in: checks the access rule and sets the login cookies. */
async function completeLogin<Refusal>(
  login: string | undefined,
  refused: () => Refusal,
) {
  const settings = await installation();
  const allowed = !!login && (await mayUse(login, settings));
  console.log(
    JSON.stringify({
      event: 'login',
      login,
      accessRule: settings.accessRule,
      allowed,
    }),
  );
  if (!allowed) return refused();
  const expires = Math.floor(Date.now() / 1000) + LOGIN_SECONDS;
  const payload = `${login}.${expires}`;
  return redirect('/sessions.html', [
    cookie('oc_jwt', await issueToken(login), TOKEN_SECONDS),
    cookie('oc_session', `${payload}.${await sign(payload)}`, LOGIN_SECONDS),
    cookie('oc_state', '', 0),
  ]);
}

async function finishLogin(event: APIGatewayProxyEventV2) {
  const query = event.queryStringParameters ?? {};
  if (
    !query.code ||
    !query.state ||
    query.state !== readCookie(event, 'oc_state')
  ) {
    return page(
      400,
      'Login failed',
      'The login request does not match this browser.',
    );
  }
  const exchange = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: await clientId(),
      client_secret: await clientSecret(),
      code: query.code,
    }),
  }).then(
    (response) =>
      response.json() as Promise<{ access_token?: string; error?: string }>,
  );
  if (!exchange.access_token) {
    console.log(
      JSON.stringify({ event: 'login-failed', error: exchange.error }),
    );
    return page(401, 'Login failed', 'GitHub did not accept the login.');
  }
  const user = await fetch('https://api.github.com/user', {
    headers: {
      authorization: `Bearer ${exchange.access_token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'opencode-cloud',
    },
  }).then((response) => response.json() as Promise<{ login?: string }>);
  return completeLogin(user.login, () =>
    page(
      403,
      'No access',
      'This GitHub account may not use this installation. Ask one of its admins.',
    ),
  );
}

/** A pasted GitHub token from a request body, trimmed, or undefined when there is none. */
function pastedToken(event: APIGatewayProxyEventV2) {
  const { token } = JSON.parse(event.body || '{}') as { token?: unknown };
  return typeof token === 'string' &&
    token.trim() &&
    token.length <= KEY_VALUE_MAX
    ? token.trim()
    : undefined;
}

/** Whose a GitHub token is, or undefined when GitHub does not accept it. */
async function tokenOwner(token: string) {
  const response = await fetch('https://api.github.com/user', {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'opencode-cloud',
    },
  });
  if (!response.ok) return undefined;
  return ((await response.json()) as { login: string }).login;
}

/**
 * Token mode: the person pastes their own GitHub token. GitHub says whose it is; it is stored
 * for their sessions (which push with it) and for the access checks.
 */
async function tokenLogin(event: APIGatewayProxyEventV2) {
  if (!OWN_TOKENS || event.requestContext.http.method !== 'POST')
    return json(404, { error: 'not found' });
  const token = pastedToken(event);
  if (!token) return json(400, { error: 'paste a GitHub token' });
  const login = await tokenOwner(token);
  if (!login) return json(401, { error: 'GitHub does not accept this token.' });
  const name = `${USER_TOKEN_PATH}/${login}`;
  await ssm.send(
    new PutParameterCommand({
      Name: name,
      Value: token,
      Type: 'SecureString',
      Overwrite: true,
    }),
  );
  const answer = await completeLogin(login, () => undefined);
  if (answer) return json(200, { login }, answer.cookies);
  // Nobody who may not sign in leaves a token behind.
  await ssm.send(new DeleteParameterCommand({ Name: name }));
  return json(403, {
    error: `${login} may not use this installation. Ask one of its admins.`,
  });
}

/**
 * Mode app: the signed-in person stores (PUT) or removes (DELETE) their own GitHub token, which
 * the repositories marked "personal tokens" use. It must be theirs: GitHub says whose it is.
 * Like the model keys, it is never read back.
 */
async function githubTokenRoute(event: APIGatewayProxyEventV2, user: string) {
  if (!APP) return json(404, { error: 'not found' });
  const name = `${USER_TOKEN_PATH}/${user}`;
  const method = event.requestContext.http.method;
  if (method === 'DELETE') {
    try {
      await ssm.send(new DeleteParameterCommand({ Name: name }));
    } catch (error) {
      if ((error as Error).name !== 'ParameterNotFound') throw error;
    }
    return json(200, {});
  }
  if (method !== 'PUT') return json(405, { error: 'method not allowed' });
  const token = pastedToken(event);
  if (!token) return json(400, { error: 'paste a GitHub token' });
  const owner = await tokenOwner(token);
  if (!owner) return json(400, { error: 'GitHub does not accept this token.' });
  if (owner.toLowerCase() !== user.toLowerCase())
    return json(400, {
      error: `This token belongs to ${owner}; store a token of your own account (${user}).`,
    });
  await ssm.send(
    new PutParameterCommand({
      Name: name,
      Value: token,
      Type: 'SecureString',
      Overwrite: true,
    }),
  );
  console.log(JSON.stringify({ event: 'github-token-stored', login: user }));
  return json(200, {});
}

/** Calls the AgentCore runtime as the logged-in user (a runtime with a JWT authorizer refuses AWS-signed calls). */
async function runtime(
  path: string,
  token: string,
  sessionId: string,
  body: unknown,
) {
  const response = await fetch(`${RUNTIME_URL}/${path}?qualifier=DEFAULT`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      [SESSION_ID_HEADER]: sessionId,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `AgentCore ${path} failed: ${response.status} ${await response.text()}`,
    );
  }
  return response;
}

/** A status-table item as plain values (it holds only strings and numbers). */
const plain = (item: Record<string, AttributeValue>) =>
  Object.fromEntries(
    Object.entries(item).map(([name, value]) => [
      name,
      value.N === undefined ? value.S : Number(value.N),
    ]),
  ) as Status;

/**
 * A session as the pages see it: what the portal stored, plus what its VM last reported. A VM
 * cannot report that it went to sleep, so a session without a recent report counts as asleep.
 */
function toSession(
  item: SessionItem,
  status: Status | undefined,
  labels: Map<string, string>,
) {
  // A session from before entries had ids has the repository as its entry's id.
  const entry = item.entry?.S ?? item.repository?.S;
  const reported =
    status && Date.now() - Date.parse(status.updatedAt) < REPORT_MAX_AGE_MS;
  const {
    login: _login,
    id: _id,
    state,
    ...details
  }: Partial<Status> = status ?? {};
  return {
    ...details,
    id: item.id.S,
    name: item.name.S,
    repository: item.repository?.S,
    // The entry's name now; an entry an admin removed shows the repository.
    label: (entry && labels.get(entry)) ?? item.repository?.S,
    branch: item.branch.S,
    endpointId: item.endpointId.S,
    password: item.password.S,
    createdAt: item.createdAt.S,
    stopped: Boolean(item.stoppedAt),
    state: item.stoppedAt ? 'stopped' : reported ? state : 'asleep',
  };
}

async function itemsOf(table: string, user: string) {
  const result = await dynamo.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'login = :login',
      ExpressionAttributeValues: { ':login': { S: user } },
    }),
  );
  return result.Items ?? [];
}

/** The user's sessions, newest first, their settings and what they may start a session for. */
async function listSessions(user: string) {
  const [sessions, reports, settings] = await Promise.all([
    itemsOf(TABLE, user),
    itemsOf(STATUS_TABLE, user),
    installation(),
  ]);
  const statusOf = new Map(
    (reports as (Record<string, AttributeValue> & { id: Text })[]).map(
      (item) => [item.id.S, plain(item)],
    ),
  );
  const labels = new Map(
    settings.repositories.map((entry) => [entry.id, entry.label]),
  );
  const found = (sessions as SessionItem[]).map((item) =>
    toSession(item, statusOf.get(item.id.S), labels),
  );
  return {
    sessions: found.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
    settings: {
      idleMinutes:
        statusOf.get(SETTINGS_ID)?.idleMinutes ?? DEFAULT_IDLE_MINUTES,
      idleChoices: IDLE_CHOICES,
    },
    // The entries the user may start a session with, as New VM lists them.
    entries: settings.repositories
      .filter((entry) => mayUseEntry(user, settings, entry))
      .map((entry) => ({
        id: entry.id,
        label: entry.label,
        repository: entry.name,
        aws: entry.aws?.method ?? 'none',
        limited: Boolean(entry.users?.length),
      })),
    admin: includesName(settings.admins, user),
    // Mode app: whether "My GitHub token" is needed by any repository.
    githubToken: settings.repositories.some(
      (repository) => repository.github === 'token',
    ),
  };
}

/** Stores when the user's sessions go to sleep; running VMs pick it up within a minute. */
async function saveSettings(event: APIGatewayProxyEventV2, user: string) {
  if (event.requestContext.http.method !== 'PUT')
    return json(405, { error: 'method not allowed' });
  const { idleMinutes } = JSON.parse(event.body || '{}') as {
    idleMinutes?: unknown;
  };
  if (typeof idleMinutes !== 'number' || !IDLE_CHOICES.includes(idleMinutes))
    return json(400, {
      error: `idleMinutes must be one of ${IDLE_CHOICES.join(', ')}`,
    });
  await dynamo.send(
    new PutItemCommand({
      TableName: STATUS_TABLE,
      Item: {
        login: { S: user },
        id: { S: SETTINGS_ID },
        idleMinutes: { N: String(idleMinutes) },
      },
    }),
  );
  return json(200, { idleMinutes });
}

const pick = (list: string[]) => list[crypto.randomInt(list.length)];

/**
 * The repository entry a new session is for: the one asked for, or the only one the user may
 * use; null for a VM without a repository (asked for with `entry: null`).
 */
async function sessionRepository(
  user: string,
  input: SessionInput,
): Promise<
  | { repository: Repository | null; error?: undefined }
  | { repository?: undefined; error: string }
> {
  if (input.entry === null) return { repository: null };
  const settings = await installation();
  const usable = settings.repositories.filter((entry) =>
    mayUseEntry(user, settings, entry),
  );
  const repository =
    usable.length === 1 && input.entry === undefined
      ? usable[0]
      : usable.find((entry) => entry.id === input.entry);
  const limited = settings.repositories.find(
    (entry) => entry.id === input.entry,
  );
  if (!repository)
    return {
      error: limited
        ? `"${limited.label}" is only for some people, and ${user} is not one of them`
        : 'choose one of the repositories you may use',
    };
  const { push, rejected } = await askPush(user, repository);
  if (rejected)
    return {
      error: OWN_TOKENS
        ? 'GitHub no longer accepts your token. Sign in again with a new one: /auth/login'
        : `${repository.name} works with your own GitHub token: store one under "My GitHub token" (none is stored, or GitHub no longer accepts it).`,
    };
  if (!push) return { error: `${user} cannot push to ${repository.name}` };
  return { repository };
}

async function createSession(
  user: string,
  token: string,
  input: SessionInput,
  publicHost: string,
  repository: Repository | null,
) {
  const name = `${pick(NAME_PARTS[0])}-${pick(NAME_PARTS[1])}-${crypto.randomBytes(2).toString('hex')}`;
  // AgentCore needs at least 33 characters; the random part makes the id unguessable.
  const id = `${user}-${name}-${crypto.randomBytes(16).toString('hex')}`;
  // The VM proves which session it is to the token Lambda with this; only its hash is stored.
  const secret = crypto.randomBytes(32).toString('base64url');
  const session: Session = {
    id,
    name,
    entry: repository?.id,
    repository: repository?.name,
    branch: `opencode/${name}`,
    password: crypto.randomBytes(24).toString('base64url'),
    createdAt: new Date().toISOString(),
  };
  const response = await runtime('invocations', token, id, {
    action: 'init',
    id,
    publicOrigin: `https://${publicHost}`,
    user,
    name,
    repository: repository?.name,
    defaultBranch: repository?.defaultBranch,
    installCommand: repository?.installCommand,
    // Only what the VM needs to set up the AWS CLI; credentials come from the token Lambda.
    aws:
      repository?.aws && repository.aws.method !== 'none'
        ? { region: repository.aws.region, profile: repository.aws.profile }
        : undefined,
    branch: session.branch,
    password: session.password,
    secret,
    prompt:
      typeof input.prompt === 'string' && input.prompt.trim()
        ? input.prompt
        : undefined,
    model: input.model,
  });
  const endpointUrl = response.headers.get(ENDPOINT_HEADER);
  if (!endpointUrl) throw new Error('AgentCore returned no session endpoint');
  session.endpointId = new URL(endpointUrl).hostname.split('.')[0];
  await dynamo.send(
    new PutItemCommand({
      TableName: TABLE,
      Item: {
        login: { S: user },
        secretHash: {
          S: crypto.createHash('sha256').update(secret).digest('hex'),
        },
        ...Object.fromEntries(
          Object.entries(session)
            .filter(([, value]) => value !== undefined)
            .map(([key, value]) => [key, { S: value }]),
        ),
      },
    }),
  );
  console.log(
    JSON.stringify({
      event: 'session-created',
      login: user,
      id,
      repository: repository?.name ?? null,
      entry: repository?.id ?? null,
    }),
  );
  return session;
}

async function ownSession(user: string, id: string) {
  const result = await dynamo.send(
    new GetItemCommand({
      TableName: TABLE,
      Key: { login: { S: user }, id: { S: id } },
    }),
  );
  return result.Item;
}

/** A stopped session stays out of OpenCode's server list, so that nothing wakes its VM. */
async function markStopped(user: string, sessionId: string, stopped: boolean) {
  await dynamo.send(
    new UpdateItemCommand({
      TableName: TABLE,
      Key: { login: { S: user }, id: { S: sessionId } },
      UpdateExpression: stopped ? 'SET stoppedAt = :now' : 'REMOVE stoppedAt',
      ExpressionAttributeValues: stopped
        ? { ':now': { S: new Date().toISOString() } }
        : undefined,
    }),
  );
}

async function sessionsRoute(
  event: APIGatewayProxyEventV2,
  user: string,
  publicHost: string,
) {
  const method = event.requestContext.http.method;
  const [, , , id, action] = event.rawPath.split('/'); // /api/sessions/<id>/<action>
  const token = readCookie(event, 'oc_jwt');
  if (!token) return json(401, { error: 'token expired' });
  if (!id && method === 'GET')
    return json(200, { login: user, ...(await listSessions(user)) });
  if (!id && method === 'POST') {
    const input = JSON.parse(event.body || '{}') as SessionInput;
    const { repository, error } = await sessionRepository(user, input);
    if (error !== undefined) return json(403, { error });
    return json(
      201,
      await createSession(user, token, input, publicHost, repository),
    );
  }
  if (!id || !(await ownSession(user, decodeURIComponent(id)))) {
    return json(404, { error: 'not found' });
  }
  const sessionId = decodeURIComponent(id);
  if (action === 'stop' && method === 'POST') {
    await runtime('stopruntimesession', token, sessionId, {}).catch(
      (error: Error) => {
        // A VM that already stopped by itself cannot be stopped again; the session is still marked.
        console.log(
          JSON.stringify({ event: 'stop', sessionId, error: error.message }),
        );
      },
    );
    await markStopped(user, sessionId, true);
    return json(200, { stopped: true });
  }
  if (action === 'start' && method === 'POST') {
    // Only the mark is removed: the VM starts on the first request OpenCode sends to it.
    await markStopped(user, sessionId, false);
    return json(200, { stopped: false });
  }
  if (!action && method === 'DELETE') {
    await runtime('stopruntimesession', token, sessionId, {}).catch(
      (error: Error) => {
        // A session that is already stopped cannot be stopped again; deleting it must still work.
        console.log(
          JSON.stringify({
            event: 'stop-before-delete',
            sessionId,
            error: error.message,
          }),
        );
      },
    );
    for (const table of [TABLE, STATUS_TABLE]) {
      await dynamo.send(
        new DeleteItemCommand({
          TableName: table,
          Key: { login: { S: user }, id: { S: sessionId } },
        }),
      );
    }
    return json(200, { deleted: true });
  }
  return json(405, { error: 'method not allowed' });
}

/** A pattern's own test() would turn a missing value into the text "undefined" and accept it. */
const matches = (pattern: RegExp, value: unknown): value is string =>
  typeof value === 'string' && pattern.test(value);

/**
 * Model keys under a Parameter Store path: GET lists the names (a value is never returned),
 * PUT /<NAME> {value} stores one, DELETE /<NAME> removes one. Sessions get them when they next
 * start or wake.
 */
async function keysRoute(
  event: APIGatewayProxyEventV2,
  path: string,
  name: string | undefined,
) {
  const method = event.requestContext.http.method;
  if (!name && method === 'GET') {
    const names: string[] = [];
    let nextToken: string | undefined;
    do {
      const found = await ssm.send(
        new GetParametersByPathCommand({ Path: path, NextToken: nextToken }),
      );
      names.push(
        ...present(found.Parameters, 'parameters').map((entry) =>
          present(entry.Name?.split('/').pop(), 'parameter name'),
        ),
      );
      nextToken = found.NextToken;
    } while (nextToken);
    return json(200, { names: names.toSorted((a, b) => a.localeCompare(b)) });
  }
  if (!name || !matches(KEY_NAME_PATTERN, name))
    return json(400, {
      error:
        'a key is named like an environment variable, e.g. OPENROUTER_API_KEY',
    });
  if (method === 'PUT') {
    const { value } = JSON.parse(event.body || '{}') as { value?: unknown };
    if (typeof value !== 'string' || !value || value.length > KEY_VALUE_MAX)
      return json(400, {
        error: `the value must be text of at most ${KEY_VALUE_MAX} characters`,
      });
    await ssm.send(
      new PutParameterCommand({
        Name: `${path}/${name}`,
        Value: value,
        Type: 'SecureString',
        Overwrite: true,
      }),
    );
    return json(200, { name });
  }
  if (method === 'DELETE') {
    await ssm.send(new DeleteParameterCommand({ Name: `${path}/${name}` }));
    return json(200, { name });
  }
  return json(405, { error: 'method not allowed' });
}

const isList = (value: unknown, pattern: RegExp): value is string[] =>
  Array.isArray(value) && value.every((entry) => matches(pattern, entry));

/** A field an admin may leave empty: missing, or text that is only spaces. */
const blank = (value: unknown) =>
  value === undefined || (typeof value === 'string' && !value.trim());

/** What is wrong with an entry's AWS access as an admin sent it, or undefined. */
function awsError(aws: Record<string, unknown>) {
  if (typeof aws.method !== 'string' || !AWS_METHODS.includes(aws.method))
    return `AWS access must be one of ${AWS_METHODS.join(', ')}`;
  if (aws.method === 'none') return undefined;
  if (!matches(REGION_PATTERN, aws.region))
    return 'the AWS region is missing or not a region name';
  if (!blank(aws.profile) && !matches(PROFILE_PATTERN, aws.profile))
    return 'the AWS profile name may hold letters, digits, - and _';
  // The role is optional only with keys: without one, sessions get the user's own rights.
  if (
    (aws.method === 'role' || (aws.method === 'keys' && !blank(aws.roleArn))) &&
    !matches(ROLE_ARN_PATTERN, aws.roleArn)
  )
    return 'the AWS role must be a role ARN (arn:aws:iam::<account>:role/<name>)';
  if (
    aws.method === 'role' &&
    !blank(aws.externalId) &&
    !matches(EXTERNAL_ID_PATTERN, aws.externalId)
  )
    return 'the external id has at least 2 characters: letters, digits and +=,.@:/-_';
  if (aws.method === 'broker') {
    if (!matches(BROKER_URL_PATTERN, aws.brokerUrl))
      return "the broker URL is the function URL from the broker stack's outputs (https://….lambda-url.<region>.on.aws/)";
    if (
      !blank(aws.brokerToken) &&
      !matches(BROKER_TOKEN_PATTERN, aws.brokerToken)
    )
      return 'the broker token is not one that Settings made';
  }
  if (aws.method === 'keys') {
    const keysGiven = !blank(aws.accessKeyId) || !blank(aws.secretAccessKey);
    if (
      keysGiven &&
      !(
        matches(/^[A-Z\d]{16,128}$/, aws.accessKeyId) &&
        matches(/^\S{16,128}$/, aws.secretAccessKey)
      )
    )
      return 'give both the access key id and the secret access key';
  }
  return undefined;
}

/** Where an entry's secret (the keys of an IAM user, or a broker's token) is stored. */
const secretPath = (entry: Pick<Repository, 'id'>) =>
  `${AWS_KEYS_PATH}/${entry.id}`;

/** Whether the entry has a secret in Parameter Store. */
const hasSecret = (aws: AwsAccess | undefined) =>
  (aws?.method === 'keys' && aws.hasKeys === true) ||
  (aws?.method === 'broker' && Boolean(aws.tokenHash));

async function storeSecret(entry: Pick<Repository, 'id'>, value: object) {
  await ssm.send(
    new PutParameterCommand({
      Name: secretPath(entry),
      Value: JSON.stringify(value),
      Type: 'SecureString',
      Overwrite: true,
    }),
  );
}

/**
 * An entry's AWS access as it is stored. Keys and broker tokens an admin sent go to Parameter
 * Store, never into the settings; `hasKeys` and `tokenHash` say that one is stored. A secret is
 * kept only for the method it was stored for.
 */
async function storedAws(
  entry: Pick<Repository, 'id'>,
  aws: AwsInput | undefined,
  before: AwsAccess | undefined,
): Promise<AwsAccess> {
  if (!aws || aws.method === 'none') return { method: 'none' };
  const stored: AwsAccess = {
    method: aws.method,
    region: aws.region,
    profile: aws.profile?.trim() ?? '',
  };
  const kept = before?.method === aws.method ? before : undefined;
  if (aws.method === 'role') {
    stored.roleArn = aws.roleArn;
    if (!blank(aws.externalId)) stored.externalId = aws.externalId;
  }
  if (aws.method === 'keys') {
    if (!blank(aws.roleArn)) stored.roleArn = aws.roleArn;
    if (!blank(aws.accessKeyId))
      await storeSecret(entry, {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
      });
    stored.hasKeys = !blank(aws.accessKeyId) || kept?.hasKeys === true;
  }
  if (aws.method === 'broker') {
    stored.brokerUrl = aws.brokerUrl;
    if (aws.brokerToken && !blank(aws.brokerToken)) {
      await storeSecret(entry, { token: aws.brokerToken });
      stored.tokenHash = crypto
        .createHash('sha256')
        .update(aws.brokerToken)
        .digest('hex');
    } else stored.tokenHash = kept?.tokenHash;
  }
  return stored;
}

/** What is wrong with settings an admin sent, or undefined. */
function settingsError(settings: Record<string, unknown>) {
  if (!isList(settings.admins, LOGIN_PATTERN) || settings.admins.length === 0)
    return 'admins must be at least one GitHub user name';
  if (
    typeof settings.accessRule !== 'string' ||
    !ACCESS_RULES.includes(settings.accessRule)
  )
    return `accessRule must be one of ${ACCESS_RULES.join(', ')}`;
  if (!isList(settings.users, LOGIN_PATTERN))
    return 'users must be GitHub user names';
  if (
    settings.accessRule === 'organisation' &&
    !matches(LOGIN_PATTERN, settings.organisation)
  )
    return 'organisation must be a GitHub organisation name';
  if (!Array.isArray(settings.repositories))
    return 'repositories must be a list';
  const repositories = settings.repositories as Record<string, unknown>[];
  for (const repository of repositories) {
    if (
      typeof repository.label !== 'string' ||
      !repository.label.trim() ||
      repository.label.length > LABEL_MAX ||
      /[\p{Cc}]/u.test(repository.label)
    )
      return `every repository needs a name of at most ${LABEL_MAX} characters`;
    const where = repository.label;
    if (
      repository.id !== undefined &&
      !matches(ENTRY_ID_PATTERN, repository.id)
    )
      return `${where}: the entry id is not valid`;
    if (!matches(REPOSITORY_PATTERN, repository.name))
      return `${where}: the repository is named owner/name`;
    if (
      repository.users !== undefined &&
      !isList(repository.users, LOGIN_PATTERN)
    )
      return `${where}: who may use it must be GitHub user names`;
    if (!matches(BRANCH_PATTERN, repository.defaultBranch))
      return `${where}: the default branch is missing or not a branch name`;
    if (
      typeof repository.installCommand !== 'string' ||
      repository.installCommand.length > INSTALL_COMMAND_MAX
    )
      return `${where}: the install script must be text of at most ${INSTALL_COMMAND_MAX} characters`;
    if (repository.tasks !== undefined && typeof repository.tasks !== 'boolean')
      return `${where}: tasks must be true or false`;
    if (
      repository.github !== undefined &&
      !(APP ? ['app', 'token'] : ['app']).includes(repository.github as string)
    )
      return `${where}: github must be ${APP ? 'app or token' : 'app (personal tokens per repository need GitHub mode app)'}`;
    const awsProblem = awsError(
      (repository.aws ?? { method: 'none' }) as Record<string, unknown>,
    );
    if (awsProblem) return `${where}: ${awsProblem}`;
  }
  // Every label is text: the loop above checked it. People and workflows pick entries by it.
  const labels = repositories.map((entry) =>
    (entry.label as string).trim().toLowerCase(),
  );
  if (new Set(labels).size !== labels.length)
    return 'two repositories have the same name';
  const ids = repositories.flatMap((entry) => (entry.id ? [entry.id] : []));
  if (new Set(ids).size !== ids.length) return 'an entry is listed twice';
  return undefined;
}

/** Stores the installation's settings; a new entry must be reachable by the GitHub App. */
async function saveInstallation(event: APIGatewayProxyEventV2, user: string) {
  const body = JSON.parse(event.body || '{}') as Record<string, unknown>;
  const error = settingsError(body);
  if (error) return json(400, { error });
  const input = body as SettingsInput;
  const before = await installation();
  const beforeOf = (id: string | undefined) =>
    before.repositories.find((entry) => entry.id === id);
  for (const repository of input.repositories) {
    if (repository.id !== undefined && !beforeOf(repository.id))
      return json(400, {
        error: `${repository.label}: the entry was removed meanwhile; reload Settings`,
      });
    const was = beforeOf(repository.id)?.aws;
    const aws = repository.aws;
    if (
      aws?.method === 'keys' &&
      blank(aws.accessKeyId) &&
      !(was?.method === 'keys' && was.hasKeys)
    )
      return json(400, {
        error: `${repository.label}: give the access key id and the secret access key`,
      });
    if (
      aws?.method === 'broker' &&
      blank(aws.brokerToken) &&
      !(was?.method === 'broker' && was.tokenHash)
    )
      return json(400, {
        error: `${repository.label}: the broker has no token; choose the method again to make one`,
      });
  }
  const settings: Settings = {
    admins: input.admins,
    accessRule: input.accessRule,
    organisation: input.organisation ?? '',
    users: input.users,
    repositories: input.repositories.map((repository) => ({
      id: repository.id ?? crypto.randomBytes(6).toString('hex'),
      label: repository.label.trim(),
      name: repository.name,
      users: repository.users ?? [],
      ...(repository.github === 'token' ? { github: 'token' as const } : {}),
      defaultBranch: repository.defaultBranch,
      installCommand: repository.installCommand.trim(),
      tasks: repository.tasks === true,
    })),
  };
  if (!includesName(settings.admins, user))
    return json(400, { error: 'you cannot remove yourself from the admins' });
  // A new entry, or one whose repository or GitHub access changed, must be reachable that way.
  const changed = settings.repositories.filter((repository) => {
    const was = beforeOf(repository.id);
    return (
      !was || was.name !== repository.name || was.github !== repository.github
    );
  });
  for (const repository of changed) {
    const { reachable } = await askGitHub({
      action: 'reach',
      repository: repository.name,
      github: repository.github,
      login: user,
    });
    if (!reachable)
      return json(400, {
        error: `${repository.label}: ${unreachable(repository)}`,
      });
  }
  // Last, when nothing can refuse the save any more: this is where secrets are stored.
  for (const [index, repository] of settings.repositories.entries()) {
    repository.aws = await storedAws(
      repository,
      input.repositories[index]?.aws,
      beforeOf(repository.id)?.aws,
    );
  }
  // Secrets that nothing uses any more do not stay behind.
  for (const repository of before.repositories) {
    const now = settings.repositories.find(
      (entry) => entry.id === repository.id,
    );
    if (hasSecret(repository.aws) && !hasSecret(now?.aws)) {
      await ssm.send(
        new DeleteParameterCommand({ Name: secretPath(repository) }),
      );
    }
  }
  await dynamo.send(
    new PutItemCommand({
      TableName: SETTINGS_TABLE,
      Item: {
        id: { S: INSTALLATION_ID },
        value: { S: JSON.stringify(settings) },
        updatedBy: { S: user },
        updatedAt: { S: new Date().toISOString() },
      },
    }),
  );
  console.log(JSON.stringify({ event: 'settings-saved', login: user }));
  return json(200, settings);
}

/** The installation's settings, for its admins only (checked on every call). */
async function adminRoute(event: APIGatewayProxyEventV2, user: string) {
  const settings = await installation();
  if (!includesName(settings.admins, user))
    return json(403, { error: 'admins only' });
  const method = event.requestContext.http.method;
  // `aws`: what a project account needs to know to trust this installation.
  if (method === 'GET')
    return json(200, {
      ...settings,
      aws: { brokerRoleArn: TOKEN_ROLE_ARN, templatesUrl: TEMPLATES_URL },
      githubMode: GITHUB_MODE,
    });
  if (method === 'PUT') return saveInstallation(event, user);
  return json(405, { error: 'method not allowed' });
}

const ACTIONS_KEYS_REFRESH_MS = 60_000;
let actionsKeysPromise: Promise<JsonWebKey[]> | undefined;
let actionsKeysReadAt = 0;

/**
 * GitHub's public keys for the tokens of workflow runs. `refresh` reads them again, for a token
 * signed with a key that is not among them — at most once a minute, whatever tokens arrive.
 */
function actionsKeys(refresh?: boolean) {
  if (refresh && Date.now() - actionsKeysReadAt > ACTIONS_KEYS_REFRESH_MS)
    actionsKeysPromise = undefined;
  if (!actionsKeysPromise) actionsKeysReadAt = Date.now();
  actionsKeysPromise ??= fetch(`${ACTIONS_ISSUER}/.well-known/jwks`).then(
    async (response) => {
      if (!response.ok) throw new Error(`GitHub keys: ${response.status}`);
      return ((await response.json()) as { keys: JsonWebKey[] }).keys;
    },
  );
  return actionsKeysPromise;
}

/** The claims of a workflow run's token made out to this installation, or undefined. */
async function workflowClaims(token: string, audience: string) {
  const [headerPart, payloadPart, signaturePart, ...rest] = token.split('.');
  if (!headerPart || !payloadPart || !signaturePart || rest.length > 0)
    return undefined;
  let header: { alg?: unknown; kid?: unknown };
  let claims: WorkflowClaims;
  try {
    header = JSON.parse(
      Buffer.from(headerPart, 'base64url').toString(),
    ) as typeof header;
    claims = JSON.parse(
      Buffer.from(payloadPart, 'base64url').toString(),
    ) as WorkflowClaims;
  } catch {
    return undefined; // not a token
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string')
    return undefined;
  const find = (keys: JsonWebKey[]) =>
    keys.find((key) => key.kid === header.kid);
  const key = find(await actionsKeys()) ?? find(await actionsKeys(true));
  if (!key) return undefined;
  const signed = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerPart}.${payloadPart}`),
    crypto.createPublicKey({ key, format: 'jwk' }),
    Buffer.from(signaturePart, 'base64url'),
  );
  const now = Date.now() / 1000;
  const audiences = [claims.aud].flat();
  if (
    !signed ||
    claims.iss !== ACTIONS_ISSUER ||
    !audiences.includes(audience) ||
    typeof claims.exp !== 'number' ||
    claims.exp < now ||
    claims.nbf > now
  )
    return undefined;
  return claims;
}

/**
 * A task from a GitHub Actions workflow: a session for the workflow's own repository that
 * starts working on a prompt. The run's token is the credential. The session belongs to the
 * person who started the run, who needs the same rights as for a session of their own.
 */
async function tasksRoute(
  event: APIGatewayProxyEventV2,
  publicHost: string,
): Promise<Routed> {
  if (event.requestContext.http.method !== 'POST')
    return { response: json(405, { error: 'method not allowed' }) };
  const origin = `https://${publicHost}`;
  const claims = await workflowClaims(
    event.headers[ACTIONS_TOKEN_HEADER] ?? '',
    origin,
  );
  if (!claims)
    return {
      response: json(401, {
        error: `send a GitHub Actions token for the audience ${origin} in the ${ACTIONS_TOKEN_HEADER} header`,
      }),
    };
  const user = claims.actor;
  const refuse = (statusCode: number, error: string): Routed => ({
    user,
    response: json(statusCode, { error }),
  });
  if (!matches(LOGIN_PATTERN, user))
    return refuse(403, 'the workflow run has no GitHub user behind it');
  const input = JSON.parse(event.body || '{}') as Omit<
    SessionInput,
    'entry'
  > & {
    entry?: unknown; // the entry's name, when the repository has several that allow tasks
  };
  if (
    typeof input.prompt !== 'string' ||
    !input.prompt.trim() ||
    input.prompt.length > PROMPT_MAX
  )
    return refuse(
      400,
      `prompt must be text of at most ${PROMPT_MAX} characters`,
    );
  if (input.model !== undefined && !matches(MODEL_PATTERN, input.model))
    return refuse(400, 'model is named <provider>/<model>');
  if (input.entry !== undefined && typeof input.entry !== 'string')
    return refuse(400, 'entry is the name of a repository entry in Settings');
  const settings = await installation();
  const candidates = settings.repositories.filter(
    (entry) =>
      entry.tasks &&
      entry.name.toLowerCase() === String(claims.repository).toLowerCase(),
  );
  const named = input.entry?.trim().toLowerCase();
  const allowed = named
    ? candidates.find((entry) => entry.label.toLowerCase() === named)
    : candidates.length === 1
      ? candidates[0]
      : undefined;
  if (!allowed)
    return refuse(
      403,
      named
        ? `${claims.repository} has no entry named "${input.entry}" that may start tasks`
        : candidates.length > 1
          ? `several entries of ${claims.repository} may start tasks; name one with the action's entry input: ${candidates.map((entry) => entry.label).join(', ')}`
          : `${claims.repository} may not start tasks: an admin allows that per repository entry under Settings`,
    );
  if (!(await mayUse(user, settings)))
    return refuse(403, `${user} may not use this installation`);
  const { repository, error } = await sessionRepository(user, {
    entry: allowed.id,
  });
  if (error !== undefined) return refuse(403, error);
  const session = await createSession(
    user,
    await issueToken(user),
    { prompt: input.prompt, model: input.model },
    publicHost,
    repository,
  );
  console.log(
    JSON.stringify({
      event: 'task-started',
      login: user,
      repository: allowed.name,
      entry: allowed.id,
      workflow: claims.workflow_ref,
      run: claims.run_id,
    }),
  );
  return {
    user,
    response: json(201, {
      name: session.name,
      owner: user,
      repository: session.repository,
      branch: session.branch,
      url: `${origin}/sessions.html`,
    }),
  };
}

/** A release version's numbers and pre-release name: v1.2.0-rc.1 → [1, 2, 0], 'rc.1'. */
function versionParts(version: string) {
  const [numbers = '', pre] = version.slice(1).split('-', 2);
  return { numbers: numbers.split('.').map(Number), pre };
}

/** Orders release versions: v1.10.0 after v1.9.0, and v1.2.0-rc.1 before v1.2.0. */
function compareVersions(a: string, b: string): number {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i++) {
    const difference = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (difference) return difference;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1;
  if (y.pre === undefined) return -1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true });
}

/** Whether an entry of `releases.json` is a release this installation may switch to. */
function isRelease(entry: unknown): entry is Release {
  const release = entry as Partial<Release> | null;
  return (
    typeof release?.version === 'string' &&
    VERSION_PATTERN.test(release.version) &&
    typeof release.opencode === 'string' &&
    OPENCODE_PATTERN.test(release.opencode) &&
    typeof release.date === 'string' &&
    DATE_PATTERN.test(release.date) &&
    release.template ===
      `${RELEASES_ORIGIN}${release.version}/opencode-cloud.yaml` &&
    (release.notes === undefined ||
      (typeof release.notes === 'string' &&
        release.notes.startsWith('https://')))
  );
}

let releasesRead: { at: number; list: Promise<Release[]> } | undefined;

/**
 * The published releases, newest first, from `releases.json` in the release bucket (written by
 * release.sh). Kept for a few minutes; a failed read is not kept.
 */
function releases(): Promise<Release[]> {
  if (releasesRead && Date.now() - releasesRead.at < RELEASES_MAX_AGE_MS)
    return releasesRead.list;
  const list = fetch(`${RELEASES_ORIGIN}releases.json`)
    .then(async (response) => {
      if (!response.ok) throw new Error(`releases.json: ${response.status}`);
      const { releases: entries } = (await response.json()) as {
        releases?: unknown;
      };
      if (!Array.isArray(entries) || !entries.every(isRelease))
        throw new Error('releases.json: an entry is not a release');
      return entries.toSorted((a, b) => compareVersions(b.version, a.version));
    })
    .catch((error: unknown) => {
      releasesRead = undefined;
      throw error;
    });
  releasesRead = { at: Date.now(), list };
  return list;
}

async function stack(): Promise<Stack> {
  const { Stacks } = await cloudFormation.send(
    new DescribeStacksCommand({ StackName: STACK_ID }),
  );
  return present(Stacks?.[0], 'stack');
}

/**
 * The last switch to another release, while it runs or when it failed (CloudFormation rolled
 * it back); undefined when there is none or it is done.
 */
async function updateState() {
  const { Item } = await dynamo.send(
    new GetItemCommand({
      TableName: SETTINGS_TABLE,
      Key: { id: { S: UPDATE_ID } },
    }),
  );
  if (!Item) return undefined;
  const target = (Item as UpdateItem).target.S;
  const { StackStatus: status, StackStatusReason: reason } = await stack();
  if (status?.endsWith('_IN_PROGRESS')) return { target, state: 'running' };
  if (target !== RELEASE_VERSION && status && ROLLED_BACK.includes(status))
    return { target, state: 'failed', reason };
  return undefined;
}

/**
 * What this installation runs, for everyone. A release also gets the published releases and the
 * state of a switch to another one; a build of its own updates from its repository.
 */
async function versionRoute(event: APIGatewayProxyEventV2) {
  if (event.requestContext.http.method !== 'GET')
    return json(405, { error: 'method not allowed' });
  const installed = {
    version: RELEASE_VERSION || undefined,
    build: RELEASE_BUILD,
    opencode: OPENCODE_VERSION,
  };
  if (!RELEASE_VERSION) return json(200, { installed });
  const [list, update] = await Promise.all([releases(), updateState()]);
  return json(200, {
    installed,
    releases: list.map((release) => ({
      ...release,
      newer: compareVersions(release.version, RELEASE_VERSION) > 0,
    })),
    update,
  });
}

/**
 * An admin switches the installation to another published release, newer or older: a stack
 * update with that release's template, every parameter kept, run as the updater role.
 * CloudFormation runs it on its own; this answers when it has started.
 */
async function updateRoute(event: APIGatewayProxyEventV2, user: string) {
  if (event.requestContext.http.method !== 'POST')
    return json(405, { error: 'method not allowed' });
  if (!RELEASE_VERSION)
    return json(400, {
      error:
        'This installation is built from its repository: it updates from there.',
    });
  const { version } = JSON.parse(event.body || '{}') as { version?: unknown };
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version))
    return json(400, { error: 'version must be a release, like v1.2.0' });
  if (version === RELEASE_VERSION)
    return json(400, { error: `${version} is installed already` });
  const release = (await releases()).find((each) => each.version === version);
  if (!release)
    return json(400, { error: `${version} is not a published release` });
  const current = await stack();
  if (current.StackStatus?.endsWith('_IN_PROGRESS'))
    return json(409, {
      error: `The installation is being changed already (${current.StackStatus}). Try again when that has ended.`,
    });
  try {
    // Every parameter the release's template has keeps its value; one it adds takes its default.
    const summary = await cloudFormation.send(
      new GetTemplateSummaryCommand({ TemplateURL: release.template }),
    );
    const kept = new Set(
      (current.Parameters ?? []).map(({ ParameterKey }) => ParameterKey),
    );
    await cloudFormation.send(
      new UpdateStackCommand({
        StackName: STACK_ID,
        TemplateURL: release.template,
        Parameters: (summary.Parameters ?? [])
          .filter(({ ParameterKey }) => kept.has(ParameterKey))
          .map(({ ParameterKey }) => ({
            ParameterKey,
            UsePreviousValue: true,
          })),
        Capabilities: summary.Capabilities,
        RoleARN: UPDATER_ROLE_ARN,
      }),
    );
  } catch (error) {
    // CloudFormation refused the template or its parameters: the admin sees why.
    if ((error as Error).name !== 'ValidationError') throw error;
    console.log(
      JSON.stringify({
        event: 'update-refused',
        login: user,
        to: version,
        message: (error as Error).message,
      }),
    );
    return json(400, { error: `CloudFormation: ${(error as Error).message}` });
  }
  await dynamo.send(
    new PutItemCommand({
      TableName: SETTINGS_TABLE,
      Item: {
        id: { S: UPDATE_ID },
        target: { S: version },
        from: { S: RELEASE_VERSION },
        by: { S: user },
        at: { S: new Date().toISOString() },
      },
    }),
  );
  console.log(
    JSON.stringify({
      event: 'update-started',
      login: user,
      from: RELEASE_VERSION,
      to: version,
    }),
  );
  return json(202, { target: version });
}

/** One log line per request: what was asked, the answer, and who asked (no secrets). */
function logRequest(
  event: APIGatewayProxyEventV2,
  statusCode: number | undefined,
  login: string | undefined,
) {
  console.log(
    JSON.stringify({
      event: 'request',
      method: event.requestContext.http.method,
      path: event.rawPath,
      statusCode,
      login,
    }),
  );
}

async function route(
  event: APIGatewayProxyEventV2,
  publicHost: string,
): Promise<Routed> {
  const path = event.rawPath;
  if (path === '/auth/login')
    return { response: await startLogin(event, publicHost) };
  if (path === '/auth/callback') return { response: await finishLogin(event) };
  if (path === '/auth/token') return { response: await tokenLogin(event) };
  if (path === '/api/tasks') return tasksRoute(event, publicHost);
  const user = await readLogin(event);
  if (!user) return { response: json(401, { error: 'not logged in' }) };
  if (path === '/auth/refresh') {
    const cookies = [cookie('oc_jwt', await issueToken(user), TOKEN_SECONDS)];
    return { user, response: json(200, { login: user }, cookies) };
  }
  if (path === '/api/settings')
    return { user, response: await saveSettings(event, user) };
  if (path === '/api/github-token')
    return { user, response: await githubTokenRoute(event, user) };
  if (path === '/api/admin/settings')
    return { user, response: await adminRoute(event, user) };
  if (path === '/api/version')
    return { user, response: await versionRoute(event) };
  if (path === '/api/admin/update') {
    const settings = await installation();
    const response = includesName(settings.admins, user)
      ? await updateRoute(event, user)
      : json(403, { error: 'admins only' });
    return { user, response };
  }
  if (path === '/api/admin/keys' || path.startsWith('/api/admin/keys/')) {
    const settings = await installation();
    const response = includesName(settings.admins, user)
      ? await keysRoute(event, SHARED_ENV_PATH, path.split('/')[4])
      : json(403, { error: 'admins only' });
    return { user, response };
  }
  if (path === '/api/keys' || path.startsWith('/api/keys/')) {
    const response = await keysRoute(
      event,
      `${USER_ENV_PATH}/${user}`,
      path.split('/')[3],
    );
    return { user, response };
  }
  if (path === '/api/sessions' || path.startsWith('/api/sessions/')) {
    return { user, response: await sessionsRoute(event, user, publicHost) };
  }
  return { user, response: json(404, { error: 'not found' }) };
}

export const handler = async (
  event: APIGatewayProxyEventV2,
): Promise<PortalResponse> => {
  const publicHost = event.headers['x-public-host'];
  if (!publicHost) return json(400, { error: 'missing public host' });
  try {
    const { user, response } = await route(event, publicHost);
    logRequest(event, response.statusCode, user);
    return response;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'error',
        path: event.rawPath,
        message: (error as Error).message,
      }),
    );
    throw error;
  }
};
