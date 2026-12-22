#!/usr/bin/env node
// Copies OpenCode's web UI out of the installed `opencode` binary into a folder, for static hosting.
// Usage: node scripts/fetch-ui.ts <output folder>
// OpenCode serves its UI from memory; the file list comes from the UI's own service worker,
// start page and chunk manifest.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [folder] = process.argv.slice(2);
if (!folder) throw new Error('usage: node scripts/fetch-ui.ts <output folder>');
// A constant of its own, so that the functions below see a string.
const output: string = folder;

const PORT = 18_000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}/`;
const LISTS = ['index.html', 'sw.js', 'split-manifest.json'];

const server = spawn(
  'opencode',
  ['serve', '--hostname', '127.0.0.1', '--port', String(PORT)],
  {
    env: { ...process.env, OPENCODE_PASSWORD: 'fetch-ui' },
    stdio: 'ignore',
  },
);

async function download(name: string): Promise<Buffer | undefined> {
  const response = await fetch(BASE + (name === 'index.html' ? '' : name));
  // Unknown paths answer with the start page, so HTML for anything else means "no such file".
  const isPage = response.headers.get('content-type')?.startsWith('text/html');
  if (!response.ok || (isPage && name !== 'index.html')) return undefined;
  const content = Buffer.from(await response.arrayBuffer());
  const file = path.join(output, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return content;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const up = await fetch(BASE).then(
      (response) => response.ok,
      () => false,
    );
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('opencode serve did not start');
}

try {
  await waitForServer();
  // Quoted names in the three lists, plus the fonts and icon tables that are only named inside the
  // WebAssembly modules (there the names run together without separators).
  const quoted = /["'(=]([\w][\w./-]*\.[a-z0-9]{2,11})(?:\?[^"')\s]*)?["')]/g;
  const embedded =
    /((?:fonts|icons|plugins)\/[\w-]+(?:\.[\w-]+)*?\.(?:otf|woff2|json|png|svg|psbcpack))/g;
  const queue = [...LISTS];
  const seen = new Set(queue);
  let saved = 0;
  let name: string | undefined;
  while ((name = queue.shift()) !== undefined) {
    const content = await download(name);
    if (!content) {
      if (LISTS.includes(name))
        throw new Error(`OpenCode does not serve ${name}`);
      continue;
    }
    saved += 1;
    if (!/\.(html|js|json|wasm)$/.test(name)) continue;
    const text = content.toString('latin1');
    const found = [...text.matchAll(LISTS.includes(name) ? quoted : embedded)];
    for (const [, candidate] of found) {
      if (candidate !== undefined && !seen.has(candidate)) {
        seen.add(candidate);
        queue.push(candidate);
      }
    }
  }
  console.log(`saved ${saved} files to ${output}`);
} finally {
  server.kill();
}
