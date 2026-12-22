// Credential broker of the Claude VM (claude-vm/README.md), written into broker.yaml by
// scripts/build-template.ts. A Claude Code cloud session's AWS CLI calls POST /session through
// `credential_process`; the claude.ai proxy adds `Authorization: Bearer <token>` (a network
// secret, never inside the VM). The token is compared with a Parameter Store SecureString and
// the answer is 1 h credentials of the VM role in credential_process format. Role and duration
// come from the environment, never from the request. Headers, the token and credentials are
// never logged. Inline code: at most 4096 characters.
import crypto from 'node:crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts';
import type {
  LambdaFunctionURLEvent,
  LambdaFunctionURLResult,
} from 'aws-lambda';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const ROLE_ARN = required('ROLE_ARN');
const TOKEN_PARAMETER = required('TOKEN_PARAMETER');
// A rotated token takes effect within this time.
const TOKEN_CACHE_MS = 60_000;

const ssm = new SSMClient({});
const sts = new STSClient({});
let cached: { token: string; at: number } | undefined;

async function expectedToken(): Promise<string> {
  if (cached && Date.now() - cached.at < TOKEN_CACHE_MS) return cached.token;
  const result = await ssm.send(
    new GetParameterCommand({ Name: TOKEN_PARAMETER, WithDecryption: true }),
  );
  const token = result.Parameter?.Value;
  if (!token) throw new Error(`${TOKEN_PARAMETER} has no value`);
  cached = { token, at: Date.now() };
  return token;
}

// Digests of equal length: the comparison leaks neither timing nor the token's length.
const digest = (value: string) =>
  crypto.createHash('sha256').update(value).digest();

async function tokenProblem(header: string | undefined) {
  if (!header) return 'missing';
  const match = /^Bearer (\S+)$/.exec(header);
  if (!match?.[1]) return 'malformed';
  const valid = crypto.timingSafeEqual(
    digest(match[1]),
    digest(await expectedToken()),
  );
  return valid ? undefined : 'mismatch';
}

const reply = (statusCode: number, body: object): LambdaFunctionURLResult => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

export async function handler(
  event: LambdaFunctionURLEvent,
): Promise<LambdaFunctionURLResult> {
  const { method, sourceIp } = event.requestContext.http;
  if (event.rawPath !== '/session') return reply(404, { message: 'Not found' });
  if (method !== 'POST') return reply(405, { message: 'Method not allowed' });
  const problem = await tokenProblem(event.headers.authorization);
  if (problem) {
    console.warn('rejected', { reason: problem, sourceIp });
    return reply(401, { message: 'Unauthorized' });
  }
  const sessionName = `claude-vm-${crypto.randomUUID()}`;
  const { Credentials: c } = await sts.send(
    new AssumeRoleCommand({
      RoleArn: ROLE_ARN,
      RoleSessionName: sessionName,
      DurationSeconds: 3600,
    }),
  );
  if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken || !c.Expiration)
    throw new Error('AssumeRole returned incomplete credentials');
  const expiration = c.Expiration.toISOString();
  console.info('issued', { sessionName, expiration, sourceIp });
  return reply(200, {
    Version: 1,
    AccessKeyId: c.AccessKeyId,
    SecretAccessKey: c.SecretAccessKey,
    SessionToken: c.SessionToken,
    Expiration: expiration,
  });
}
