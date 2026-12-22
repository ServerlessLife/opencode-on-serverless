// Broker of one repository entry (project-account/agent-broker.yaml): the installation's token
// Lambda sends the entry's token as a bearer token and gets one-hour credentials of this stack's
// role, in the AWS CLI's credential_process format. Only the token's SHA-256 is here
// (TOKEN_HASH); the role and duration come from the environment, never from the request. The
// body may name the role session ({ session }), for CloudTrail. Neither the token nor the
// credentials are logged. Written into the template: at most 4096 characters of output.
import crypto from 'node:crypto';
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts';
import type {
  LambdaFunctionURLEvent,
  LambdaFunctionURLResult,
} from 'aws-lambda';

const { ROLE_ARN, TOKEN_HASH } = process.env;
if (!ROLE_ARN || !TOKEN_HASH || !/^[a-f\d]{64}$/.test(TOKEN_HASH))
  throw new Error('ROLE_ARN and TOKEN_HASH (64 hex digits) are required');
const expected = Buffer.from(TOKEN_HASH, 'hex');
const sts = new STSClient({});

const reply = (statusCode: number, body: object): LambdaFunctionURLResult => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

/** Whether the request carries the token: compared as digests, in constant time. */
function authorized(header: string | undefined) {
  const token = /^Bearer (\S+)$/.exec(header ?? '')?.[1];
  if (!token) return false;
  const given = crypto.createHash('sha256').update(token).digest();
  return crypto.timingSafeEqual(given, expected);
}

/** The role session's name the caller asked for, if it is one; a fixed one otherwise. */
function sessionName(event: LambdaFunctionURLEvent) {
  const body = event.isBase64Encoded
    ? Buffer.from(event.body ?? '', 'base64').toString()
    : (event.body ?? '');
  try {
    const { session } = JSON.parse(body || '{}') as { session?: unknown };
    if (typeof session === 'string' && /^[\w+=,.@-]{2,64}$/.test(session))
      return session;
  } catch {
    // Not JSON: the fixed name below.
  }
  return 'opencode';
}

export async function handler(
  event: LambdaFunctionURLEvent,
): Promise<LambdaFunctionURLResult> {
  const { method, sourceIp } = event.requestContext.http;
  if (method !== 'POST') return reply(405, { message: 'Method not allowed' });
  if (!authorized(event.headers.authorization)) {
    console.warn('rejected', { sourceIp });
    return reply(401, { message: 'Unauthorized' });
  }
  const session = sessionName(event);
  const { Credentials: c } = await sts.send(
    new AssumeRoleCommand({
      RoleArn: ROLE_ARN,
      RoleSessionName: session,
      DurationSeconds: 3600,
    }),
  );
  if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken || !c.Expiration)
    throw new Error('AssumeRole returned incomplete credentials');
  const expiration = c.Expiration.toISOString();
  console.info('issued', { session, expiration, sourceIp });
  return reply(200, {
    Version: 1,
    AccessKeyId: c.AccessKeyId,
    SecretAccessKey: c.SecretAccessKey,
    SessionToken: c.SessionToken,
    Expiration: expiration,
  });
}
