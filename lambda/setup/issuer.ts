// Custom resource `TokenIssuer`: the issuer of the account's sign-in tokens (IAM outbound
// identity federation). The feature is switched on once per account; this finds the issuer and
// switches the feature on if nobody has. Deleting the resource leaves it on.
import {
  EnableOutboundWebIdentityFederationCommand,
  GetOutboundWebIdentityFederationInfoCommand,
  IAMClient,
} from '@aws-sdk/client-iam';
import type { CloudFormationCustomResourceEvent } from 'aws-lambda';
import { answer } from './respond.ts';

const iam = new IAMClient();

async function issuer(): Promise<string> {
  try {
    const info = await iam.send(
      new GetOutboundWebIdentityFederationInfoCommand(),
    );
    if (info.IssuerIdentifier) return info.IssuerIdentifier;
  } catch (error) {
    // Not switched on in this account yet (any other cause fails the next call too).
    console.log('no issuer yet', error);
  }
  const enabled = await iam.send(
    new EnableOutboundWebIdentityFederationCommand(),
  );
  if (!enabled.IssuerIdentifier) throw new Error('IAM returned no issuer');
  return enabled.IssuerIdentifier;
}

export const handler = (
  event: CloudFormationCustomResourceEvent,
): Promise<void> =>
  answer(event, 'token-issuer', async (): Promise<Record<string, string>> =>
    event.RequestType === 'Delete' ? {} : { Issuer: await issuer() },
  );
