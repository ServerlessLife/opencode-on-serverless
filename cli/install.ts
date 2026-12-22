#!/usr/bin/env node
// Installs or updates an OpenCode-on-serverless stack: asks what the template needs, can create
// the GitHub App (GitHub's app-manifest flow) and store its secrets in Parameter Store, then
// deploys the release's CloudFormation template. It only automates around the template: the
// launch-stack link installs the same thing. Needs the AWS CLI, signed in to the target account.
//
//   npx opencode-on-serverless [--stack <name>] [--region <region>] [--profile <aws profile>]
//     [--first-admin <github user>] [--mode app|token|oauth]
//     [--client-id <id>]                       an existing GitHub App or OAuth App
//     [--org <github organisation>]            create the GitHub App in an organisation
//     [--release-bucket <bucket> --release-prefix <folder>]   another release (its template
//                                              names its files and its session image)
//     [--role-arn <arn>]                       role CloudFormation deploys with
//     [--param <Key>=<Value>] ...              any other template parameter (e.g. SessionPolicyArns)
//     [--dry-run]                              print what would be run, change nothing
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

type PackageJson = {
  version: string;
  release: { bucket: string };
};

type OptionName =
  | 'stack'
  | 'region'
  | 'profile'
  | 'firstAdmin'
  | 'mode'
  | 'clientId'
  | 'org'
  | 'releaseBucket'
  | 'releasePrefix'
  | 'roleArn';

type Options = { param: string[]; dryRun?: boolean } & Partial<
  Record<OptionName, string>
>;

type GitHubAppRequest = {
  name: string;
  org?: string;
  github?: string;
  api?: string;
  announce?: (text: string) => void;
  open?: (url: string) => void;
};

/** What GitHub answers when the manifest's code is exchanged (the fields used here). */
type CreatedApp = {
  client_id: string;
  client_secret: string;
  pem: string;
  html_url: string;
};

type StackOutput = { OutputKey: string; OutputValue: string };

type TemplateParameters = Record<string, string> & {
  ClientIdParameter: string;
  ClientSecretParameter: string;
  PrivateKeyParameter: string;
  SharedTokenParameter: string;
};

type CliError = { stderr?: string };

const run = promisify(execFile);
// Published, this file is compiled into dist/, one folder below package.json.
const here = path.dirname(fileURLToPath(import.meta.url));
const beside = path.join(here, 'package.json');
const packageJson = JSON.parse(
  fs.readFileSync(
    fs.existsSync(beside) ? beside : path.join(here, '..', 'package.json'),
    'utf8',
  ),
) as PackageJson;
const MODES = new Set(['app', 'token', 'oauth']);
const GITHUB_NAME = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/;

function readOptions(argv: string[]): Options {
  const options: Options = { param: [] };
  // Any name is accepted; only the ones in OptionName are read afterwards.
  const named: Record<string, unknown> = options;
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index] as string;
    if (!name.startsWith('--')) throw new Error(`unknown argument: ${name}`);
    const key = name
      .slice(2)
      .replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
    if (key === 'dryRun') {
      options.dryRun = true;
      continue;
    }
    index += 1;
    const value = argv[index];
    if (value === undefined) throw new Error(`${name} needs a value`);
    if (key === 'param') options.param.push(value);
    else named[key] = value;
  }
  return options;
}

const options = readOptions(process.argv.slice(2));
const terminal = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

/** An option's value, or the answer to a question (with a default). */
async function setting(
  key: OptionName,
  question: string,
  fallback?: string,
  valid: (value: string) => boolean = () => true,
): Promise<string> {
  const given = options[key];
  if (given !== undefined) {
    if (!valid(given)) throw new Error(`--${key}: not a valid value`);
    return given;
  }
  for (;;) {
    const hint = fallback ? ` [${fallback}]` : '';
    const answer = (await terminal.question(`${question}${hint}: `)).trim();
    const value = answer || fallback;
    if (value && valid(value)) return value;
    console.log('  That is not a valid value.');
  }
}

