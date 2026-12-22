// The broker Lambda of a project account (project-account/broker.ts): only the right bearer
// token gets credentials, the body names only the role session, and errors stay generic.
import crypto from 'node:crypto';
import { STSClient } from '@aws-sdk/client-sts';
import type {
  LambdaFunctionURLEvent,
  LambdaFunctionURLResult,
} from 'aws-lambda';

type Handler = (
  event: LambdaFunctionURLEvent,
) => Promise<LambdaFunctionURLResult>;
type StsCommand = { input: { RoleArn: string; RoleSessionName: string } };

const TOKEN = 'broker-token-0123456789abcdef0123456789abcdef';
Object.assign(process.env, {
  ROLE_ARN: 'arn:aws:iam::222233334444:role/opencode-broker-x-AgentRole',
  TOKEN_HASH: crypto.createHash('sha256').update(TOKEN).digest('hex'),
});
const asked: StsCommand['input'][] = [];
Object.assign(STSClient.prototype, {
  send: async (c: StsCommand) => {
    asked.push(c.input);
    return {
      Credentials: {
        AccessKeyId: 'ASIA-BROKER',
        SecretAccessKey: 's',
        SessionToken: 't',
        Expiration: new Date('2030-01-01T00:00:00Z'),
      },
    };
  },
});
const logs = [console.info, console.warn];
console.info = console.warn = () => {
  // the broker's own log lines are not part of the result
};
const { handler } = (await import(
  new URL('../project-account/broker.ts', import.meta.url).href
)) as { handler: Handler };
const call = async (
  authorization: string | undefined,
  body = '',
  method = 'POST',
) => {
  const r = (await handler({
    headers: authorization ? { authorization } : {},
    body,
    isBase64Encoded: false,
    requestContext: { http: { method, sourceIp: '1.2.3.4' } },
  } as unknown as LambdaFunctionURLEvent)) as {
    statusCode: number;
    body: string;
  };
  return [r.statusCode, JSON.parse(r.body)];
};
const show = (label: string, value: unknown) =>
  logs[0]?.(label.padEnd(36), JSON.stringify(value));

show('no token', await call(undefined));
show('wrong token', await call('Bearer nope'));
show('token without Bearer', await call(TOKEN));
show('GET', await call(`Bearer ${TOKEN}`, '', 'GET'));
show('nothing asked of STS so far', asked.length === 0);
show(
  'right token',
  await call(`Bearer ${TOKEN}`, '{"session":"opencode-dev1"}'),
);
show('  STS asked for', asked.at(-1));
show('role ARN in the body is ignored', [
  (await call(`Bearer ${TOKEN}`, '{"RoleArn":"arn:aws:iam::1:role/admin"}'))[0],
  asked.at(-1),
]);
show('bad session name', [
  (await call(`Bearer ${TOKEN}`, '{"session":"a b/c"}'))[0],
  asked.at(-1)?.RoleSessionName,
]);
show('body not JSON', [
  (await call(`Bearer ${TOKEN}`, 'x'))[0],
  asked.at(-1)?.RoleSessionName,
]);
