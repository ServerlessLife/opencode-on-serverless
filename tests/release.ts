// The portal of a release: its version, the published releases, and an admin switching the
// installation to another release, with stand-ins for the release bucket and CloudFormation.
import crypto from 'node:crypto';
import { CloudFormationClient } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';

type Attribute = { S: string };
type Item = Record<string, Attribute>;
type DynamoCommand = {
  constructor: { name: string };
  input: { Key: { id: Attribute }; Item: Item; ConditionExpression?: string };
};
type StackCommand = {
  constructor: { name: string };
  input: Record<string, unknown>;
};
type PortalEvent = {
  rawPath: string;
  headers: Record<string, string>;
  cookies: string[];
  requestContext: { http: { method: string } };
  body?: string;
};
type PortalResponse = { statusCode: number; body?: string };
type PortalHandler = (event: PortalEvent) => Promise<PortalResponse>;

const BUCKET = 'releases-test';
const STACK_ID = 'arn:aws:cloudformation:eu-west-1:1:stack/opencode-cloud/x';
const UPDATER = 'arn:aws:iam::1:role/opencode-cloud-UpdaterRole-x';
Object.assign(process.env, {
  GITHUB_MODE: 'token',
  USER_TOKEN_PATH: '/tok',
  SHARED_ENV_PATH: '/e',
  USER_ENV_PATH: '/u',
  AWS_KEYS_PATH: '/k',
  FIRST_ADMIN: 'Boss',
  TOKEN_FUNCTION: 't',
  AUDIENCE: 'a',
  TABLE: 'T',
  STATUS_TABLE: 'S',
  SETTINGS_TABLE: 'I',
  TOKEN_ROLE_ARN: 'r',
  TEMPLATES_URL: 'https://bucket.s3.amazonaws.com/release',
  RUNTIME_ARN: 'arn:aws:bedrock-agentcore:eu-west-1:1:runtime/x',
  AWS_REGION: 'eu-west-1',
  RELEASE_VERSION: 'v1.1.0',
  RELEASE_BUCKET: BUCKET,
  UPDATER_ROLE_ARN: UPDATER,
  RELEASE_BUILD: 'v1.1.0',
  OPENCODE_VERSION: '2.6.3',
  STACK_ID,
});

// The settings table: the admins and the last switch to another release.
const settings = new Map<string, Item>([
  [
    'installation',
    {
      id: { S: 'installation' },
      value: {
        S: JSON.stringify({
          admins: ['Boss'],
          accessRule: 'users',
          organisation: '',
          users: ['dev1'],
          repositories: [],
        }),
      },
    },
  ],
]);
Object.assign(DynamoDBClient.prototype, {
  send: async (c: DynamoCommand) => {
    const n = c.constructor.name;
    if (n === 'GetItemCommand') return { Item: settings.get(c.input.Key.id.S) };
    if (n === 'PutItemCommand') {
      const id = c.input.Item.id?.S ?? '';
      if (c.input.ConditionExpression && settings.has(id))
        throw Object.assign(new Error('exists'), {
          name: 'ConditionalCheckFailedException',
        });
      settings.set(id, c.input.Item);
      return {};
    }
    throw new Error(n);
  },
});
Object.assign(SSMClient.prototype, {
  send: async () => ({ Parameter: { Value: 'secret' } }),
});

// CloudFormation: the stack's state and parameters, and what the portal asked of it.
let stackStatus = 'UPDATE_COMPLETE';
const updates: Record<string, unknown>[] = [];
let refuse: string | undefined;
Object.assign(CloudFormationClient.prototype, {
  send: async (c: StackCommand) => {
    const n = c.constructor.name;
    if (n === 'DescribeStacksCommand')
      return {
        Stacks: [
          {
            StackStatus: stackStatus,
            StackStatusReason: 'Runtime: internal error',
            Parameters: [
              { ParameterKey: 'FirstAdmin' },
              { ParameterKey: 'GitHubMode' },
              { ParameterKey: 'Removed' },
            ],
          },
        ],
      };
    if (n === 'GetTemplateSummaryCommand')
      return {
        Parameters: [
          { ParameterKey: 'FirstAdmin' },
          { ParameterKey: 'GitHubMode' },
          { ParameterKey: 'Added' },
        ],
        Capabilities: ['CAPABILITY_NAMED_IAM'],
      };
    if (n === 'UpdateStackCommand') {
      if (refuse)
        throw Object.assign(new Error(refuse), { name: 'ValidationError' });
      updates.push(c.input);
      return {};
    }
    throw new Error(n);
  },
});

// The release bucket's list, as release.sh writes it.
const template = (version: string) =>
  `https://${BUCKET}.s3.amazonaws.com/${version}/opencode-cloud.yaml`;
