// Token mode: the real portal handler and the real token Lambda handler wired together,
// with in-memory DynamoDB and Parameter Store and a stand-in for GitHub's API.
import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { SSMClient } from '@aws-sdk/client-ssm';
import { STSClient } from '@aws-sdk/client-sts';

type Attribute = { S: string };
type Item = { id: Attribute; login?: Attribute };
/** The fields the DynamoDB stand-in reads; each command carries only some of them. */
type DynamoCommand = {
  constructor: { name: string };
  input: {
    TableName: keyof typeof tables;
    Key: Record<string, Attribute>;
    Item: Item;
    ConditionExpression?: string;
    ExpressionAttributeValues: { ':login': Attribute };
  };
};
/** The same for Parameter Store. */
type SsmCommand = {
  constructor: { name: string };
  input: { Name: string; Value: string; Path: string };
};
/** The same for STS. */
type StsCommand = {
  constructor: { name: string };
  input: {
    Audience: string[];
    Tags: { Value: string }[];
    RoleArn: string;
    ExternalId?: string;
    WebIdentityToken?: string;
  };
};
/** The STS client of sts-stub.ts. */
type StsStandIn = {
  config?: { credentials?: () => Promise<{ accessKeyId: string }> };
};
type LambdaCommand = { input: { Payload: string } };
type FetchInit = { body: string; headers: { authorization: string } };
type RuntimeInit = Record<string, unknown>;
type PortalEvent = {
  rawPath: string;
  headers: Record<string, string>;
  cookies?: string[];
  queryStringParameters?: Record<string, string>;
  requestContext: { http: { method: string } };
  body?: string;
};
type PortalResponse = {
  statusCode: number;
  headers?: Record<string, string>;
  cookies?: string[];
  body?: string;
};
type PortalHandler = (event: PortalEvent) => Promise<PortalResponse>;
/** A session gets a status and a body; the portal's questions get answers that are only passed on. */
type TokenHandler = (
  event: unknown,
) => Promise<{ statusCode: number; body: string }>;
/** The fields the cases below read from the portal's answers. */
type Answer = {
  name: string;
  repositories: { tasks?: unknown }[];
  sessions: { name: string; repository: string }[];
};

const MODE = process.argv[2];
Object.assign(process.env, {
  GITHUB_MODE: MODE,
  USER_TOKEN_PATH: '/tok',
  SHARED_TOKEN_PARAMETER: '/shared-token',
  CLIENT_ID_PARAMETER: '/test/client-id',
  CLIENT_SECRET_PARAMETER: '/client-secret',
  SHARED_ENV_PATH: '/e',
  USER_ENV_PATH: '/u',
  FIRST_ADMIN: 'Boss',
  TOKEN_FUNCTION: 't',
  AUDIENCE: 'a',
  TABLE: 'T',
  STATUS_TABLE: 'S',
  SETTINGS_TABLE: 'I',
  SESSIONS_TABLE: 'T',
  AWS_KEYS_PATH: '/awskeys',
  AWS_AUDIENCE: 'aud-aws',
  AWS_ISSUER: 'https://issuer',
  TOKEN_ROLE_ARN: 'arn:aws:iam::1:role/broker',
  TEMPLATES_URL: 'https://bucket.s3.amazonaws.com/release',
  RUNTIME_ARN: 'arn:aws:bedrock-agentcore:eu-west-1:1:runtime/x',
  // A build of its own (deploy.sh): no release version, bucket or updater role.
  RELEASE_VERSION: '',
  RELEASE_BUCKET: '',
  UPDATER_ROLE_ARN: '',
  RELEASE_BUILD: 'opencode-cloud/0123456789abcdef',
  OPENCODE_VERSION: '2.6.3',
  STACK_ID: 'arn:aws:cloudformation:eu-west-1:1:stack/opencode-cloud/x',
  AWS_REGION: 'eu-west-1',
});
const tables = {
  T: new Map<string, Item>(),
  S: new Map<string, Item>(),
  I: new Map<string, Item>(),
};
const key = (k: Record<string, Attribute>) =>
  Object.values(k)
    .map((v) => v.S)
    .join('|');
