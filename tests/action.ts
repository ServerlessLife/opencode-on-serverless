import http from 'node:http';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
const seen: unknown[][] = [];
const server = http
  .createServer((q, r) => {
    let b = '';
    q.on('data', (c: Buffer) => (b += c)).on('end', () => {
      seen.push([
        q.method,
        q.url,
        q.headers.authorization,
        q.headers['x-github-token'],
        q.headers['x-amz-content-sha256'] ===
          crypto.createHash('sha256').update(b).digest('hex'),
        b,
      ]);
      if (q.url?.startsWith('/idtoken')) {
        r.end(JSON.stringify({ value: 'the-jwt' }));
        return;
      }
      const fail = (JSON.parse(b) as { prompt: string }).prompt === 'fail';
      r.writeHead(fail ? 403 : 201);
      r.end(
        JSON.stringify(
          fail
            ? { error: 'x/y may not start tasks' }
            : {
                name: 'calm-otter-1',
                owner: 'dev1',
                repository: 'x/y',
                branch: 'opencode/calm-otter-1',
                url: 'u',
              },
        ),
      );
    });
  })
  .listen(0, () => void runCases());
async function runCases(): Promise<void> {
  const port = (server.address() as AddressInfo).port;
  const out = `${os.tmpdir()}/opencode-action-test-output`;
  const run = (prompt: string, extra: Record<string, string> = {}) =>
    new Promise<unknown[]>((done) =>
      execFile(
        'node',
        [
          new URL(
            '../.github/actions/start-task/start-task.ts',
            import.meta.url,
          ).pathname,
        ],
        {
          env: {
            PATH: process.env.PATH,
            TASK_URL: `http://127.0.0.1:${port}/sessions.html`,
            TASK_PROMPT: prompt,
            TASK_MODEL: '',
            ACTIONS_ID_TOKEN_REQUEST_URL: `http://127.0.0.1:${port}/idtoken?api-version=2`,
            ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'rt',
            GITHUB_OUTPUT: out,
            ...extra,
          },
        },
        (e, so, se) =>
          done([
            e?.code ?? 0,
            so.trim(),
            se.split('\n').find((l) => l.startsWith('Error')),
          ]),
      ),
    );
  fs.rmSync(out, { force: true });
  console.log(await run('do it'));
  console.log(seen);
  console.log(fs.readFileSync(out, 'utf8'));
  console.log(await run('fail'));
  seen.length = 0;
  await run('with entry', { TASK_ENTRY: 'api: deploy' });
  console.log('entry sent:', seen.at(-1)?.at(-1));
  console.log(await run('x', { ACTIONS_ID_TOKEN_REQUEST_URL: '' }));
  server.close();
}
