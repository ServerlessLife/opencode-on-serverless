#!/usr/bin/env node
// Prints a GitHub token for the session's repository (from the token Lambda), cached until shortly before it expires.
// Used by the git credential helper and the gh wrapper.
import fs from 'node:fs';
import { askSessionLambda } from './session-lambda.ts';

type GithubToken = { token: string; expires_at: string };

const CACHE = '/tmp/github-token.json';
const MARGIN_MS = 5 * 60 * 1000;

function cached() {
  if (!fs.existsSync(CACHE)) return undefined;
  const entry = JSON.parse(fs.readFileSync(CACHE, 'utf8')) as GithubToken;
  return Date.parse(entry.expires_at) - Date.now() > MARGIN_MS
    ? entry.token
    : undefined;
}

async function fresh() {
  const entry = (await askSessionLambda('github')) as GithubToken;
  fs.writeFileSync(CACHE, JSON.stringify(entry), { mode: 0o600 });
  return entry.token;
}

process.stdout.write(cached() ?? (await fresh()));
