// What a session VM shares with the sessions list: it writes its own status record and reads the
// user's settings, both in the status table (no secrets there; the sessions table is not readable
// from a VM).
import { signedFetch } from './aws.ts';

type Attribute = { S?: string; N?: string };
type Item = Record<string, Attribute>;

function environment() {
  const { STATUS_TABLE, AWS_REGION } = process.env;
  if (!STATUS_TABLE || !AWS_REGION) {
    throw new Error('STATUS_TABLE and AWS_REGION are required');
  }
  return { STATUS_TABLE, AWS_REGION };
}
const { STATUS_TABLE, AWS_REGION } = environment();

export const SETTINGS_ID = 'settings'; // the item that holds a user's settings

async function dynamo(operation: string, input: Record<string, unknown>) {
  const response = await signedFetch({
    service: 'dynamodb',
    region: AWS_REGION,
    url: `https://dynamodb.${AWS_REGION}.amazonaws.com/`,
    method: 'POST',
    headers: {
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-target': `DynamoDB_20120810.${operation}`,
    },
    body: JSON.stringify({ TableName: STATUS_TABLE, ...input }),
  });
  if (!response.ok)
    throw new Error(
      `DynamoDB ${operation}: ${response.status} ${await response.text()}`,
    );
  return response.json() as Promise<{ Item?: Item }>;
}

/** Minutes without activity after which the user's sessions go to sleep, or undefined if not set. */
export async function readIdleMinutes(user: string) {
  const { Item } = await dynamo('GetItem', {
    Key: { login: { S: user }, id: { S: SETTINGS_ID } },
  });
  return Item?.idleMinutes ? Number(Item.idleMinutes.N) : undefined;
}

/** Replaces the session's status record; `status` holds strings and numbers, undefined is left out. */
export async function writeStatus(
  user: string,
  id: string,
  status: Record<string, string | number | undefined>,
) {
  const Item: Item = { login: { S: user }, id: { S: id } };
  for (const [name, value] of Object.entries(status)) {
    if (value === undefined) continue;
    Item[name] =
      typeof value === 'number' ? { N: String(value) } : { S: value };
  }
  await dynamo('PutItem', { Item });
}
