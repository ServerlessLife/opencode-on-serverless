// Minimal signed AWS calls with the VM role's credentials (metadata service), no dependencies.
import crypto from 'node:crypto';

type RoleCredentials = {
  AccessKeyId: string;
  SecretAccessKey: string;
  Token: string;
};

type SignedRequest = {
  service: string;
  region: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

const METADATA = 'http://169.254.169.254/latest';

async function credentials() {
  const token = await fetch(`${METADATA}/api/token`, {
    method: 'PUT',
    headers: { 'x-aws-ec2-metadata-token-ttl-seconds': '60' },
  }).then((response) => response.text());
  const headers = { 'x-aws-ec2-metadata-token': token };
  const base = `${METADATA}/meta-data/iam/security-credentials/`;
  const role = (
    await fetch(base, { headers }).then((response) => response.text())
  ).trim();
  const response = await fetch(base + role, { headers });
  if (!response.ok) throw new Error(`metadata service: ${response.status}`);
  return response.json() as Promise<RoleCredentials>;
}

const hash = (value: string) =>
  crypto.createHash('sha256').update(value).digest('hex');
const hmac = (key: string | Buffer, value: string) =>
  crypto.createHmac('sha256', key).update(value).digest();

/** SigV4-signed fetch; `headers` must be lower-case and are all signed. */
export async function signedFetch({
  service,
  region,
  url,
  method = 'GET',
  headers = {},
  body = '',
}: SignedRequest) {
  const target = new URL(url);
  const keys = await credentials();
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const signedHeaders: Record<string, string> = {
    ...headers,
    host: target.host,
    'x-amz-date': amzDate,
    'x-amz-security-token': keys.Token,
  };
  const names = Object.keys(signedHeaders).toSorted();
  const canonical = [
    method,
    target.pathname,
    target.searchParams.toString(),
    ...names.map((name) => `${name}:${signedHeaders[name]}`),
    '',
    names.join(';'),
    hash(body),
  ].join('\n');
  const scope = [date, region, service, 'aws4_request'].join('/');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hash(canonical)].join(
    '\n',
  );
  const key = [date, region, service, 'aws4_request'].reduce<string | Buffer>(
    hmac,
    `AWS4${keys.SecretAccessKey}`,
  );
  const signature = hmac(key, toSign).toString('hex');
  return fetch(target, {
    method,
    body: body || undefined,
    headers: {
      ...signedHeaders,
      authorization: `AWS4-HMAC-SHA256 Credential=${keys.AccessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
    },
  });
}
