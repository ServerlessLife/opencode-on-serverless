#!/usr/bin/env node
// The AWS CLI and SDKs run this as `credential_process` (see ~/.aws/config, written by the
// wrapper): it prints short-lived credentials for the repository's project account, from the
// token Lambda, cached until shortly before they expire.
import fs from 'node:fs';
import { askSessionLambda } from './session-lambda.ts';

const CACHE = '/tmp/aws-credentials.json';
const MARGIN_MS = 5 * 60 * 1000;

function cached() {
  if (!fs.existsSync(CACHE)) return undefined;
  const text = fs.readFileSync(CACHE, 'utf8');
  const { Expiration } = JSON.parse(text) as { Expiration: string };
  return Date.parse(Expiration) - Date.now() > MARGIN_MS ? text : undefined;
}

async function fresh() {
  const text = JSON.stringify(await askSessionLambda('aws'));
  fs.writeFileSync(CACHE, text, { mode: 0o600 });
  return text;
}

process.stdout.write(cached() ?? (await fresh()));