Object.assign(DynamoDBClient.prototype, {
  send: async (c: DynamoCommand) => {
    const i = c.input,
      t = tables[i.TableName],
      n = c.constructor.name;
    if (n === 'GetItemCommand') return { Item: t.get(key(i.Key)) };
    if (n === 'PutItemCommand') {
      const k = i.Item.login ? `${i.Item.login.S}|${i.Item.id.S}` : i.Item.id.S;
      if (i.ConditionExpression && t.has(k))
        throw Object.assign(new Error('exists'), {
          name: 'ConditionalCheckFailedException',
        });
      t.set(k, i.Item);
      return {};
    }
    if (n === 'QueryCommand')
      return {
        Items: [...t.values()].filter(
          (x) => x.login?.S === i.ExpressionAttributeValues[':login'].S,
        ),
      };
    throw new Error(n);
  },
});
const params = new Map([
  ['/client-secret', 'secret'],
  ['/test/client-id', 'client'],
  ['/shared-token', 'tok-shared'],
]);
Object.assign(SSMClient.prototype, {
  send: async (c: SsmCommand) => {
    const i = c.input,
      n = c.constructor.name;
    if (n === 'GetParameterCommand') {
      if (!params.has(i.Name))
        throw Object.assign(new Error('nf'), { name: 'ParameterNotFound' });
      return { Parameter: { Value: params.get(i.Name) } };
    }
    if (n === 'PutParameterCommand') {
      params.set(i.Name, i.Value);
      return {};
    }
    if (n === 'DeleteParameterCommand') {
      params.delete(i.Name);
      return {};
    }
    if (n === 'GetParametersByPathCommand')
      return {
        Parameters: [...params]
          .filter(
            ([k]) =>
              k.startsWith(i.Path + '/') &&
              !k.slice(i.Path.length + 1).includes('/'),
          )
          .map(([Name, Value]) => ({ Name, Value })),
      };
    throw new Error(n);
  },
});
const stsCalls: string[][] = [];
Object.assign(STSClient.prototype, {
  send: async function (this: StsStandIn, c: StsCommand) {
    const n = c.constructor.name.replace('Command', '');
    const keys = this.config?.credentials
      ? (await this.config.credentials()).accessKeyId
      : 'own role';
    if (n === 'GetWebIdentityToken')
      return {
        WebIdentityToken:
          'jwt:' +
          c.input.Audience[0] +
          ':' +
          c.input.Tags.map((t) => t.Value).join(','),
      };
    stsCalls.push([
      n,
      keys,
      c.input.RoleArn,
      c.input.ExternalId ?? c.input.WebIdentityToken ?? '',
    ]);
    return {
      Credentials: {
        AccessKeyId: 'ASIA-' + n,
        SecretAccessKey: 's',
        SessionToken: 't',
        Expiration: new Date(Date.now() + 3600e3),
      },
    };
  },
});
// GitHub: tokens → owner and what they can push; the shared token belongs to "bot", a member of acme
const tokens: Record<string, string> = {
  'tok-boss': 'Boss',
  'tok-dev1': 'dev1',
  'tok-dev2': 'dev2',
  'tok-old': 'dev1',
  'tok-shared': 'bot',
};
const push: Record<string, string[]> = {
  'acme/api': ['Boss', 'dev1', 'bot'],
  'acme/web': ['dev2', 'bot'],
};
const orgMembers: Record<string, string[]> = { acme: ['dev2', 'bot', 'Boss'] };
const revoked = new Set<string>();
const res = (status: number, body: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const runtimeCalls: RuntimeInit[] = [];
Object.assign(globalThis, {
  // Without options a call fails only where the stand-in reads one.
  fetch: async (url: string | URL, init = {} as FetchInit) => {
    if (String(url).endsWith('/.well-known/jwks')) {
      jwksReads += 1;
      return res(200, { keys: published });
    }
    url = String(url);
    if (url.includes('bedrock-agentcore')) {
      runtimeCalls.push(JSON.parse(init.body) as RuntimeInit);
      return {
        ok: true,
        headers: new Map([
          [
            'x-amzn-bedrock-agentcore-runtime-session-endpoint-url',
            'https://8081--ep1.runtime.x/',
          ],
        ]),
      };
    }
    if (url.includes('login/oauth/access_token'))
      return res(200, {
        access_token:
          'oauth-' + (JSON.parse(init.body) as { code: string }).code,
      });
    const token = init.headers.authorization.slice(7);
    const path = url.replace('https://api.github.com', '');
    if (token.startsWith('oauth-'))
      return path === '/user'
        ? res(200, { login: token.slice(6) })
        : res(403, {});
    const who = tokens[token];
    if (!who || revoked.has(token))
      return res(401, { message: 'Bad credentials' });
    if (path === '/user') return res(200, { login: who });
    const repository = path.match(/^\/repos\/([^/]+\/[^/]+)$/)?.[1];
    if (repository) {
      const pushers = push[repository];
      return pushers
        ? res(200, { permissions: { push: pushers.includes(who) } })
        : res(404, {});
    }
    const collaborator = path.match(
      /^\/repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/,
    );
    if (collaborator) {
      const [, name = '', user = ''] = collaborator;
      const pushers = push[name];
      return pushers?.includes(who)
        ? res(200, { user: { permissions: { push: pushers.includes(user) } } })
        : res(404, {});
    }
    const membership = path.match(/^\/orgs\/([^/]+)\/members\/([^/]+)$/);
    if (membership) {
      const [, organisation = '', user = ''] = membership;
      const members = orgMembers[organisation];
      return !members?.includes(who)
        ? res(302, {})
        : res(members.includes(user) ? 204 : 404, {});
    }
    throw new Error('fetch ' + url);
  },
});
const { handler: tokenLambda } = (await import(
  new URL('../lambda/token/index.ts', import.meta.url).href
)) as { handler: TokenHandler };
Object.assign(LambdaClient.prototype, {
  send: async (c: LambdaCommand) => {
    try {
      return {
        Payload: Buffer.from(
          JSON.stringify(await tokenLambda(JSON.parse(c.input.Payload))),
        ),
      };
    } catch (e) {
      return {
        FunctionError: 'Unhandled',
        Payload: Buffer.from(
          JSON.stringify({ errorMessage: (e as Error).message }),
        ),
      };
    }
  },
});
const { handler } = (await import(
  new URL('../lambda/portal/index.ts', import.meta.url).href
)) as { handler: PortalHandler };
const logs = console.log;
const q = async <T>(f: () => Promise<T>): Promise<T> => {
  console.log = () => {
    // silenced while `f` runs
  };
  try {
    return await f();
  } finally {
    console.log = logs;
  }
};
const jar: Record<string, string[]> = {};
const raw = (
  login: string,
  method: string,
  rawPath: string,
  body?: object,
  extra: Partial<PortalEvent> = {},
) =>
  q(() =>
    handler({
      rawPath,
      headers: { 'x-public-host': 'h' },
      cookies: jar[login] ?? [],
      requestContext: { http: { method } },
      body: body && JSON.stringify(body),
      ...extra,
    }),
  );
const call = async (
  login: string,
  method: string,
  rawPath: string,
  body?: object,
): Promise<[number, Answer]> => {
  const r = await raw(login, method, rawPath, body);
  return [
    r.statusCode,
    r.body?.startsWith('{') ? JSON.parse(r.body) : r.headers?.location,
  ];
};
const keep = (login: string, r: PortalResponse) => {
  if (r.cookies) jar[login] = r.cookies.map((c) => c.split(';')[0] as string);
};
const signin = async (
  login: string,
  token: string,
): Promise<[number, unknown]> => {
  const r =
    MODE === 'token'
      ? await raw(login, 'POST', '/auth/token', { token })
      : await raw(login, 'GET', '/auth/callback', undefined, {
          cookies: ['oc_state=s'],
          queryStringParameters: { code: login, state: 's' },
        });
  keep(login, r);
  return [
    r.statusCode,
    r.body?.startsWith('{')
      ? JSON.parse(r.body)
      : (r.headers?.location ?? r.body?.match(/<h1>(.*?)<\/h1>/)?.[1]),
  ];
};
/** What the portal sent to the VM it started last. */
const lastInit = (): RuntimeInit => {
  const init = runtimeCalls.at(-1);
  if (!init) throw new Error('no VM was started');
  return init;
};
/** The id the portal gave the repository entry named `label` (the tests name entries after their repository). */
const entry = (label: string) =>
  (
    JSON.parse(
      (tables.I.get('installation') as unknown as { value: Attribute }).value.S,
    ) as { repositories: { id: string; label: string }[] }
  ).repositories.find((each) => each.label === label)?.id ??
  `no entry ${label}`;
const show = (label: string, value: unknown) =>
  console.log(label.padEnd(46), JSON.stringify(value));
// GitHub Actions stand-in: signs workflow tokens
var jwksReads = 0;
var published: object[] = [];
const pair = (kid: string) => {
  const k = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  published.push({ ...k.publicKey.export({ format: 'jwk' }), kid });
  return { kid, key: k.privateKey };
};
const k1 = pair('k1');
const other = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
}).privateKey;
const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (
  claims: Record<string, unknown>,
  {
    kid = 'k1',
    key: signingKey = k1.key,
    alg = 'RS256',
  }: { kid?: string; key?: crypto.KeyObject; alg?: string } = {},
) => {
  const now = Math.floor(Date.now() / 1000);
  const header = b({ alg, kid, typ: 'JWT' });
  const payload = b({
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'https://h',
    exp: now + 300,
    nbf: now - 5,
    repository: 'acme/api',
    actor: 'dev1',
    workflow_ref: 'acme/api/.github/workflows/t.yml@refs/heads/main',
    run_id: '1',
    ...claims,
  });
  const body = `${header}.${payload}`;
  const signature =
    alg === 'none'
      ? ''
      : crypto
          .sign('RSA-SHA256', Buffer.from(body), signingKey)
          .toString('base64url');
  return `${body}.${signature}`;
};
const task = async (
  token: string | undefined,
  body: object = { prompt: 'fix the bug' },
  method = 'POST',
): Promise<[number, Answer]> => {
  const r = await q(() =>
    handler({
      rawPath: '/api/tasks',
      headers: {
        'x-public-host': 'h',
        ...(token ? { 'x-github-token': token } : {}),
      },
      requestContext: { http: { method } },
      body: JSON.stringify(body),
    }),
  );
  return [r.statusCode, JSON.parse(r.body ?? '')];
};