/** Runs the AWS CLI for the chosen profile and region; in a dry run only prints it. */
async function aws(
  args: string[],
  { changes = false, show = args }: { changes?: boolean; show?: string[] } = {},
): Promise<string> {
  if (!options.region) throw new Error('the region is not chosen yet');
  const base = [
    ...(options.profile ? ['--profile', options.profile] : []),
    '--region',
    options.region,
  ];
  if (changes && options.dryRun) {
    console.log(`  would run: aws ${show.join(' ')}`);
    return '';
  }
  const { stdout } = await run('aws', [...base, ...args], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.trim();
}

/** Stores a parameter (a secret by default); the value goes through a private file, not the command line. */
async function storeParameter(
  name: string,
  value: string,
  type: 'SecureString' | 'String' = 'SecureString',
): Promise<void> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-'));
  const file = path.join(folder, 'parameter.json');
  try {
    fs.writeFileSync(
      file,
      JSON.stringify({
        Name: name,
        Value: value,
        Type: type,
        Overwrite: true,
      }),
      { mode: 0o600 },
    );
    await aws(['ssm', 'put-parameter', '--cli-input-json', `file://${file}`], {
      changes: true,
      show: ['ssm', 'put-parameter', '--name', name, '--type', type],
    });
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
}

function openBrowser(url: string): void {
  const command =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'start'
        : 'xdg-open';
  spawn(command, [url], {
    stdio: 'ignore',
    detached: true,
    shell: process.platform === 'win32',
  }).on('error', () =>
    console.log('No browser could be opened: open the address above yourself.'),
  );
}

/** What the GitHub App is asked to be. The sign-in address is set after the stack exists. */
export function appManifest(name: string, redirectUrl: string) {
  return {
    name,
    url: 'https://github.com/ServerlessLife/opencode-on-serverless',
    redirect_url: redirectUrl,
    callback_urls: ['https://example.com/auth/callback'],
    public: false,
    request_oauth_on_install: false,
    hook_attributes: { url: 'https://example.com/unused', active: false },
    default_permissions: {
      contents: 'write',
      pull_requests: 'write',
      actions: 'read',
      deployments: 'read',
      metadata: 'read',
      members: 'read',
    },
  };
}

/**
 * GitHub's app-manifest flow: a local page sends the manifest to GitHub, the person confirms
 * there, GitHub comes back with a code, and the code is exchanged for the App's id and secrets.
 * `github` is the base address of GitHub's site and `api` of its API (stand-ins in tests).
 */
export async function createGitHubApp({
  name,
  org,
  github = 'https://github.com',
  api = 'https://api.github.com',
  announce = console.log,
  open = openBrowser,
}: GitHubAppRequest) {
  const state = crypto.randomUUID();
  const code = await new Promise<string | null>((resolve, reject) => {
    const port = () => (server.address() as AddressInfo).port;
    const server = http.createServer((request, response) => {
      // A request that a server receives always has its address.
      const url = new URL(request.url as string, 'http://localhost');
      const html = (text: string) => {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(
          `<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;margin:3rem">${text}</body>`,
        );
      };
      if (url.pathname === '/') {
        const target = org
          ? `${github}/organizations/${org}/settings/apps/new`
          : `${github}/settings/apps/new`;
        const manifest = JSON.stringify(
          appManifest(name, `http://localhost:${port()}/created`),
        )
          .replaceAll('&', '&amp;')
          .replaceAll('"', '&quot;');
        html(
          `<form method="post" action="${target}?state=${state}"><input type="hidden" name="manifest" value="${manifest}"><p>Sending you to GitHub to create the app…</p><button>Continue</button></form><script>document.forms[0].submit()</script>`,
        );
      } else if (url.pathname === '/created') {
        if (url.searchParams.get('state') !== state) {
          html('This does not belong to the running installer.');
          return;
        }
        html('The GitHub App is created. Go back to the terminal.');
        server.close();
        resolve(url.searchParams.get('code'));
      } else {
        response.writeHead(404).end();
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = `http://localhost:${port()}/`;
      announce(`Create the GitHub App in your browser: ${address}`);
      open(address);
    });
  });
  const response = await fetch(`${api}/app-manifests/${code}/conversions`, {
    method: 'POST',
    headers: { accept: 'application/vnd.github+json' },
  });
  if (!response.ok) {
    throw new Error(
      `GitHub did not hand over the new app: ${response.status} ${await response.text()}`,
    );
  }
  const app = (await response.json()) as CreatedApp;
  return {
    clientId: app.client_id,
    clientSecret: app.client_secret,
    privateKey: app.pem,
    settingsUrl: app.html_url,
  };
}

/** The release to install: the options, or what this version of the package was published with. */
function release() {
  const bucket = options.releaseBucket ?? packageJson.release.bucket;
  const prefix = options.releasePrefix ?? `v${packageJson.version}`;
  if (!bucket) {
    throw new Error(
      'This copy names no published release: give --release-bucket and --release-prefix',
    );
  }
  return { bucket, prefix };
}

async function stackOutputs(stack: string): Promise<Record<string, string>> {
  const text = await aws([
    'cloudformation',
    'describe-stacks',
    '--stack-name',
    stack,
    '--query',
    'Stacks[0].Outputs',
    '--output',
    'json',
  ]);
  return Object.fromEntries(
    (JSON.parse(text) as StackOutput[]).map((output) => [
      output.OutputKey,
      output.OutputValue,
    ]),
  );
}

async function main(): Promise<void> {
  const stack = await setting('stack', 'Stack name', 'opencode-cloud');
  options.region = await setting(
    'region',
    'AWS region (one with Bedrock AgentCore)',
    process.env.AWS_REGION,
  );
  const firstAdmin = await setting(
    'firstAdmin',
    'GitHub user name of the first admin',
    undefined,
    (value) => GITHUB_NAME.test(value),
  );
  const mode = await setting(
    'mode',
    'GitHub access: app (a GitHub App), token (everyone pastes their own token), oauth (OAuth App and one shared token)',
    'app',
    (value) => MODES.has(value),
  );
  const { bucket, prefix } = release();
  const account = await aws([
    'sts',
    'get-caller-identity',
    '--query',
    'Account',
    '--output',
    'text',
  ]);
  console.log(
    `Installing ${stack} into account ${account}, ${options.region}.`,
  );

  // Every installation keeps its secrets and keys under its own path.
  const secrets = `/${stack}`;
  const parameters: TemplateParameters = {
    NamePrefix: stack,
    RuntimeName: stack.replaceAll('-', '_'),
    FirstAdmin: firstAdmin,
    GitHubMode: mode,
    ClientIdParameter: `${secrets}/github-client-id`,
    ClientSecretParameter: `${secrets}/github-client-secret`,
    PrivateKeyParameter: `${secrets}/github-app-private-key`,
    SharedTokenParameter: `${secrets}/github-token`,
    UserTokenPath: `${secrets}-session/github-tokens`,
    SessionEnvPath: `${secrets}-session/env`,
    UserEnvPath: `${secrets}-session/users`,
    AwsKeysPath: `${secrets}-session/aws-keys`,
  };
  for (const entry of options.param) {
    const split = entry.indexOf('=');
    if (split < 1) throw new Error(`--param ${entry}: write Key=Value`);
    parameters[entry.slice(0, split)] = entry.slice(split + 1);
  }
  const afterwards: string[] = [];
  if (mode !== 'token') {
    let clientId = options.clientId;
    if (mode === 'app' && !clientId && !options.dryRun) {
      const app = await createGitHubApp({ name: stack, org: options.org });
      clientId = app.clientId;
      await storeParameter(parameters.ClientSecretParameter, app.clientSecret);
      await storeParameter(parameters.PrivateKeyParameter, app.privateKey);
      afterwards.push(
        `Install the GitHub App on the repositories the sessions will work on: ${app.settingsUrl}/installations`,
      );
    } else if (!clientId) {
      if (!options.dryRun) throw new Error('give --client-id');
      clientId = '<created client id>';
    } else {
      afterwards.push(
        `The client secret must be in the SecureString parameter ${parameters.ClientSecretParameter}${mode === 'app' ? ` and the private key in ${parameters.PrivateKeyParameter}` : ''}.`,
      );
    }
    // Not a secret; the stack reads it from Parameter Store, so a new App needs no stack update.
    await storeParameter(parameters.ClientIdParameter, clientId, 'String');
    if (mode === 'oauth')
      afterwards.push(
        `Store the GitHub token all sessions use as the SecureString parameter ${parameters.SharedTokenParameter}.`,
      );
  }

  const template = `https://${bucket}.s3.amazonaws.com/${prefix}/opencode-cloud.yaml`;
  const exists = await aws([
    'cloudformation',
    'describe-stacks',
    '--stack-name',
    stack,
    '--query',
    'Stacks[0].StackName',
    '--output',
    'text',
  ]).then(
    () => true,
    (error: CliError) => {
      if (/does not exist/.test(error.stderr ?? '')) return false;
      throw error;
    },
  );
  const action = exists ? 'update-stack' : 'create-stack';
  console.log(
    `${exists ? 'Updating' : 'Creating'} the stack (about 15 minutes the first time)…`,
  );
  const unchanged = await aws(
    [
      'cloudformation',
      action,
      '--stack-name',
      stack,
      '--template-url',
      template,
      '--capabilities',
      'CAPABILITY_NAMED_IAM',
      ...(options.roleArn ? ['--role-arn', options.roleArn] : []),
      '--parameters',
      JSON.stringify(
        Object.entries(parameters).map(([ParameterKey, ParameterValue]) => ({
          ParameterKey,
          ParameterValue,
        })),
      ),
    ],
    { changes: true },
  ).then(
    () => false,
    (error: CliError) => {
      if (/No updates are to be performed/.test(error.stderr ?? ''))
        return true;
      throw error;
    },
  );
  if (options.dryRun) return;
  if (unchanged) console.log('The stack is already up to date.');
  else
    await aws([
      'cloudformation',
      'wait',
      exists ? 'stack-update-complete' : 'stack-create-complete',
      '--stack-name',
      stack,
    ]);

  const outputs = await stackOutputs(stack);
  console.log(`\nDone. Open ${outputs.Address} and sign in as ${firstAdmin}.`);
  if (mode !== 'token')
    afterwards.unshift(
      `Set the callback URL of the GitHub ${mode === 'app' ? 'App' : 'OAuth App'} to ${outputs.GitHubCallbackUrl}`,
    );
  afterwards.push(
    'In Settings, add the repositories and choose who may sign in.',
  );
  for (const [index, step] of afterwards.entries())
    console.log(`${index + 1}. ${step}`);
}

// Not when a test imports this file for its functions.
// Compared by real path: npx starts the installer through a symlink.
if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await main();
  } finally {
    terminal.close();
  }
} else {
  terminal.close();
}
