// Runs the real portal handler with stand-in AWS clients and a stand-in for GitHub.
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
    ExpressionAttributeValues: { ':login': Attribute };
  };
};
type LambdaCommand = { input: { Payload: string } };
type SsmCommand = {
  constructor: { name: string };
  input: { Name: string; Value?: string };
};
/** What the portal asks the token Lambda. */
type Question = {
  action: string;
  repository: string;
  github?: string;
  login: string;
};
type FetchInit = { body: string };
type RuntimeInit = Record<string, unknown>;
type PortalEvent = {
  rawPath: string;
  headers: Record<string, string>;
  cookies: string[];
  queryStringParameters?: Record<string, string>;
  requestContext: { http: { method: string } };
  body?: string;
};
type PortalResponse = { statusCode: number; body?: string };
type PortalHandler = (event: PortalEvent) => Promise<PortalResponse>;
/** The fields the cases below read from an answer; a page is answered with its title instead. */
type Answer = {
  repository?: string;
  sessions: {
    name: string;
    repository: string;
    label: string;
    state: string;
  }[];
  entries: unknown;
  admin: unknown;
};

Object.assign(process.env, {
  AWS_KEYS_PATH: '/k',
  AWS_AUDIENCE: 'a',
  AWS_ISSUER: 'i',
  TOKEN_ROLE_ARN: 'r',
  TEMPLATES_URL: 'https://bucket.s3.amazonaws.com/release',
  GITHUB_MODE: 'app',
  SHARED_ENV_PATH: '/e',
  USER_ENV_PATH: '/u',
  CLIENT_ID_PARAMETER: '/test/client-id',
  CLIENT_SECRET_PARAMETER: 'p',
  USER_TOKEN_PATH: '/tok',
  FIRST_ADMIN: 'Boss',
  TOKEN_FUNCTION: 't',
  AUDIENCE: 'a',
  TABLE: 'T',
  STATUS_TABLE: 'S',
  SETTINGS_TABLE: 'I',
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
      t.set(
        i.Item.login ? `${i.Item.login.S}|${i.Item.id.S}` : i.Item.id.S,
        i.Item,
      );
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
// The App's values, and the people's own GitHub tokens (/tok/<login>; the portal never reads one).
const ownTokens = new Map<string, string>();
Object.assign(SSMClient.prototype, {
  send: async (c: SsmCommand) => {
    const n = c.constructor.name,
      name = c.input.Name;
    if (n === 'GetParameterCommand') return { Parameter: { Value: 'secret' } };
    if (n === 'PutParameterCommand' && name.startsWith('/tok/')) {
      ownTokens.set(name.slice(5), c.input.Value as string);
      return {};
    }
    if (n === 'DeleteParameterCommand' && name.startsWith('/tok/')) {
      if (!ownTokens.delete(name.slice(5)))
        throw Object.assign(new Error('nf'), { name: 'ParameterNotFound' });
      return {};
    }
    throw new Error(`${n} ${name}`);
  },
});
Object.assign(STSClient.prototype, {
  send: async () => ({ WebIdentityToken: 'jwt' }),
});
// GitHub as the token Lambda sees it
const pushers: Record<string, string[]> = {
  'acme/api': ['boss', 'dev1'],
  'acme/web': ['dev2'],
};
const members = new Set(['dev3']);
// A repository the App is not installed on: people reach it with their own tokens.
const personal: Record<string, string[]> = { 'solo/lib': ['boss', 'dev1'] };
const asked: Question[] = [];
const reply = (a: object) => ({ Payload: Buffer.from(JSON.stringify(a)) });
Object.assign(LambdaClient.prototype, {
  send: async (c: LambdaCommand) => {
    const q = JSON.parse(c.input.Payload) as Question;
    asked.push(q);
    const own = q.github === 'token';
    const hasToken = ownTokens.has(q.login);
    const allowed = (own ? personal : pushers)[q.repository];
    if (q.action === 'reach')
      return reply({ reachable: Boolean(allowed) && (!own || hasToken) });
    if (q.action === 'permission') {
      if (own && !hasToken) return reply({ push: false, rejected: true });
      // No App on the repository: the token Lambda answers that nobody may push.
      return reply({
        push: Boolean(allowed?.includes(q.login.toLowerCase())),
      });
    }
    return reply({ member: members.has(q.login.toLowerCase()) });
  },
});
let githubUser: string | undefined;
const runtimeCalls: RuntimeInit[] = [];
Object.assign(globalThis, {
  fetch: async (url: string | URL, init: FetchInit) => {
    url = String(url);
    if (url.includes('login/oauth/access_token'))
      return { json: async () => ({ access_token: 'gho' }) };
    if (url.endsWith('/user'))
      return { ok: true, json: async () => ({ login: githubUser }) };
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
    throw new Error('fetch ' + url);
  },
});
const { handler } = (await import(
  new URL('../lambda/portal/index.ts', import.meta.url).href
)) as { handler: PortalHandler };
const sign = (v: string) =>
  crypto.createHmac('sha256', 'secret').update(v).digest('base64url');
const cookieOf = (login: string) => {
  const p = `${login}.${Math.floor(Date.now() / 1000) + 600}`;
  return [`oc_session=${p}.${sign(p)}`, 'oc_jwt=jwt'];
};
const call = async (
  login: string,
  method: string,
  rawPath: string,
  body?: object,
): Promise<[number, Answer]> => {
  const r = await handler({
    rawPath,
    headers: { 'x-public-host': 'h' },
    cookies: login ? cookieOf(login) : [],
    requestContext: { http: { method } },
    body: body && JSON.stringify(body),
  });
  return [
    r.statusCode,
    r.body && r.body.startsWith('{')
      ? JSON.parse(r.body)
      : r.body?.match(/<h1>(.*?)<\/h1>/)?.[1],
  ];
};
const login = async (user: string) => {
  githubUser = user;
  const r = await handler({
    rawPath: '/auth/callback',
    headers: { 'x-public-host': 'h' },
    cookies: ['oc_state=s'],
    queryStringParameters: { code: 'c', state: 's' },
    requestContext: { http: { method: 'GET' } },
  });
  return r.statusCode === 302 ? 'in' : 'refused';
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
const logs = console.log;
const quiet = async <T>(f: () => Promise<T>): Promise<T> => {
  console.log = () => {
    // silenced while `f` runs
  };
  try {
    return await f();
  } finally {
    console.log = logs;
  }
};
const q = <T>(f: () => Promise<T>) => quiet(f);
/** The status, and the repository of the session when one was started. */
const repositoryOf = ([status, answer]: [number, Answer]) => [
  status,
  answer.repository ?? answer,
];
/** What the portal sent to the VM it started last. */
const lastInit = (): RuntimeInit => {
  const init = runtimeCalls.at(-1);
  if (!init) throw new Error('no VM was started');
  return init;
};

show('fresh install: first admin signs in', await q(() => login('boss')));
show('fresh install: someone else', await q(() => login('dev1')));
show(
  'non-admin reads admin settings',
  await q(() => call('dev1', 'GET', '/api/admin/settings')),
);
show(
  'admin reads defaults',
  await q(() => call('Boss', 'GET', '/api/admin/settings')),
);
show(
  'list for admin',
  (await q(() => call('Boss', 'GET', '/api/sessions')))[1],
);
show(
  'new VM, none chosen, none configured',
  await q(() => call('Boss', 'POST', '/api/sessions', {})),
);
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
      installCommand: ' npm ci ',
    },
  ],
};
show(
  'save: unreachable repository',
  await q(() =>
    call('Boss', 'PUT', '/api/admin/settings', {
      ...base,
      repositories: [
        {
          label: 'other/x',
          name: 'other/x',
          defaultBranch: 'main',
          installCommand: '',
        },
      ],
    }),
  ),
);
show(
  'save: bad name',
  await q(() =>
    call('Boss', 'PUT', '/api/admin/settings', {
      ...base,
      repositories: [
        {
          label: 'nope',
          name: 'nope',
          defaultBranch: 'main',
          installCommand: '',
        },
      ],
    }),
  ),
);
show(
  'save: removes self',
  await q(() =>
    call('Boss', 'PUT', '/api/admin/settings', { ...base, admins: ['dev1'] }),
  ),
);
show(
  'save: no admins',
  await q(() =>
    call('Boss', 'PUT', '/api/admin/settings', { ...base, admins: [] }),
  ),
);
show(
  'save: org rule without org',
  await q(() =>
    call('Boss', 'PUT', '/api/admin/settings', {
      ...base,
      accessRule: 'organisation',
    }),
  ),
);
show(
  'save: duplicate',
  await q(() =>
    call('Boss', 'PUT', '/api/admin/settings', {
      ...base,
      repositories: [
        base.repositories[0],
        { ...base.repositories[0], name: 'Acme/API' },
      ],
    }),
  ),
);
show(
  'save: one repository',
  await q(() => call('Boss', 'PUT', '/api/admin/settings', base)),
);
show('push rule: dev1 (pushes api)', await q(() => login('Dev1')));
show('push rule: dev2 (no allowed repo)', await q(() => login('dev2')));
show(
  'one repo: new VM without choosing',
  repositoryOf(await q(() => call('dev1', 'POST', '/api/sessions', {}))),
);
show(
  '  init sent to the VM',
  (({ repository, defaultBranch, installCommand }) => ({
    repository,
    defaultBranch,
    installCommand,
  }))(lastInit()),
);
show(
  'no repository: new VM',
  await q(async () => {
    const [status, answer] = await call('dev1', 'POST', '/api/sessions', {
      entry: null,
    });
    const init = lastInit();
    return [
      status,
      answer.repository ?? null,
      init.repository ?? null,
      init.defaultBranch ?? null,
      init.branch,
    ];
  }),
);
show(
  'list for dev1',
  (({ sessions, entries, admin }) => ({
    sessions: sessions.map((s) => [
      s.name.length > 0,
      s.repository,
      s.label,
      s.state,
    ]),
    entries,
    admin,
  }))((await q(() => call('dev1', 'GET', '/api/sessions')))[1]),
);
const two = {
  ...base,
  admins: ['Boss', 'dev9'],
  repositories: [
    ...base.repositories,
    {
      label: 'acme/web',
      name: 'acme/web',
      defaultBranch: 'develop',
      installCommand: '',
    },
  ],
};
show(
  'save: two repositories, second admin',
  (await q(() => call('Boss', 'PUT', '/api/admin/settings', two)))[0],
);
show(
  'two repos: none chosen',
  await q(() => call('dev1', 'POST', '/api/sessions', {})),
);
show(
  'two repos: dev1 asks for web (no push)',
  await q(() =>
    call('dev1', 'POST', '/api/sessions', { entry: entry('acme/web') }),
  ),
);
show(
  'two repos: dev2 asks for web',
  repositoryOf(
    await q(() =>
      call('dev2', 'POST', '/api/sessions', { entry: entry('acme/web') }),
    ),
  ),
);
show(
  '  init sent to the VM',
  (({ repository, defaultBranch, installCommand }) => ({
    repository,
    defaultBranch,
    installCommand,
  }))(lastInit()),
);
show(
  'unlisted repository asked',
  await q(() =>
    call('dev1', 'POST', '/api/sessions', { entry: entry('other/x') }),
  ),
);
show('second admin (no push anywhere) signs in', await q(() => login('dev9')));
show(
  'users rule saved',
  (
    await q(() =>
      call('Boss', 'PUT', '/api/admin/settings', {
        ...two,
        accessRule: 'users',
        users: ['Dev5'],
      }),
    )
  )[0],
);
show('users rule: dev5 / dev1', [
  await q(() => login('dev5')),
  await q(() => login('dev1')),
]);
show(
  'users rule: dev5 new VM for api (no push)',
  await q(() =>
    call('dev5', 'POST', '/api/sessions', { entry: entry('acme/api') }),
  ),
);
show(
  'org rule saved',
  (
    await q(() =>
      call('Boss', 'PUT', '/api/admin/settings', {
        ...two,
        accessRule: 'organisation',
        organisation: 'acme',
      }),
    )
  )[0],
);
show('org rule: dev3 (member) / dev1', [
  await q(() => login('dev3')),
  await q(() => login('dev1')),
]);
show(
  'forged cookie',
  await q(
    async () =>
      (
        await handler({
          rawPath: '/api/sessions',
          headers: { 'x-public-host': 'h' },
          cookies: [
            `oc_session=Boss.${Math.floor(Date.now() / 1000) + 600}.AAAA`,
          ],
          requestContext: { http: { method: 'GET' } },
        })
      ).statusCode,
  ),
);

