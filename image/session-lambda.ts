// Asks the token Lambda for what belongs to this session: its GitHub token or its model keys.
// All VMs share one AWS role, so the session proves which one it is with the secret the portal
// gave it when it was created (SESSION_USER, SESSION_ID and SESSION_SECRET, set by the wrapper).
import { signedFetch } from './aws.ts';

/**
 * `want` is 'github' ({ token, expires_at }), 'env' (variable name → value) or 'aws'
 * (credentials as the AWS CLI's credential_process reads them).
 */
export async function askSessionLambda(
  want: 'github' | 'env' | 'aws',
): Promise<unknown> {
  const { TOKEN_URL, SESSION_USER, SESSION_ID, SESSION_SECRET } = process.env;
  if (!TOKEN_URL || !SESSION_USER || !SESSION_ID || !SESSION_SECRET) {
    throw new Error(
      'TOKEN_URL, SESSION_USER, SESSION_ID and SESSION_SECRET are required',
    );
  }
  // The Lambda's own region, from its address: in the agent's shell AWS_REGION is the project's.
  const region = new URL(TOKEN_URL).hostname.split('.').at(-3);
  if (!region) throw new Error(`TOKEN_URL has no region: ${TOKEN_URL}`);
  const response = await signedFetch({
    service: 'lambda',
    region,
    url: TOKEN_URL,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      user: SESSION_USER,
      id: SESSION_ID,
      secret: SESSION_SECRET,
      want,
    }),
  });
  if (!response.ok) {
    throw new Error(
      `token Lambda (${want}): ${response.status} ${await response.text()}`,
    );
  }
  return response.json();
}
