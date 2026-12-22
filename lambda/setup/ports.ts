// Custom resource `Ports`: CloudFormation cannot set the port a runtime's sessions are reached
// on and drops it on every runtime update, so this sets it again and waits until the runtime is
// ready. The call is signed by hand because the field is newer than the SDK of the Lambda
// runtime may be.
import crypto from 'node:crypto';
import type { CloudFormationCustomResourceEvent, Context } from 'aws-lambda';
import { answer } from './respond.ts';

const SERVICE = 'bedrock-agentcore';
// What an update must send again, or the runtime loses it.
const KEEP = [
  'agentRuntimeArtifact',
  'roleArn',
  'networkConfiguration',
  'protocolConfiguration',
  'lifecycleConfiguration',
  'filesystemConfigurations',
  'authorizerConfiguration',
  'cpuConfigurations',
  'description',
  'environmentVariables',
];
const POLL_MS = 10_000;
const RESERVE_MS = 30_000; // time kept to report a failure before the function times out

type Runtime = Record<string, unknown> & {
  status?: string;
  allowedPorts?: { port: number }[];
};

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const hash = (value: string) =>
  crypto.createHash('sha256').update(value).digest('hex');
const hmac = (key: crypto.BinaryLike, value: string) =>
  crypto.createHmac('sha256', key).update(value).digest();

/** A SigV4-signed JSON call with the function's own credentials. */
async function call(
  method: 'GET' | 'PUT',
  url: string,
  input?: unknown,
): Promise<Runtime> {
  const region = setting('AWS_REGION');
  const target = new URL(url);
  const body = input === undefined ? '' : JSON.stringify(input);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    host: target.host,
    'x-amz-date': amzDate,
    'x-amz-security-token': setting('AWS_SESSION_TOKEN'),
  };
  const names = Object.keys(headers).toSorted();
  const canonical = [
    method,
    target.pathname,
    '',
    ...names.map((name) => `${name}:${headers[name]}`),
    '',
    names.join(';'),
    hash(body),
  ].join('\n');
  const scope = [date, region, SERVICE, 'aws4_request'];
  const toSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope.join('/'),
    hash(canonical),
  ].join('\n');
  const key = scope.reduce<crypto.BinaryLike>(
    hmac,
    `AWS4${setting('AWS_SECRET_ACCESS_KEY')}`,
  );
  const signature = hmac(key, toSign).toString('hex');
  const response = await fetch(target, {
    method,
    ...(body ? { body } : {}),
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${setting('AWS_ACCESS_KEY_ID')}/${scope.join('/')}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
    },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(
      `${method} runtime: ${response.status} ${await response.text()}`,
    );
  return (await response.json()) as Runtime;
}

async function setPort(
  runtimeId: string,
  port: number,
  context: Context,
): Promise<void> {
  const url = `https://bedrock-agentcore-control.${setting('AWS_REGION')}.amazonaws.com/runtimes/${runtimeId}/`;
  const runtime = await call('GET', url);
  const current = runtime.allowedPorts ?? [];
  if (current.length !== 1 || current[0]?.port !== port) {
    const kept = Object.fromEntries(
      KEEP.filter((name) => name in runtime).map((name) => [
        name,
        runtime[name],
      ]),
    );
    await call('PUT', url, { ...kept, allowedPorts: [{ port }] });
  }
  while ((await call('GET', url)).status !== 'READY') {
    if (context.getRemainingTimeInMillis() < RESERVE_MS)
      throw new Error('runtime did not become READY in time');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

export const handler = (
  event: CloudFormationCustomResourceEvent,
  context: Context,
): Promise<void> =>
  answer(event, 'session-ports', async () => {
    if (event.RequestType !== 'Delete') {
      const { RuntimeId, Port } = event.ResourceProperties as {
        RuntimeId?: unknown;
        Port?: unknown;
      };
      if (typeof RuntimeId !== 'string' || !Number.isInteger(Number(Port)))
        throw new Error('RuntimeId and Port are required');
      await setPort(RuntimeId, Number(Port), context);
    }
    return {};
  });
