// Everything that needs GitHub credentials or the model keys. Where a GitHub token comes from
// (its source): `app` (a GitHub App's 1-hour installation token for one repository), `own` (the
// token the person stored) or `shared` (one shared token). GITHUB_MODE decides it: `app` uses the
// App, except for repositories that Settings marks "personal tokens"; `token` always the
// person's own; `oauth` always the shared one.
// - Session VMs call the Function URL (IAM auth). All VMs share one role, so a VM also sends
//   its session's secret; it then gets what belongs to that session only: a GitHub token for
//   the session's repository (want: 'github'), or the shared model keys overlaid with its
//   owner's own (want: 'env'), or short-lived AWS credentials for the project account of the
//   session's repository entry (want: 'aws') — long-lived AWS keys never reach a VM.
// - The portal invokes the function directly to ask what a GitHub user may do:
//   { action: 'permission', repository, login }, { action: 'member', organisation, login } or
//   { action: 'reach', repository, login }.
import crypto from 'node:crypto';
import type { LambdaFunctionURLEvent } from 'aws-lambda';
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import {
  GetParameterCommand,
  GetParametersByPathCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import {
  AssumeRoleCommand,
  GetSessionTokenCommand,
  STSClient,
} from '@aws-sdk/client-sts';

type GithubMode = 'app' | 'token' | 'oauth';

type TokenSource = 'app' | 'own' | 'shared';

type GithubInit = RequestInit & { token?: string };

type GithubToken = { token: string; expires_at: string };

type GithubInstallation = { id: number };

/** GitHub's answer about a repository (own token) or about a collaborator's permission. */
type GithubPermissions = {
  permissions?: { push?: boolean };
  user?: { permissions?: { push?: boolean } };
};

type StoredParameter = { Name: string; Value: string };

/** How an entry's sessions get AWS credentials, as the Settings page stored it. */
type AwsAccess = {
  method: string;
  roleArn?: string;
  externalId?: string;
  brokerUrl?: string;
};

/**
 * An entry of the repository list (portal: Repository). `id` is missing on one saved before
 * entries had ids: its repository is its id. `users`: who besides the admins may use it (all,
 * when empty). `github: 'token'`: mode app, it uses the people's own tokens, not the App.
 */
type AllowedRepository = {
  id?: string;
  name: string;
  users?: string[];
  github?: string;
  aws?: AwsAccess;
};

type InstallationSettings = {
  admins: string[];
  repositories: AllowedRepository[];
};

/** The settings-table item of the installation; `value` is JSON with the repositories. */
type SettingsItem = { value: { S: string } };

/** A session's record in the sessions table (the attributes used here). */
type SessionRecord = {
  login: { S: string };
  entry?: { S: string }; // the repository entry's id; none: from before entries had ids
  repository?: { S: string }; // none: a session without a repository
  secretHash?: { S?: string };
};

/** What a session VM sends; every field is checked before use. */
type SessionRequest = {
  user?: unknown;
  id?: unknown;
  secret?: unknown;
  want?: unknown;
};

/** The stored keys of an IAM user of the project account. */
type AwsKeys = { accessKeyId: string; secretAccessKey: string };

/** The stored token of a broker in the project account. */
type BrokerSecret = { token: string };

type AwsCredentials = {
  AccessKeyId: string;
  SecretAccessKey: string;
  SessionToken: string;
  Expiration: Date;
};

/** Credentials as the AWS CLI's credential_process reads them (also what a broker answers). */
type ProcessCredentials = {
  Version: 1;
  AccessKeyId: string;
  SecretAccessKey: string;
  SessionToken: string;
  Expiration: string;
};

/**
 * The portal's direct invocations; they carry no `requestContext`. `github` is the repository's
 * setting (the portal sends it, as a repository being added is not saved yet).
 */
type PortalQuestion = { requestContext?: undefined } & (
  | { action: 'reach'; repository: string; github?: string; login: string }
  | { action: 'permission'; repository: string; github?: string; login: string }
  | { action: 'member'; organisation: string; login: string }
);

type TokenEvent = LambdaFunctionURLEvent | PortalQuestion;

const env = process.env;
if (
  !env.SETTINGS_TABLE ||
  !env.SESSIONS_TABLE ||
  !env.SHARED_ENV_PATH ||
  !env.USER_ENV_PATH ||
  !env.AWS_KEYS_PATH
) {
  throw new Error(
    'SETTINGS_TABLE, SESSIONS_TABLE, SHARED_ENV_PATH, USER_ENV_PATH and AWS_KEYS_PATH are required',
  );
}
const SETTINGS_TABLE = env.SETTINGS_TABLE;
const SESSIONS_TABLE = env.SESSIONS_TABLE;
const SHARED_ENV_PATH = env.SHARED_ENV_PATH;
const USER_ENV_PATH = env.USER_ENV_PATH;
const AWS_KEYS_PATH = env.AWS_KEYS_PATH;
// Checked right below: the mode is one of the three, and the variables of that mode are set.
// The variables of the other modes may be missing; only their own mode's code reads them.
const GITHUB_MODE = env.GITHUB_MODE as GithubMode;
const CLIENT_ID_PARAMETER = env.CLIENT_ID_PARAMETER as string;
const PRIVATE_KEY_PARAMETER = env.PRIVATE_KEY_PARAMETER as string;
const SHARED_TOKEN_PARAMETER = env.SHARED_TOKEN_PARAMETER as string;
const USER_TOKEN_PATH = env.USER_TOKEN_PATH as string;
const MODE_NEEDS: Record<GithubMode, Record<string, string | undefined>> = {
  app: { CLIENT_ID_PARAMETER, PRIVATE_KEY_PARAMETER, USER_TOKEN_PATH },
  token: { USER_TOKEN_PATH },
  oauth: { SHARED_TOKEN_PARAMETER },
};
if (!MODE_NEEDS[GITHUB_MODE]) {
  throw new Error('GITHUB_MODE must be app, token or oauth');
}
for (const [name, value] of Object.entries(MODE_NEEDS[GITHUB_MODE])) {
  if (!value)
    throw new Error(`${name} is required when GITHUB_MODE is ${GITHUB_MODE}`);
}

const AWS_SECONDS = 3600; // how long a session's AWS credentials last
const STORED_TOKEN_SECONDS = 3600; // how long a VM keeps a stored token before asking again
const INSTALLATION_ID = 'installation'; // the settings-table item the admin page writes
const dynamo = new DynamoDBClient();
const ssm = new SSMClient();
const sts = new STSClient();

async function parameter(name: string): Promise<string> {
  const result = await ssm.send(
    new GetParameterCommand({ Name: name, WithDecryption: true }),
  );
  return (result.Parameter as StoredParameter).Value;
}

/**
 * A parameter read once per Lambda start. A failed read is not kept, so storing a missing
 * parameter takes effect on the next request.
 */
function cached(name: string): () => Promise<string> {
  let promise: Promise<string> | undefined;
  return () => {
    promise ??= parameter(name).catch((error: unknown) => {
      promise = undefined;
      throw error;
    });
    return promise;
  };
}

// The App's Client ID is the JWT's issuer (GitHub accepts it in place of the App ID).
const clientId = cached(CLIENT_ID_PARAMETER);
const privateKey = cached(PRIVATE_KEY_PARAMETER);

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

async function appJwt(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: await clientId() })}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(unsigned)
    .sign(await privateKey(), 'base64url');
  return `${unsigned}.${signature}`;
}