await signin('Boss', 'tok-boss');
const base = {
  admins: ['Boss'],
  accessRule: 'push',
  organisation: '',
  users: [],
  repositories: [
    {
      label: 'acme/api',
      name: 'acme/api',
      defaultBranch: 'main',
      installCommand: 'npm ci',
      tasks: true,
    },
    {
      label: 'acme/web',
      name: 'acme/web',
      defaultBranch: 'main',
      installCommand: '',
    },
  ],
};
show(
  'tasks must be boolean',
  await call('Boss', 'PUT', '/api/admin/settings', {
    ...base,
    repositories: [{ ...base.repositories[0], tasks: 'yes' }],
  }),
);
show(
  'save settings',
  (await call('Boss', 'PUT', '/api/admin/settings', base))[0],
);
show(
  'stored switch',
  (await call('Boss', 'GET', '/api/admin/settings'))[1].repositories.map(
    (r) => r.tasks,
  ),
);
if (MODE === 'token') await signin('dev1', 'tok-dev1');
const before = runtimeCalls.length;
show('no token', await task(undefined));
show('not a token', await task('abc'));
show('GET', await task(jwt({}), undefined, 'GET'));
show('signed by another key', await task(jwt({}, { key: other })));
show('unknown key id', await task(jwt({}, { kid: 'zz', key: other })));
show('alg none', await task(jwt({}, { alg: 'none' })));
show('other audience', await task(jwt({ aud: 'https://elsewhere' })));
show('other issuer', await task(jwt({ iss: 'https://evil' })));
show('expired', await task(jwt({ exp: 1 })));
const good = jwt({});
const [header = '', claims = '', signature = ''] = good.split('.');
const tampered = [
  header,
  b({
    ...(JSON.parse(Buffer.from(claims, 'base64url').toString()) as object),
    actor: 'Boss',
  }),
  signature,
];
show('changed claims', await task(tampered.join('.')));
show('no prompt', await task(jwt({}), {}));
show('bad model', await task(jwt({}), { prompt: 'x', model: 'nomodel' }));
show(
  'repository without switch',
  await task(jwt({ repository: 'acme/web', actor: 'dev2' })),
);
show('repository not listed', await task(jwt({ repository: 'zzz/none' })));
show('actor without push', await task(jwt({ actor: 'dev2' })));
show('actor unknown', await task(jwt({ actor: 'stranger' })));
show('actor is a bot name', await task(jwt({ actor: 'dependabot[bot]' })));
show('nothing started so far', runtimeCalls.length === before);
const ok = await task(jwt({ repository: 'Acme/API' }), {
  prompt: 'fix the bug',
  model: 'openrouter/vendor/model-1',
});
show('task starts', ok);
const init = lastInit();
show('  init', [
  init.user,
  init.repository,
  init.prompt,
  init.model,
  init.installCommand,
  Boolean(init.secret),
]);
show(
  '  no password or id in answer',
  !('password' in ok[1]) && !('id' in ok[1]),
);
if (MODE !== 'token') await signin('dev1', 'tok-dev1');
show(
  '  in dev1 session list',
  (await call('dev1', 'GET', '/api/sessions'))[1].sessions.map((s) => [
    s.name === ok[1].name,
    s.repository,
  ]),
);
show(
  '  session proves itself',
  await q(async () => {
    const r = await tokenLambda({
      requestContext: { http: {} },
      body: JSON.stringify({
        user: init.user,
        id: init.id,
        secret: init.secret,
        want: 'github',
      }),
    });
    return r.statusCode;
  }),
);
const k2 = pair('k2');
show('new GitHub key is picked up', (await task(jwt({}, k2)))[0]);
show('key reads', jwksReads);
show('browser session unchanged (no model)', [
  (
    await call('dev1', 'POST', '/api/sessions', { entry: entry('acme/api') })
  )[0],
  lastInit().model,
  lastInit().prompt,
]);
// The same repository twice, both entries allowing tasks: the workflow names one.
show(
  'second entry of acme/api with tasks',
  (
    await call('Boss', 'PUT', '/api/admin/settings', {
      ...base,
      repositories: [
        { ...base.repositories[0], id: entry('acme/api') },
        {
          ...base.repositories[0],
          label: 'api: deploy',
          installCommand: 'make',
        },
        { ...base.repositories[1], id: entry('acme/web') },
      ],
    })
  )[0],
);
show('  no entry named', await task(jwt({})));
show(
  '  entry named',
  await task(jwt({}), { prompt: 'deploy', entry: 'API: Deploy' }),
);
show('  init of the named entry', lastInit().installCommand);
show('  unknown entry', await task(jwt({}), { prompt: 'x', entry: 'nope' }));
show('  entry not text', await task(jwt({}), { prompt: 'x', entry: 5 }));
show(
  '  entry of a repository without tasks',
  await task(jwt({ repository: 'acme/web' }), {
    prompt: 'x',
    entry: 'acme/web',
  }),
);
await call('Boss', 'PUT', '/api/admin/settings', {
  ...base,
  repositories: [
    { ...base.repositories[0], id: entry('acme/api'), users: ['dev2'] },
    { ...base.repositories[1], id: entry('acme/web') },
  ],
});
show('entry limited to someone else', await task(jwt({})));
await call('Boss', 'PUT', '/api/admin/settings', {
  ...base,
  repositories: [
    { ...base.repositories[0], id: entry('acme/api') },
    { ...base.repositories[1], id: entry('acme/web') },
  ],
});
if (MODE === 'token') {
  revoked.add('tok-dev1');
  show('actor with revoked own token', await task(jwt({})));
  params.delete('/tok/dev1');
  show('actor who never signed in', await task(jwt({})));
}
