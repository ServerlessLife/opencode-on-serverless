// Mode app: the real token Lambda handler with a stand-in GitHub that knows a GitHub App. The
// App is installed on acme/api only; solo/lib uses people's own tokens; gone/x lost the App.
import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';

type DynamoCommand = {
  input: {
    TableName: string;
    Key: { login?: { S: string }; id: { S: string } };
  };
};
type SsmCommand = { input: { Name: string } };
type FetchInit = { method?: string; headers: { authorization: string } };
type TokenHandler = (
  event: object,
) => Promise<{ statusCode?: number; body?: string }>;

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
Object.assign(process.env, {
  GITHUB_MODE: 'app',
  CLIENT_ID_PARAMETER: '/app/client-id',
  PRIVATE_KEY_PARAMETER: '/app/key',
  USER_TOKEN_PATH: '/tok',
  SHARED_TOKEN_PARAMETER: '/shared',
  AWS_KEYS_PATH: '/k',
  SETTINGS_TABLE: 'settings',
  SESSIONS_TABLE: 'sessions',
  SHARED_ENV_PATH: '/e',
  USER_ENV_PATH: '/u',
});

const parameters = new Map([
  ['/app/client-id', 'Iv23client'],
  ['/app/key', privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()],
  ['/tok/dev1', 'ghp_dev1'],
]);
Object.assign(SSMClient.prototype, {
  send: async (c: SsmCommand) => {
    const value = parameters.get(c.input.Name);
    if (value === undefined)
      throw Object.assign(new Error('nf'), { name: 'ParameterNotFound' });
    return { Parameter: { Name: c.input.Name, Value: value } };
  },
});

const repositories = [
  { name: 'acme/api' },
  { name: 'solo/lib', github: 'token' },
  { name: 'gone/x' },
];
const secret = 's3cret';
// The sessions by id; d has no repository.
const sessionOf: Record<string, string | null> = {
  a: 'acme/api',
  b: 'solo/lib',
  c: 'gone/x',
  d: null,
};
Object.assign(DynamoDBClient.prototype, {
  send: async (c: DynamoCommand) => {
    if (c.input.TableName === 'settings')
      return { Item: { value: { S: JSON.stringify({ repositories }) } } };
    const repository = sessionOf[c.input.Key.id.S];
    if (repository === undefined) return {};
    return {
      Item: {
        login: c.input.Key.login,
        ...(repository ? { repository: { S: repository } } : {}),
        secretHash: {
          S: crypto.createHash('sha256').update(secret).digest('hex'),
        },
      },
    };
  },
});

// GitHub: what each address answers, and with which credential it was asked.
const calls: string[] = [];
const appJwts: string[] = [];
const respond = (status: number, body: object = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });
Object.assign(globalThis, {
  fetch: async (url: string, init: FetchInit) => {
    const path = url.replace('https://api.github.com', '');
    const credential = init.headers.authorization.replace('Bearer ', '');
    if (credential.split('.').length === 3) appJwts.push(credential);
    calls.push(`${init.method ?? 'GET'} ${path}`);
    if (path === '/repos/acme/api/installation') return respond(200, { id: 7 });
    if (path === '/orgs/acme/installation') return respond(200, { id: 7 });
    if (path.endsWith('/installation')) return respond(404);
    if (path === '/app/installations/7/access_tokens')
      return respond(201, { token: 'ghs_app', expires_at: 'soon' });
    if (path === '/repos/acme/api/collaborators/dev1/permission')
      return respond(200, { user: { permissions: { push: true } } });
    if (path === '/orgs/acme/members/dev1') return respond(204);
    if (path === '/repos/acme/api') return respond(200, {});
    if (path === '/repos/solo/lib')
      return credential === 'ghp_dev1'
        ? respond(200, { permissions: { push: true } })
        : respond(401);
    return respond(404);
  },
});

const { handler } = (await import(
  new URL('../lambda/token/index.ts', import.meta.url).href
)) as { handler: TokenHandler };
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
const ask = (question: object) => quiet(() => handler(question));
const vm = async (id: string, want = 'github') => {
  const r = await quiet(() =>
    handler({
      requestContext: { http: {} },
      body: JSON.stringify({ user: 'dev1', id, secret, want }),
    }),
  );
  return [r.statusCode, JSON.parse(r.body ?? '{}')];
};

show(
  'app repo: dev1 may push',
  await ask({ action: 'permission', repository: 'acme/api', login: 'dev1' }),
);
const jwt = appJwts.at(-1) ?? '';
const [header, payload, signature] = jwt.split('.');
show(
  '  App JWT issuer is the Client ID',
  JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()).iss,
);
show(
  '  App JWT verifies with the key',
  crypto
    .createVerify('RSA-SHA256')
    .update(`${header}.${payload}`)
    .verify(publicKey, signature ?? '', 'base64url'),
);
show(
  'App removed: no push, no error',
  await ask({ action: 'permission', repository: 'gone/x', login: 'dev1' }),
);
show(
  'own-token repo: dev1 (token stored)',
  await ask({
    action: 'permission',
    repository: 'solo/lib',
    github: 'token',
    login: 'dev1',
  }),
);
show(
  'own-token repo: dev2 (no token)',
  await ask({
    action: 'permission',
    repository: 'solo/lib',
    github: 'token',
    login: 'dev2',
  }),
);
show('reach: app / own token dev1 / own token dev2 / App removed', [
  await ask({ action: 'reach', repository: 'acme/api', login: 'dev1' }),
  await ask({
    action: 'reach',
    repository: 'solo/lib',
    github: 'token',
    login: 'dev1',
  }),
  await ask({
    action: 'reach',
    repository: 'solo/lib',
    github: 'token',
    login: 'dev2',
  }),
  await ask({ action: 'reach', repository: 'gone/x', login: 'dev1' }),
]);
show(
  'member of acme (App on the organisation)',
  await ask({ action: 'member', organisation: 'acme', login: 'dev1' }),
);
show('VM on app repo', await vm('a'));
show('VM on own-token repo', await vm('b'));
show('VM on repo that lost the App', await vm('c'));
show('VM without a repository: GitHub, AWS', [
  await vm('d'),
  await vm('d', 'aws'),
]);
show(
  'own-token repo never looks for the App',
  calls.filter(
    (call) => call.includes('/app/') || call.includes('/installation'),
  ).length > 0 &&
    !calls.some((call) => call.startsWith('GET /repos/solo/lib/installation')),
);