/** Calls GitHub; `authorization` is the App's own JWT unless a token is given. */
async function githubResponse(
  path: string,
  init: GithubInit = {},
): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    redirect: 'manual',
    headers: {
      authorization: `Bearer ${init.token ?? (await appJwt())}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'opencode-cloud',
    },
  });
}

async function github<T>(path: string, init?: GithubInit): Promise<T> {
  const response = await githubResponse(path, init);
  if (!response.ok) {
    throw new Error(
      `GitHub ${path} failed: ${response.status} ${await response.text()}`,
    );
  }
  return response.json() as Promise<T>;
}

/** A 1-hour token of the App installation that covers `owner` (an account or organisation). */
async function installationToken(
  installationPath: string,
  repositories?: (string | undefined)[],
): Promise<GithubToken> {
  const found = await githubResponse(`${installationPath}/installation`);
  if (found.status === 404) throw new NotInstalled(installationPath);
  if (!found.ok)
    throw new Error(
      `GitHub ${installationPath}/installation failed: ${found.status} ${await found.text()}`,
    );
  const installation = (await found.json()) as GithubInstallation;
  return github<GithubToken>(
    `/app/installations/${installation.id}/access_tokens`,
    {
      method: 'POST',
      body: JSON.stringify({ repositories }),
    },
  );
}

/** The installation's admins and repository entries, as the Settings page stored them. */
async function installationSettings(): Promise<InstallationSettings> {
  const result = await dynamo.send(
    new GetItemCommand({
      TableName: SETTINGS_TABLE,
      Key: { id: { S: INSTALLATION_ID } },
    }),
  );
  if (!result.Item) return { admins: [], repositories: [] };
  return JSON.parse(
    (result.Item as SettingsItem).value.S,
  ) as InstallationSettings;
}

const includesName = (list: string[], name: string) =>
  list.some((entry) => entry.toLowerCase() === name.toLowerCase());

/**
 * The session's repository entry, while its owner may still use it: an entry an admin removed,
 * or one that no longer lists the owner, gives its sessions nothing any more. A session from
 * before entries had ids names its repository, which is then also the entry's id.
 */
async function sessionEntry(session: SessionRecord) {
  const id = session.entry?.S ?? session.repository?.S;
  if (!id) return undefined;
  const { admins = [], repositories } = await installationSettings();
  const entry = repositories.find((each) => (each.id ?? each.name) === id);
  const login = session.login.S;
  const allowed =
    !entry?.users?.length ||
    includesName(entry.users, login) ||
    includesName(admins, login);
  return entry && allowed ? entry : undefined;
}

function answer(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

/** The person has no stored GitHub token (never stored, or removed after a refused sign-in). */
class NoUserToken extends Error {}

/** The GitHub App is not installed on the repository or organisation. */
class NotInstalled extends Error {}

/** Where the GitHub token for a repository comes from; `setting` is the repository's `github`. */
function tokenSource(setting?: string): TokenSource {
  if (GITHUB_MODE === 'token') return 'own';
  if (GITHUB_MODE === 'oauth') return 'shared';
  return setting === 'token' ? 'own' : 'app';
}

/**
 * The GitHub token from `source` that acts for `login`: for a repository (`repository`) or for
 * an organisation (`organisation`).
 */
async function githubToken({
  login,
  source,
  repository,
  organisation,
}: {
  login: string;
  source: TokenSource;
  repository?: string;
  organisation?: string;
}): Promise<GithubToken> {
  if (source === 'app') {
    return repository
      ? installationToken(`/repos/${repository}`, [repository.split('/')[1]])
      : installationToken(`/orgs/${organisation}`);
  }
  const token =
    source === 'own'
      ? await parameter(`${USER_TOKEN_PATH}/${login}`).catch(
          (error: unknown) => {
            if ((error as Error).name === 'ParameterNotFound')
              throw new NoUserToken(login);
            throw error;
          },
        )
      : await parameter(SHARED_TOKEN_PARAMETER);
  // A stored token does not say when it ends; the VM asks again after an hour.
  const expires = new Date(Date.now() + STORED_TOKEN_SECONDS * 1000);
  return { token, expires_at: expires.toISOString() };
}

/**
 * Whether the GitHub user may push to the repository. `rejected`: GitHub no longer accepts the
 * person's own token (token mode), so they must sign in again.
 */
async function mayPush(
  repository: string,
  login: string,
  source: TokenSource,
): Promise<{ push: boolean; rejected?: boolean }> {
  let token: string;
  try {
    ({ token } = await githubToken({ login, source, repository }));
  } catch (error) {
    if (error instanceof NoUserToken) return { push: false, rejected: true };
    // The App was removed from the repository: nobody can work on it, the others still can.
    if (error instanceof NotInstalled) return { push: false };
    throw error;
  }
  // A person's own token is asked what it may do; the App or the shared token asks about the person.
  const path =
    source === 'own'
      ? `/repos/${repository}`
      : `/repos/${repository}/collaborators/${encodeURIComponent(login)}/permission`;
  const response = await githubResponse(path, { token });
  if (response.status === 404) return { push: false }; // not visible, or not a collaborator
  if (response.status === 401 && source === 'own')
    return { push: false, rejected: true };
  if (!response.ok) {
    throw new Error(
      `GitHub permission of ${login} on ${repository} failed: ${response.status} ${await response.text()}`,
    );
  }
  const found = (await response.json()) as GithubPermissions;
  const permissions =
    source === 'own' ? found.permissions : found.user?.permissions;
  return { push: permissions?.push === true };
}

/**
 * Whether the installation can work on the repository: the App is installed on it, or the token
 * that will act for `login` can see it.
 */
async function canReach(
  repository: string,
  login: string,
  source: TokenSource,
): Promise<boolean> {
  let token: string;
  try {
    ({ token } = await githubToken({ login, source, repository }));
  } catch (error) {
    if (error instanceof NoUserToken || error instanceof NotInstalled)
      return false;
    throw error;
  }
  const response = await githubResponse(`/repos/${repository}`, { token });
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(
      `GitHub ${repository} failed: ${response.status} ${await response.text()}`,
    );
  }
  return true;
}

/**
 * Whether the GitHub user belongs to the organisation. Who asks must be able to see its
 * members: the App installed on it with "Members: read", the person's own token, or the shared
 * token of a member.
 */
async function isMember(organisation: string, login: string): Promise<boolean> {
  const { token } = await githubToken({
    login,
    source: tokenSource(),
    organisation,
  });
  const response = await githubResponse(
    `/orgs/${organisation}/members/${encodeURIComponent(login)}`,
    { token },
  );
  // 204: a member. 404: not one. 302: who asks may not see the organisation's members; with a
  // person's own token that means they are not a member themselves.
  if (response.status === 204) return true;
  if (response.status === 404) return false;
  if (response.status === 302 && tokenSource() === 'own') return false;
  throw new Error(
    `GitHub membership of ${login} in ${organisation} failed: ${response.status}; the installation's GitHub access cannot read the organisation's members`,
  );
}

/** The session's record when the caller knows its secret, else undefined. */
async function provenSession({
  user,
  id,
  secret,
}: SessionRequest): Promise<SessionRecord | undefined> {
  if (
    typeof user !== 'string' ||
    typeof id !== 'string' ||
    typeof secret !== 'string'
  )
    return undefined;
  const result = await dynamo.send(
    new GetItemCommand({
      TableName: SESSIONS_TABLE,
      Key: { login: { S: user }, id: { S: id } },
    }),
  );
  const session = result.Item as SessionRecord | undefined;
  const expected = session?.secretHash?.S;
  if (!expected) return undefined;
  const given = crypto.createHash('sha256').update(secret).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))
    ? session
    : undefined;
}

async function repositoryToken(session: SessionRecord) {
  const repository = session.repository?.S;
  if (!repository)
    return answer(404, { error: 'this session has no repository' });
  const allowed = await sessionEntry(session);
  if (allowed?.name !== repository)
    return answer(403, { error: 'repository not allowed' });
  let token: GithubToken;
  try {
    token = await githubToken({
      login: session.login.S,
      source: tokenSource(allowed.github),
      repository,
    });
  } catch (error) {
    if (error instanceof NoUserToken)
      return answer(403, { error: 'no GitHub token stored for you' });
    if (error instanceof NotInstalled)
      return answer(403, {
        error: 'the GitHub App is not installed on this repository',
      });
    throw error;
  }
  console.log(
    JSON.stringify({
      event: 'token',
      repository,
      expires_at: token.expires_at,
    }),
  );
  return answer(200, { token: token.token, expires_at: token.expires_at });
}

/** All parameters under a Parameter Store path as { <last path segment>: value }. */
async function parametersByPath(path: string): Promise<Record<string, string>> {
  const values: Record<string, string> = {};
  let nextToken: string | undefined;
  do {
    const page = await ssm.send(
      new GetParametersByPathCommand({
        Path: path,
        WithDecryption: true,
        NextToken: nextToken,
      }),
    );
    for (const entry of page.Parameters as StoredParameter[])
      // split() never returns an empty array, so there is always a last segment.
      values[entry.Name.split('/').pop() as string] = entry.Value;
    nextToken = page.NextToken;
  } while (nextToken);
  return values;
}

/** OpenCode's environment for the session: the shared model keys, overlaid with its owner's. */
async function sessionEnv(session: SessionRecord) {
  const [shared, own] = await Promise.all([
    parametersByPath(SHARED_ENV_PATH),
    parametersByPath(`${USER_ENV_PATH}/${session.login.S}`),
  ]);
  console.log(
    JSON.stringify({
      event: 'env',
      login: session.login.S,
      shared: Object.keys(shared),
      own: Object.keys(own),
    }),
  );
  return answer(200, { ...shared, ...own });
}

/** STS credentials in credential_process form. */
function processCredentials(credentials: AwsCredentials): ProcessCredentials {
  const { AccessKeyId, SecretAccessKey, SessionToken, Expiration } =
    credentials;
  return {
    Version: 1,
    AccessKeyId,
    SecretAccessKey,
    SessionToken,
    Expiration: Expiration.toISOString(),
  };
}

/**
 * Asks the broker in the project account for credentials, with the entry's token. The broker
 * decides the role; `session` only names the role session (CloudTrail shows it).
 */
async function brokerCredentials(
  url: string,
  token: string,
  session: string,
): Promise<ProcessCredentials> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ session }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(
      `the broker ${url} answered ${response.status}: ${(await response.text()).slice(0, 200)}`,
    );
  const credentials = (await response.json()) as Partial<ProcessCredentials>;
  if (
    credentials.Version !== 1 ||
    !credentials.AccessKeyId ||
    !credentials.SecretAccessKey ||
    !credentials.SessionToken ||
    !credentials.Expiration
  )
    throw new Error(`the broker ${url} answered without credentials`);
  return credentials as ProcessCredentials;
}

/**
 * Short-lived credentials for the project account of the session's repository entry, in the
 * form the AWS CLI's `credential_process` reads. By the entry's method:
 * - role: this function's own role assumes the entry's role (which trusts it; the external id
 *   only if one is set);
 * - broker: the broker Lambda in the project account hands them out, for the stored token;
 * - keys: the stored keys of an IAM user assume the entry's role, or, without a role, give
 *   session credentials with the user's own permissions.
 * (This account's signed tokens cannot be used: AWS refuses an identity provider for an STS
 * issuer of the same partition.)
 */
async function awsCredentials(session: SessionRecord) {
  const login = session.login.S;
  const entry = await sessionEntry(session);
  const access = entry?.aws;
  if (!entry || !access || access.method === 'none')
    return answer(404, {
      error: 'no AWS access is set up for this repository',
    });
  const id = entry.id ?? entry.name;
  const roleSession = `opencode-${login}`.slice(0, 64);
  const assume = (roleArn: string) =>
    new AssumeRoleCommand({
      RoleArn: roleArn,
      RoleSessionName: roleSession,
      DurationSeconds: AWS_SECONDS,
      ExternalId: access.externalId || undefined,
    });
  let credentials: ProcessCredentials;
  if (access.method === 'role') {
    const result = await sts.send(assume(access.roleArn as string));
    credentials = processCredentials(result.Credentials as AwsCredentials);
  } else if (access.method === 'broker') {
    const { token } = JSON.parse(
      await parameter(`${AWS_KEYS_PATH}/${id}`),
    ) as BrokerSecret;
    credentials = await brokerCredentials(
      access.brokerUrl as string,
      token,
      roleSession,
    );
  } else {
    const keys = JSON.parse(
      await parameter(`${AWS_KEYS_PATH}/${id}`),
    ) as AwsKeys;
    const user = new STSClient({ credentials: keys });
    const result = access.roleArn
      ? await user.send(assume(access.roleArn))
      : await user.send(
          new GetSessionTokenCommand({ DurationSeconds: AWS_SECONDS }),
        );
    credentials = processCredentials(result.Credentials as AwsCredentials);
  }
  console.log(
    JSON.stringify({
      event: 'aws',
      login,
      repository: entry.name,
      entry: id,
      method: access.method,
    }),
  );
  return answer(200, credentials);
}

async function fromSession(event: LambdaFunctionURLEvent) {
  const input = JSON.parse(event.body || '{}') as SessionRequest;
  const session = await provenSession(input);
  if (!session) return answer(403, { error: 'unknown session' });
  if (input.want === 'github') return repositoryToken(session);
  if (input.want === 'env') return sessionEnv(session);
  if (input.want === 'aws') return awsCredentials(session);
  return answer(400, { error: 'want must be github, env or aws' });
}

/** A call through the Function URL (a session VM), not a direct invocation by the portal. */
const isFunctionUrlEvent = (
  event: TokenEvent,
): event is LambdaFunctionURLEvent => Boolean(event.requestContext?.http);

export const handler = async (event: TokenEvent) => {
  if (isFunctionUrlEvent(event)) return fromSession(event);
  if (event.action === 'reach')
    return {
      reachable: await canReach(
        event.repository,
        event.login,
        tokenSource(event.github),
      ),
    };
  if (event.action === 'permission')
    return mayPush(event.repository, event.login, tokenSource(event.github));
  if (event.action === 'member')
    return { member: await isMember(event.organisation, event.login) };
  throw new Error(`unknown action: ${(event as { action?: string }).action}`);
};