let published: unknown[] = [
  {
    version: 'v1.0.0',
    opencode: '2.6.0',
    date: '2026-12-01',
    template: template('v1.0.0'),
  },
  {
    version: 'v1.10.0',
    opencode: '2.8.1',
    date: '2027-01-12',
    template: template('v1.10.0'),
    notes: 'https://example.com/v1.10.0',
  },
  {
    version: 'v1.1.0',
    opencode: '2.6.3',
    date: '2026-12-21',
    template: template('v1.1.0'),
  },
  {
    version: 'v1.2.0-rc.1',
    opencode: '2.7.0',
    date: '2026-12-28',
    template: template('v1.2.0-rc.1'),
  },
];
let bucketReads = 0;
Object.assign(globalThis, {
  fetch: async (url: string | URL) => {
    url = String(url);
    if (url === `https://${BUCKET}.s3.amazonaws.com/releases.json`) {
      bucketReads += 1;
      return { ok: true, json: async () => ({ releases: published }) };
    }
    throw new Error('fetch ' + url);
  },
});

const { handler } = (await import(
  new URL('../lambda/portal/index.ts', import.meta.url).href
)) as { handler: PortalHandler };
// Mode token signs its own cookie with a key from the settings table (made on first use).
const signingKey = () => settings.get('signing-key')?.value?.S ?? '';
const cookieOf = (login: string) => {
  const p = `${login}.${Math.floor(Date.now() / 1000) + 600}`;
  const signature = crypto
    .createHmac('sha256', signingKey())
    .update(p)
    .digest('base64url');
  return [`oc_session=${p}.${signature}`, 'oc_jwt=jwt'];
};
const call = async (
  login: string,
  method: string,
  rawPath: string,
  body?: object,
): Promise<[number, unknown]> => {
  const r = await handler({
    rawPath,
    headers: { 'x-public-host': 'h' },
    cookies: cookieOf(login),
    requestContext: { http: { method } },
    body: body && JSON.stringify(body),
  });
  return [r.statusCode, r.body && JSON.parse(r.body)];
};
const show = (label: string, value: unknown) =>
  console.log(label.padEnd(46), JSON.stringify(value));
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
const versions = (answer: unknown) =>
  (answer as { releases: { version: string; newer: boolean }[] }).releases.map(
    (r) => `${r.version}${r.newer ? ' newer' : ''}`,
  );

// The signing key exists once someone has signed in; a stand-in key is enough here.
settings.set('signing-key', {
  id: { S: 'signing-key' },
  value: { S: 'test-key' },
});

const [status, answer] = await q(() => call('dev1', 'GET', '/api/version'));
show('version for a user', [
  status,
  (answer as { installed: unknown }).installed,
]);
show('releases, newest first', versions(answer));
show(
  'read again: the list comes from memory',
  await q(async () => {
    await call('dev1', 'GET', '/api/version');
    return bucketReads;
  }),
);
show(
  'a user asks for an update',
  await q(() =>
    call('dev1', 'POST', '/api/admin/update', { version: 'v1.10.0' }),
  ),
);
show(
  'admin: not a version',
  await q(() => call('Boss', 'POST', '/api/admin/update', { version: '1.10' })),
);
show(
  'admin: the installed version',
  await q(() =>
    call('Boss', 'POST', '/api/admin/update', { version: 'v1.1.0' }),
  ),
);
show(
  'admin: a version never published',
  await q(() =>
    call('Boss', 'POST', '/api/admin/update', { version: 'v9.0.0' }),
  ),
);
stackStatus = 'UPDATE_IN_PROGRESS';
show(
  'admin: while the stack is being changed',
  await q(() =>
    call('Boss', 'POST', '/api/admin/update', { version: 'v1.10.0' }),
  ),
);
stackStatus = 'UPDATE_COMPLETE';
refuse = 'Parameters: [NewOne] must have values';
show(
  'admin: CloudFormation refuses',
  await q(() =>
    call('Boss', 'POST', '/api/admin/update', { version: 'v1.10.0' }),
  ),
);
refuse = undefined;
show(
  'admin: update to v1.10.0',
  await q(() =>
    call('Boss', 'POST', '/api/admin/update', { version: 'v1.10.0' }),
  ),
);
show('  what CloudFormation was asked', updates.at(-1));
show('  the update item', settings.get('update'));
stackStatus = 'UPDATE_IN_PROGRESS';
show(
  'while it runs, everyone sees it',
  (
    (await q(() => call('dev1', 'GET', '/api/version')))[1] as {
      update: unknown;
    }
  ).update,
);
stackStatus = 'UPDATE_ROLLBACK_COMPLETE';
show(
  'rolled back',
  (
    (await q(() => call('dev1', 'GET', '/api/version')))[1] as {
      update: unknown;
    }
  ).update,
);
show(
  'admin: switch to an older release',
  await q(() =>
    call('Boss', 'POST', '/api/admin/update', { version: 'v1.0.0' }),
  ),
);
show('  its template', updates.at(-1)?.TemplateURL);
// A list with a template outside the release bucket is refused as a whole, once the list read
// earlier is old enough to be read again.
published = [
  ...published,
  {
    version: 'v2.0.0',
    opencode: '2.9.0',
    date: '2027-02-01',
    template: 'https://elsewhere.example/t.yaml',
  },
];
const now = Date.now;
Date.now = () => now() + 10 * 60_000;
show(
  'a template outside the release bucket',
  await q(() =>
    call('dev1', 'GET', '/api/version').catch((error: Error) => error.message),
  ),
);