// Mode app with a repository the App cannot be installed on: personal tokens for it.
const withPersonal = {
  ...two,
  accessRule: 'push',
  repositories: [
    ...two.repositories,
    {
      label: 'solo/lib',
      name: 'solo/lib',
      github: 'token',
      defaultBranch: 'main',
      installCommand: '',
    },
  ],
};
show(
  'personal: bad github value',
  await q(() =>
    call('Boss', 'PUT', '/api/admin/settings', {
      ...withPersonal,
      repositories: [{ ...withPersonal.repositories[2], github: 'x' }],
    }),
  ),
);
show(
  'personal: save before the admin has a token',
  await q(() => call('Boss', 'PUT', '/api/admin/settings', withPersonal)),
);
githubUser = 'someone-else';
show(
  'personal: store a token of another account',
  await q(() =>
    call('Boss', 'PUT', '/api/github-token', { token: 'ghp_other' }),
  ),
);
githubUser = 'Boss';
show(
  'personal: store own token',
  await q(() =>
    call('Boss', 'PUT', '/api/github-token', { token: ' ghp_boss ' }),
  ),
);
show('  stored', [...ownTokens]);
show(
  'personal: save',
  await q(async () => {
    const [status, answer] = await call(
      'Boss',
      'PUT',
      '/api/admin/settings',
      withPersonal,
    );
    return [
      status,
      (
        answer as unknown as { repositories: { github?: string }[] }
      ).repositories.map((r) => r.github ?? 'app'),
    ];
  }),
);
show(
  '  question for it carries github',
  asked.filter((a) => a.repository === 'solo/lib').at(-1),
);
show(
  'personal: list shows the token button',
  (
    (await q(() => call('dev1', 'GET', '/api/sessions')))[1] as unknown as {
      githubToken: boolean;
    }
  ).githubToken,
);
show(
  'personal: dev1 VM without a token',
  await q(() =>
    call('dev1', 'POST', '/api/sessions', { entry: entry('solo/lib') }),
  ),
);
githubUser = 'dev1';
show(
  'personal: dev1 stores a token, then VM',
  await q(async () => [
    (await call('dev1', 'PUT', '/api/github-token', { token: 'ghp_dev1' }))[0],
    repositoryOf(
      await call('dev1', 'POST', '/api/sessions', { entry: entry('solo/lib') }),
    ),
  ]),
);
show(
  'personal: remove, then remove again',
  await q(async () => [
    (await call('dev1', 'DELETE', '/api/github-token'))[0],
    (await call('dev1', 'DELETE', '/api/github-token'))[0],
    ownTokens.has('dev1'),
  ]),
);
show(
  'personal: App removed from a repository (push rule)',
  await q(async () => {
    delete pushers['acme/web'];
    return login('dev2');
  }),
);
show(
  'own build: version, for anyone signed in',
  await q(() => call('dev1', 'GET', '/api/version')),
);
show(
  'own build: an admin asks for a release',
  await q(() =>
    call('Boss', 'POST', '/api/admin/update', { version: 'v1.0.0' }),
  ),
);

// Settings saved before entries had ids and names: the repository is both, and a session that
// names only its repository still finds its entry.
tables.I.set('installation', {
  id: { S: 'installation' },
  value: {
    S: JSON.stringify({
      admins: ['Boss'],
      accessRule: 'push',
      organisation: '',
      users: [],
      repositories: [
        { name: 'acme/api', defaultBranch: 'main', installCommand: '' },
      ],
    }),
  },
} as unknown as Item);
show(
  'old settings: admin reads them',
  (
    (
      await q(() => call('Boss', 'GET', '/api/admin/settings'))
    )[1] as unknown as {
      repositories: unknown[];
    }
  ).repositories,
);
show(
  'old settings: dev1 VM by the repository as id',
  repositoryOf(
    await q(() => call('dev1', 'POST', '/api/sessions', { entry: 'acme/api' })),
  ),
);
