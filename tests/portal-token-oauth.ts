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
  repository?: string;
  aws?: unknown;
  repositories: { aws?: unknown }[];
};
/** The same for the token Lambda's answers to a session. */
type VmAnswer = { token?: string; AccessKeyId?: string };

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
const BROKER_TOKEN = 'broker-token-0123456789abcdef0123456789abcdef';
const brokerCalls: string[][] = [];
Object.assign(globalThis, {
  // Without options a call fails only where the stand-in reads one.
  fetch: async (url: string | URL, init = {} as FetchInit) => {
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
    if (url.includes('.lambda-url.')) {
      brokerCalls.push([url, init.headers.authorization, init.body]);
      return init.headers.authorization === `Bearer ${BROKER_TOKEN}`
        ? res(200, {
            Version: 1,
            AccessKeyId: 'ASIA-BROKER',
            SecretAccessKey: 's',
            SessionToken: 't',
            Expiration: new Date(Date.now() + 3600e3).toISOString(),
          })
        : res(401, { message: 'Unauthorized' });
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
  console.log(label.padEnd(44), JSON.stringify(value));
const vm = (
  init: RuntimeInit,
  want: string,
  change: Record<string, unknown> = {},
): Promise<[number, VmAnswer]> =>
  q(async () => {
    const r = await tokenLambda({
      requestContext: { http: {} },
      body: JSON.stringify({
        user: init.user,
        id: init.id,
        secret: init.secret,
        want,
        ...change,
      }),
    });
    return [r.statusCode, JSON.parse(r.body) as VmAnswer];
  });
/** The status, and the key id when credentials were handed out. */
const accessKeyOf = ([status, answer]: [number, VmAnswer]) => [
  status,
  answer.AccessKeyId ?? answer,
];

if (MODE === 'oauth') {
  // The Client ID is read from Parameter Store when needed; until it is stored, sign-in says so.
  show(
    'login page before the App is set up',
    await call('x', 'GET', '/auth/login'),
  );
  params.set('/test/client-id', 'client');
}
show('login page', await call('x', 'GET', '/auth/login'));
if (MODE === 'token') {
  show('bogus token', await signin('x', 'nope'));
  show('empty token', await signin('x', ' '));
}
show('first admin signs in', await signin('Boss', 'tok-boss'));
show('dev1 before settings', await signin('dev1', 'tok-dev1'));
if (MODE === 'token')
  show('  refused token not kept', !params.has('/tok/dev1'));
show('cookie works', (await call('Boss', 'GET', '/api/sessions'))[0]);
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
      installCommand: '',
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
  'save two repositories',
  (await call('Boss', 'PUT', '/api/admin/settings', base))[0],
);
show(
  'save unknown repository',
  await call('Boss', 'PUT', '/api/admin/settings', {
    ...base,
    repositories: [
      ...base.repositories,
      {
        label: 'zzz/none',
        name: 'zzz/none',
        defaultBranch: 'main',
        installCommand: '',
      },
    ],
  }),
);
await call('Boss', 'PUT', '/api/admin/settings', base);
show('dev1 signs in (push rule)', await signin('dev1', 'tok-dev1'));
show(
  'dev1 VM for web (no push)',
  await call('dev1', 'POST', '/api/sessions', { entry: entry('acme/web') }),
);
const made = await call('dev1', 'POST', '/api/sessions', {
  entry: entry('acme/api'),
});
show('dev1 VM for api', [made[0], made[1].repository]);
const init = lastInit();
const [tokenStatus, tokenAnswer] = await vm(init, 'github');
show('  VM asks for its GitHub token', [
  tokenStatus,
  tokenAnswer.token ?? tokenAnswer,
]);
show('  VM with wrong secret', await vm(init, 'github', { secret: 'x' }));
params.set('/e/SHARED', 's');
params.set('/u/dev1/OWN', 'o');
params.set('/u/dev2/OTHER', 'x');
show('  VM asks for its keys', await vm(init, 'env'));
show(
  'org rule saved',
  (
    await call('Boss', 'PUT', '/api/admin/settings', {
      ...base,
      accessRule: 'organisation',
      organisation: 'acme',
    })
  )[0],
);
show('org rule: dev2 (member) / dev1 (not)', [
  (await signin('dev2', 'tok-dev2'))[0],
  (await signin('dev1', 'tok-dev1'))[0],
]);
await call('Boss', 'PUT', '/api/admin/settings', base);
if (MODE === 'token') {
  revoked.add('tok-dev1');
  show(
    'revoked token: new VM',
    await call('dev1', 'POST', '/api/sessions', { entry: entry('acme/api') }),
  );
  show(
    'stored tokens',
    [...params.keys()].filter((k) => k.startsWith('/tok/')),
  );
  show(
    'signing key in table, not the client secret',
    tables.I.has('signing-key'),
  );
}
jar.forged = [
  `oc_session=Boss.${Math.floor(Date.now() / 1000) + 600}.${crypto.createHmac('sha256', 'guess').update('x').digest('base64url')}`,
];
show('forged cookie', (await call('forged', 'GET', '/api/sessions'))[0]);

// ---- AWS access per repository
/** The id of an entry that is saved already, so that a save keeps it (as Settings does). */
const savedId = (label: string) => {
  const id = entry(label);
  return id.startsWith('no entry') ? undefined : id;
};
const repo = (aws: object) => ({
  ...base,
  repositories: [
    { ...base.repositories[0], id: savedId('acme/api'), aws },
    { ...base.repositories[1], id: savedId('acme/web') },
  ],
});
const R = {
  roleArn: 'arn:aws:iam::222233334444:role/opencode-agent-x',
  region: 'eu-central-1',
  profile: 'proj',
};
show(
  'aws: bad role ARN',
  await call(
    'Boss',
    'PUT',
    '/api/admin/settings',
    repo({
      method: 'role',
      roleArn: 'nope',
      region: 'eu-central-1',
      externalId: 'abc',
    }),
  ),
);
show(
  'aws: role without external id',
  await call(
    'Boss',
    'PUT',
    '/api/admin/settings',
    repo({ method: 'role', ...R }),
  ),
);
show(
  'aws: oidc is no method',
  await call(
    'Boss',
    'PUT',
    '/api/admin/settings',
    repo({ method: 'oidc', ...R }),
  ),
);
show(
  'aws: keys without keys',
  await call(
    'Boss',
    'PUT',
    '/api/admin/settings',
    repo({ method: 'keys', ...R }),
  ),
);
show(
  'admin GET shows trust info',
  (await call('Boss', 'GET', '/api/admin/settings'))[1].aws,
);
const awsOf = async () =>
  (await call('Boss', 'GET', '/api/admin/settings'))[1].repositories.map(
    (r) => r.aws,
  );
// Boss: dev1's token is revoked above in token mode.
const newVm = async (label = 'acme/api', login = 'Boss') => {
  const before = runtimeCalls.length;
  const [status, answer] = await call(login, 'POST', '/api/sessions', {
    entry: entry(label),
  });
  if (runtimeCalls.length === before)
    throw new Error(`no VM started: ${status} ${JSON.stringify(answer)}`);
  return lastInit();
};
show('no AWS: VM asks', await vm(await newVm(), 'aws'));
show('  init.aws', lastInit().aws ?? null);
show(
  'save role',
  (
    await call(
      'Boss',
      'PUT',
      '/api/admin/settings',
      repo({ method: 'role', ...R, externalId: 'ext-1' }),
    )
  )[0],
);
const i2 = await newVm();
show('  init.aws', i2.aws);
show('  VM asks', accessKeyOf(await vm(i2, 'aws')));
show('  STS call', stsCalls.at(-1));
show(
  'save keys',
  (
    await call(
      'Boss',
      'PUT',
      '/api/admin/settings',
      repo({
        method: 'keys',
        ...R,
        accessKeyId: 'AKIAUSER000000000001',
        secretAccessKey: 'secret-access-key-of-the-user-0000000001',
      }),
    )
  )[0],
);
show('  stored settings (no keys in them)', await awsOf());
show(
  '  keys parameter',
  [...params.keys()].filter((k) => k.startsWith('/awskeys')),
);
show('  VM asks', accessKeyOf(await vm(i2, 'aws')));
show('  STS call', stsCalls.at(-1));
show(
  'save keys again without keys (kept)',
  (
    await call(
      'Boss',
      'PUT',
      '/api/admin/settings',
      repo({ method: 'keys', ...R }),
    )
  )[0],
);
show(
  'switch to none',
  (
    await call('Boss', 'PUT', '/api/admin/settings', repo({ method: 'none' }))
  )[0],
);
show(
  '  keys parameter removed',
  ![...params.keys()].some((k) => k.startsWith('/awskeys')),
);
show('  other repo VM cannot get it', await vm(i2, 'aws'));

// ---- Optional external id, keys without a role, and the broker in the project account
const save = async (aws: object) =>
  (await call('Boss', 'PUT', '/api/admin/settings', repo(aws)))[0];
const secrets = () =>
  [...params.keys()].filter((k) => k.startsWith('/awskeys'));
show('role without external id: save', await save({ method: 'role', ...R }));
const i3 = await newVm();
show('  VM asks', accessKeyOf(await vm(i3, 'aws')));
show('  STS call has no external id', stsCalls.at(-1));
const KEYS = {
  accessKeyId: 'AKIAUSER000000000001',
  secretAccessKey: 'secret-access-key-of-the-user-0000000001',
};
show(
  'keys without a role: save',
  await save({ method: 'keys', region: 'eu-central-1', roleArn: '', ...KEYS }),
);
const i4 = await newVm();
show('  VM asks', accessKeyOf(await vm(i4, 'aws')));
show('  STS call with the keys', stsCalls.at(-1));
show(
  'keys, half a key pair',
  await call(
    'Boss',
    'PUT',
    '/api/admin/settings',
    repo({
      method: 'keys',
      region: 'eu-central-1',
      accessKeyId: KEYS.accessKeyId,
    }),
  ),
);
const B = {
  method: 'broker',
  region: 'eu-central-1',
  brokerUrl: 'https://abc123.lambda-url.eu-central-1.on.aws/',
};
show(
  'broker: URL that is not a function URL',
  await call(
    'Boss',
    'PUT',
    '/api/admin/settings',
    repo({
      ...B,
      brokerUrl: 'https://evil.example.com/',
      brokerToken: BROKER_TOKEN,
    }),
  ),
);
show(
  'broker: no token yet',
  await call('Boss', 'PUT', '/api/admin/settings', repo(B)),
);
show(
  'broker: save with token',
  await save({ ...B, brokerToken: BROKER_TOKEN }),
);
show('  stored settings (hash only)', (await awsOf())[0]);
show(
  '  hash is the token SHA-256',
  ((await awsOf())[0] as { tokenHash?: string }).tokenHash ===
    crypto.createHash('sha256').update(BROKER_TOKEN).digest('hex'),
);
show('  secret replaced the keys', [
  secrets(),
  params.get(secrets()[0] ?? '')?.includes('token'),
]);
const i5 = await newVm();
show('  VM asks', accessKeyOf(await vm(i5, 'aws')));
show('  broker call (URL, auth, body)', brokerCalls.at(-1));
show('broker: saved again without token (kept)', await save(B));
show('  VM asks', accessKeyOf(await vm(i5, 'aws')));
const stored = secrets()[0] ?? '';
params.set(stored, JSON.stringify({ token: 'wrong' }));
show(
  '  broker refuses: VM asks',
  await vm(i5, 'aws').catch((e: Error) => ['threw', e.message]),
);
show('broker → role: save', await save({ method: 'role', ...R }));
show('  secret removed', secrets());

// ---- The same repository twice, one entry only for some people
const twice = {
  ...base,
  repositories: [
    { ...base.repositories[0], aws: { method: 'role', ...R } },
    {
      ...base.repositories[0],
      label: 'api: deploy',
      users: ['dev1'],
      aws: { ...B, brokerToken: BROKER_TOKEN },
    },
    base.repositories[1],
  ],
};
show(
  'save the same repository twice',
  (await call('Boss', 'PUT', '/api/admin/settings', twice))[0],
);
const entriesOf = async (login: string) =>
  (
    (await call(login, 'GET', '/api/sessions'))[1] as unknown as {
      entries: {
        label: string;
        repository: string;
        aws: string;
        limited: boolean;
      }[];
    }
  ).entries;
show('  Boss sees', await entriesOf('Boss'));
await signin('dev2', 'tok-dev2');
show('  dev2 sees', await entriesOf('dev2'));
const deploy = await newVm('api: deploy');
show('  Boss VM with "api: deploy"', [deploy.repository, deploy.aws]);
show(
  '  its session list label',
  (
    (await call('Boss', 'GET', '/api/sessions'))[1] as unknown as {
      sessions: { label: string }[];
    }
  ).sessions[0]?.label,
);
show('  VM asks (broker of that entry)', accessKeyOf(await vm(deploy, 'aws')));
const plain = await newVm('acme/api');
show('  VM of the other entry (role)', accessKeyOf(await vm(plain, 'aws')));
show(
  'two entries with the same name',
  await call('Boss', 'PUT', '/api/admin/settings', {
    ...twice,
    repositories: [
      twice.repositories[0],
      { ...twice.repositories[1], label: 'ACME/api ' },
    ],
  }),
);
show(
  'entry without a name',
  await call('Boss', 'PUT', '/api/admin/settings', {
    ...base,
    repositories: [{ ...base.repositories[0], label: ' ' }],
  }),
);
show(
  'unknown entry id',
  await call('Boss', 'PUT', '/api/admin/settings', {
    ...base,
    repositories: [{ ...base.repositories[0], id: 'feedfeedfeed' }],
  }),
);
const dev2Vm = await newVm('acme/web', 'dev2');
show(
  '  dev2 VM with "api: deploy" (not listed)',
  await call('dev2', 'POST', '/api/sessions', { entry: entry('api: deploy') }),
);
show('  dev2 VM of acme/web asks GitHub', (await vm(dev2Vm, 'github'))[0]);
// Settings sends the ids of saved entries: their sessions and secrets stay.
const withIds = (change: (label: string) => object = () => ({})) => ({
  ...twice,
  repositories: twice.repositories.map((r) => {
    const label = r?.label ?? '';
    return {
      ...r,
      id: savedId(label),
      ...(label === 'api: deploy' ? { aws: B } : {}),
      ...change(label),
    };
  }),
});
show(
  'save with ids (secrets kept)',
  (await call('Boss', 'PUT', '/api/admin/settings', withIds()))[0],
);
show(
  '  deploy VM still gets credentials',
  accessKeyOf(await vm(deploy, 'aws')),
);
show(
  'acme/web limited to dev1: save',
  (
    await call(
      'Boss',
      'PUT',
      '/api/admin/settings',
      withIds((label) => (label === 'acme/web' ? { users: ['dev1'] } : {})),
    )
  )[0],
);
show('  dev2 VM of acme/web asks GitHub, AWS', [
  await vm(dev2Vm, 'github'),
  await vm(dev2Vm, 'aws'),
]);
show(
  '  admin GET shows no token and no keys',
  !JSON.stringify(await call('Boss', 'GET', '/api/admin/settings')).includes(
    BROKER_TOKEN,
  ),
);
