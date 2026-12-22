// Creates or replaces the bearer token of the Claude VM broker (README.md in this folder): a new
// random token goes into the Parameter Store SecureString and is printed once, for the
// network secret of the claude.ai environment. The broker accepts only the new token within
// 60 s. CloudFormation cannot create a SecureString, hence this script.
// Run on your own machine with an administrator profile, never in a Claude VM:
//   AWS_PROFILE=<profile> AWS_REGION=<region> node claude-vm/rotate-token.ts [parameter name]
import crypto from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

const name = process.argv[2] ?? '/claude-vm/broker-token';

const prompt = createInterface({
  input: process.stdin,
  output: process.stdout,
});
const answer = await prompt.question(
  `Write a new token to ${name}? The current one stops working. [y/N] `,
);
prompt.close();
if (answer !== 'y') process.exit(1);

const token = crypto.randomBytes(32).toString('hex');
await new SSMClient({}).send(
  new PutParameterCommand({
    Name: name,
    Value: token,
    Type: 'SecureString',
    Overwrite: true,
    Description: 'Bearer token of the Claude VM broker (claude-vm/README.md)',
  }),
);
console.log(
  `\nNew token, shown once. Paste it into the network secret, then clear the terminal:\n\n  ${token}\n`,
);
