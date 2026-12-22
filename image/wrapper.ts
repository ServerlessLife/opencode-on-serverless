// Session VM entry point. Port 8080 is AgentCore's contract (/ping, /invocations); the forwarder
// (front.ts) serves OpenCode on the session port. The image holds no project: a session clones
// its repository when it starts and runs the repository's install command; a session without a
// repository starts in an empty folder. The checkout and
// OpenCode's data live on the VM's local disk, which is reset whenever the VM stops, so OpenCode's
// database and the unpushed work are saved to session storage and restored when the session wakes up. The wrapper also
// decides when the VM may go to sleep and reports the session's status for the sessions list.
import { execFile, spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import type { Readable, Writable } from 'node:stream';
import { promisify } from 'node:util';
import { askSessionLambda } from './session-lambda.ts';
import { readIdleMinutes, writeStatus } from './status.ts';

type Init = {
  id: string;
  publicOrigin: string;
  user: string;
  name: string;
  repository?: string; // none: an empty folder that never reaches GitHub
  defaultBranch?: string;
  installCommand?: string;
  branch: string;
  password: string;
  secret: string;
  startCommit?: string;
  aws?: { region: string; profile?: string };
  prompt?: string;
  model?: string;
  action?: string; // of the call that started the session; not kept
};

/** The body of an /invocations call: an action, with the session's settings when it is 'init'. */
type Invocation = Partial<Init>;

type State = {
  phase: 'waiting' | 'starting' | 'running' | 'failed';
  busy: boolean;
  lastSave: string | undefined;
  lastError: string | undefined;
  install: string | undefined;
  idleMinutes: number;
  lastActivityAt: number;
};

type BranchWork = {
  commits: number;
  unpushed: number;
  pushed: string;
  uncommitted: number;
  conversations: number;
  title: string | undefined;
};

const { AWS_REGION } = process.env;
if (!AWS_REGION) {
  throw new Error('AWS_REGION is required');
}

const WORKSPACE = process.env.WORKSPACE ?? '/workspace';
const STORAGE = process.env.SESSION_STORAGE ?? '/mnt/session';
const CONTROL_PORT = Number(process.env.CONTROL_PORT ?? 8080);
const OPENCODE_PORT = 8090;
const SESSION_PORT = 8081;
const OPENCODE_URL = `http://127.0.0.1:${OPENCODE_PORT}`;
const DATABASE = path.join(os.homedir(), '.local/share/opencode/opencode.db');
const STORAGE_TYPE = process.env.SESSION_STORAGE_TYPE ?? 'nfs'; // file system type of the mount
const STORAGE_POLL_MS = 200;
const SAVED_STATE_POLL_MS = 500;
const STORAGE_WAIT_MS = 60_000; // how long one call waits for the mount
const BUSY_POLL_MS = 5_000;
const SAVE_EVERY_MS = 5 * 60_000;
const REPORT_EVERY_MS = 60_000; // the sessions list takes a session without a recent report as asleep
const DEFAULT_IDLE_MINUTES = 15; // until the user sets another time on the sessions list
const ACTIVITY_FILE = path.join(os.tmpdir(), 'opencode-cloud-activity'); // touched by the forwarder
const LISTED_CONVERSATIONS = 50;
const INSTALL_LOG = path.join(os.tmpdir(), 'opencode-cloud-install.log');

const stored = (name: string) => path.join(STORAGE, name);
const run = promisify(execFile);
const log = (event: string, details: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ event, ...details }));
/** The message of a caught value: everything thrown here is an Error. */
const messageOf = (error: unknown) => (error as Error).message;

const state: State = {
  phase: 'waiting',
  busy: false,
  lastSave: undefined,
  lastError: undefined,
  install: undefined, // the install command: 'running', 'done' or 'failed (<exit code>)'
  idleMinutes: DEFAULT_IDLE_MINUTES,
  lastActivityAt: 0, // set when the session starts or wakes up, which counts as activity
};
let branchWork: Partial<BranchWork> = {}; // what the sessions list shows about the branch and the conversations
let health: { status: string | undefined; since: number } = {
  status: undefined,
  since: 0,
}; // last /ping answer and when it changed
const timings: Record<string, number> = {}; // milliseconds per step, reported with the state

async function timed<Result>(step: string, work: () => Promise<Result>) {
  const startedAt = Date.now();
  try {
    return await work();
  } finally {
    timings[step] = Date.now() - startedAt;
  }
}
// { id, publicOrigin, user, name, repository, defaultBranch, installCommand, branch, password,
//   startCommit }, and for a session that starts on a task: prompt, model; startCommit is the default branch's commit the session branch started from
let init: Init;
let saving = Promise.resolve();

const isMounted = () =>
  fs
    .readFileSync('/proc/self/mounts', 'utf8')
    .split('\n')
    .map((line) => line.split(' '))
    .some(
      ([, mountPoint, type]) =>
        mountPoint === STORAGE && type?.startsWith(STORAGE_TYPE),
    );

/**
 * Session storage (NFS) is mounted over an empty placeholder disk when a session starts; nothing
 * may read or write the folder before that. AgentCore also runs the container without any session
 * (when a runtime version is created), so this waits for as long as it takes.
 */
async function waitForStorage() {
  while (!isMounted())
    await new Promise((resolve) => setTimeout(resolve, STORAGE_POLL_MS));
}
const storageReady = waitForStorage();

async function git(args: string[], env?: NodeJS.ProcessEnv) {
  const { stdout } = await run('git', args, {
    cwd: WORKSPACE,
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout.trim();
}

/** Runs git with `input` on its standard input; standard output goes to the file `output`, if given. */
function gitPipe(
  args: string[],
  { input, output }: { input: string | Buffer; output?: string },
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn('git', args, {
      cwd: WORKSPACE,
      stdio: ['pipe', output ? fs.openSync(output, 'w') : 'ignore', 'pipe'],
      // The typings have no stdio tuple with a file descriptor, so they cannot tell the pipes exist.
    }) as ChildProcessByStdio<Writable, null, Readable>;
    let errors = '';
    child.stderr.on('data', (chunk: Buffer) => (errors += chunk));
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(`git ${args[0]} failed (${code}): ${errors.trim()}`),
          ),
    );
    child.stdin.end(input);
  });
}

function opencode(pathname: string, body?: unknown) {
  return fetch(OPENCODE_URL + pathname, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Basic ${Buffer.from(`opencode:${init.password}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** Copies a file to session storage through a temporary name, so a stop mid-copy leaves the old one. */
function store(source: string, name: string) {
  fs.copyFileSync(source, stored(`${name}.tmp`));
  fs.renameSync(stored(`${name}.tmp`), stored(name));
}

async function saveDatabase() {
  if (!fs.existsSync(DATABASE)) return;
  const copy = path.join(os.tmpdir(), 'opencode-save.db');
  fs.rmSync(copy, { force: true });
  const database = new DatabaseSync(DATABASE, { readOnly: true });
  try {
    await backup(database, copy);
  } finally {
    database.close();
  }
  store(copy, 'opencode.db');
}

/**
 * Packs everything GitHub does not need to give back: the branch's commits and the uncommitted
 * files (as a snapshot commit). The pack is thin and excludes the start commit explicitly
 * ("--shallow"): in a shallow checkout git cannot see that commit as an ancestor and would pack
 * the whole repository.
 */
async function saveWork() {
  const index = path.join(os.tmpdir(), 'opencode-save-index');
  fs.copyFileSync(path.join(WORKSPACE, '.git/index'), index);
  const env = {
    GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: 'opencode-cloud',
    GIT_AUTHOR_EMAIL: 'opencode-cloud@localhost',
    GIT_COMMITTER_NAME: 'opencode-cloud',
    GIT_COMMITTER_EMAIL: 'opencode-cloud@localhost',
  };
  await git(['add', '-A'], env);
  const tree = await git(['write-tree'], env);
  const head = await git(['rev-parse', 'HEAD']);
  const snapshot = await git(
    ['commit-tree', tree, '-p', head, '-m', 'opencode-cloud snapshot'],
    env,
  );
  const pack = path.join(os.tmpdir(), 'opencode-save.pack');
  await gitPipe(
    ['pack-objects', '--revs', '--thin', '--shallow', '--stdout', '-q'],
    { input: `${snapshot}\n^${init.startCommit}\n`, output: pack },
  );
  store(pack, 'work.pack');
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  fs.writeFileSync(
    stored('work.json.tmp'),
    JSON.stringify({ branch, head, snapshot }),
  );
  fs.renameSync(stored('work.json.tmp'), stored('work.json'));
}

/** Counts for the sessions list: commits on the branch, how many are not pushed, changed files, conversations. */
async function describeWork(): Promise<BranchWork> {
  const count = async (range: string) =>
    Number(await git(['rev-list', '--count', range]));
  const [remote] = init.repository
    ? (await git(['ls-remote', 'origin', `refs/heads/${init.branch}`])).split(
        '\t',
      )
    : [];
  const commits = await count(`${init.startCommit}..HEAD`);
  // A branch pushed from this VM has its remote commit here; one moved elsewhere may not.
  const remoteIsLocal =
    remote &&
    (await git(['cat-file', '-e', `${remote}^{commit}`]).then(
      () => true,
      () => false,
    ));
  const changes = await git(['status', '--porcelain']);
  const listed = await opencode(
    `/api/session?order=desc&limit=${LISTED_CONVERSATIONS}`,
  );
  if (!listed.ok) throw new Error(`OpenCode sessions: ${listed.status}`);
  const { data: conversations } = (await listed.json()) as {
    data: { title?: string }[];
  };
  return {
    commits,
    unpushed: remoteIsLocal ? await count(`${remote}..HEAD`) : commits,
    pushed: remote ? 'yes' : 'no',
    uncommitted: changes ? changes.split('\n').length : 0,
    conversations: conversations.length,
    title: conversations[0]?.title,
  };
}

/** True while the VM should stay up: the agent works, or the last activity is recent enough. */
function awake() {
  const activity = fs.existsSync(ACTIVITY_FILE)
    ? fs.statSync(ACTIVITY_FILE).mtimeMs
    : 0;
  if (state.busy) state.lastActivityAt = Date.now();
  state.lastActivityAt = Math.max(state.lastActivityAt, activity);
  if (state.phase === 'starting') return true;
  // Without a running session (no init yet, or a failed start) there is nothing to keep up.
  if (state.phase !== 'running') return false;
  return (
    state.busy || Date.now() - state.lastActivityAt < state.idleMinutes * 60_000
  );
}

/** Writes the status record of the sessions list and picks up the user's sleep setting. */
async function report() {
  try {
    state.idleMinutes =
      (await readIdleMinutes(init.user)) ?? DEFAULT_IDLE_MINUTES;
    await writeStatus(init.user, init.id, {
      state:
        state.phase === 'running'
          ? state.busy
            ? 'working'
            : 'idle'
          : state.phase,
      updatedAt: new Date().toISOString(),
      lastActivityAt: new Date(state.lastActivityAt).toISOString(),
      idleMinutes: state.idleMinutes,
      install: state.install,
      error: state.lastError,
      ...branchWork,
    });
  } catch (error) {
    // Reporting runs in the background; the failure shows in the log and in the status call.
    state.lastError = `report: ${messageOf(error)}`;
    log('report-failed', { message: messageOf(error) });
  }
}

function save() {
  saving = saving.then(async () => {
    try {
      await timed('saveDatabase', saveDatabase);
      await timed('saveWork', saveWork);
      branchWork = await describeWork();
      state.lastSave = new Date().toISOString();
      state.lastError = undefined;
    } catch (error) {
      // Saving runs in the background; the failure is reported by /ping's log and the status call.
      state.lastError = `save: ${messageOf(error)}`;
      log('save-failed', { message: messageOf(error) });
    }
  });
  return saving;
}

const repositoryUrl = () => `https://github.com/${init.repository}.git`;

/**
 * The start commit of a session without a repository: an empty commit with fixed author and
 * dates, so it is the same every time. Saving leaves it out like a repository's start commit,
 * and a woken session makes it again where one with a repository fetches it from GitHub.
 */
async function emptyStart() {
  const tree = await git(['hash-object', '-t', 'tree', '-w', '/dev/null']);
  const fixed = {
    GIT_AUTHOR_NAME: 'opencode-cloud',
    GIT_AUTHOR_EMAIL: 'opencode-cloud@localhost',
    GIT_AUTHOR_DATE: '1970-01-01T00:00:00Z',
    GIT_COMMITTER_NAME: 'opencode-cloud',
    GIT_COMMITTER_EMAIL: 'opencode-cloud@localhost',
    GIT_COMMITTER_DATE: '1970-01-01T00:00:00Z',
  };
  return git(
    ['commit-tree', tree, '-m', 'Session without a repository'],
    fixed,
  );
}

/** A woken session: the start commit comes from GitHub again, the rest from the saved pack. */
async function restoreWork() {
  const work = JSON.parse(fs.readFileSync(stored('work.json'), 'utf8')) as {
    branch: string;
    head: string;
    snapshot: string;
  };
  await git(['init', '--quiet']);
  if (!init.startCommit)
    throw new Error('the saved session has no start commit');
  if (init.repository) {
    await git(['remote', 'add', 'origin', repositoryUrl()]);
    await git(['fetch', '--quiet', '--depth=1', 'origin', init.startCommit]);
  } else if ((await emptyStart()) !== init.startCommit) {
    throw new Error('the empty start commit came out different');
  }
  await gitPipe(['index-pack', '--stdin', '--fix-thin'], {
    input: fs.readFileSync(stored('work.pack')),
  });
  await git(['checkout', '--quiet', '-B', work.branch, work.head]);
  await git(['restore', `--source=${work.snapshot}`, '--worktree', '--', '.']);
}

async function newBranch() {
  if (!init.repository) {
    await git(['init', '--quiet']);
    init.startCommit = await emptyStart();
    await git(['checkout', '--quiet', '-B', init.branch, init.startCommit]);
    return;
  }
  await run('git', [
    'clone',
    '--quiet',
    '--depth=1',
    `--branch=${init.defaultBranch}`,
    repositoryUrl(),
    WORKSPACE,
  ]);
  await git(['checkout', '--quiet', '-B', init.branch]);
  init.startCommit = await git(['rev-parse', 'HEAD']);
}

/** Runs the repository's install command in the background; OpenCode is usable meanwhile. */
function install() {
  if (!init.installCommand) return;
  state.install = 'running';
  const output = fs.openSync(INSTALL_LOG, 'w');
  const child = spawn('bash', ['-lc', init.installCommand], {
    cwd: WORKSPACE,
    stdio: ['ignore', output, output],
  });
  child.on('exit', (code) => {
    state.install = code === 0 ? 'done' : `failed (${code})`;
    log('install', { code, log: INSTALL_LOG });
    void report();
  });
}

/**
 * AWS access to the repository's project account, when its admins set one up: the AWS CLI and
 * SDKs get short-lived credentials from the token Lambda (credential_process), under the
 * default profile and, if the project's scripts name one, under that profile too.
 */
function configureAws(): NodeJS.ProcessEnv {
  if (!init.aws) return {};
  const settings = `credential_process = node /app/aws-credentials.ts\nregion = ${init.aws.region}\n`;
  const named = init.aws.profile
    ? `[profile ${init.aws.profile}]\n${settings}`
    : '';
  fs.mkdirSync(path.join(os.homedir(), '.aws'), { recursive: true });
  fs.writeFileSync(
    path.join(os.homedir(), '.aws/config'),
    `[default]\n${settings}${named}`,
  );
  // AWS_REGION is the installation's region here; the agent's tools must use the project's.
  return { AWS_REGION: init.aws.region, AWS_DEFAULT_REGION: init.aws.region };
}

async function startOpenCode() {
  // The installation's shared model keys, overlaid with the owner's own.
  const sessionEnv = (await askSessionLambda('env')) as Record<string, string>;
  const child = spawn(
    'opencode',
    [
      'serve',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(OPENCODE_PORT),
      '--cors',
      init.publicOrigin,
    ],
    {
      cwd: WORKSPACE,
      env: {
        ...process.env,
        ...configureAws(),
        ...sessionEnv,
        OPENCODE_PASSWORD: init.password,
      },
      stdio: 'inherit',
    },
  );
  child.on('exit', (code) => {
    // Without OpenCode the VM is useless: end it, the next request starts a fresh one that restores.
    log('opencode-exited', { code });
    process.exit(1);
  });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ready = await opencode('/api/session/active').then(
      (response) => response.ok,
      () => false,
    );
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('OpenCode did not start within 30 seconds');
}

/** Starts the agent on a prompt that came with the session; `model` is "<provider>/<model>". */
async function firstPrompt(text: string, model?: string) {
  const split = model?.indexOf('/');
  const created = await opencode('/api/session', {
    title: init.name,
    model:
      model && split !== undefined
        ? { providerID: model.slice(0, split), id: model.slice(split + 1) }
        : undefined,
  });
  if (!created.ok)
    throw new Error(
      `create OpenCode session: ${created.status} ${await created.text()}`,
    );
  const { data } = (await created.json()) as { data: { id: string } };
  const sent = await opencode(`/api/session/${data.id}/prompt`, { text });
  if (!sent.ok)
    throw new Error(`send first prompt: ${sent.status} ${await sent.text()}`);
}

async function watch() {
  let lastSaveAt = Date.now();
  let lastReportAt = Date.now();
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, BUSY_POLL_MS));
    const response = await opencode('/api/session/active');
    if (!response.ok)
      throw new Error(`OpenCode active sessions: ${response.status}`);
    const active = (await response.json()) as {
      data: Record<string, unknown>;
    };
    const busy = Object.keys(active.data).length > 0;
    const changed = state.busy !== busy;
    const turnEnded = state.busy && !busy;
    state.busy = busy;
    if (turnEnded || Date.now() - lastSaveAt > SAVE_EVERY_MS) {
      lastSaveAt = Date.now();
      await save();
    }
    if (changed || Date.now() - lastReportAt > REPORT_EVERY_MS) {
      lastReportAt = Date.now();
      await report();
    }
  }
}

/** Starts the session: a new one from `input`, a woken one from what session storage holds. */
async function start(input?: Invocation) {
  state.phase = 'starting';
  // Not the process start: AgentCore keeps VMs ready for minutes before a session gets one.
  state.lastActivityAt = Date.now();
  try {
    const woken = fs.existsSync(stored('init.json'));
    const given = woken
      ? (JSON.parse(
          fs.readFileSync(stored('init.json'), 'utf8'),
        ) as Partial<Init> | null)
      : input;
    init = given as Init; // complete once the check below has passed
    if (
      !given?.id ||
      !given?.publicOrigin ||
      !given?.user ||
      !given?.name ||
      (given.repository && !given.defaultBranch) ||
      !given?.branch ||
      !given?.password ||
      !given?.secret
    ) {
      throw new Error(
        'init needs id, publicOrigin, user, name, branch, password and secret, and with a repository its defaultBranch',
      );
    }
    // How the session proves itself to the token Lambda; read by the git credential helper, in
    // this process's git calls and in the agent's shells.
    process.env.SESSION_USER = init.user;
    process.env.SESSION_ID = init.id;
    process.env.SESSION_SECRET = init.secret;
    await report();
    if (woken && fs.existsSync(stored('work.json'))) {
      if (fs.existsSync(stored('opencode.db'))) {
        fs.mkdirSync(path.dirname(DATABASE), { recursive: true });
        fs.copyFileSync(stored('opencode.db'), DATABASE);
      }
      await timed('restoreWork', restoreWork);
    } else {
      await timed('newBranch', newBranch);
    }
    await git(['config', 'user.name', init.user]);
    await git([
      'config',
      'user.email',
      `${init.user}@users.noreply.github.com`,
    ]);
    await timed('startOpenCode', startOpenCode);
    install();
    if (!woken) {
      const { prompt: _prompt, model: _model, action: _action, ...kept } = init;
      fs.writeFileSync(stored('init.json'), JSON.stringify(kept), {
        mode: 0o600,
      });
      if (input?.prompt) await firstPrompt(input.prompt, input.model);
    }
    await save();
    state.phase = 'running';
    await report();
    log('started', { woken, branch: init.branch });
    void watch(); // a failure there ends the process (unhandled rejection)
  } catch (error) {
    state.phase = 'failed';
    state.lastError = messageOf(error);
    log('start-failed', { message: messageOf(error) });
    throw error;
  }
}

function reply(
  response: http.ServerResponse,
  statusCode: number,
  body: unknown,
) {
  response.writeHead(statusCode, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

/** Starts in the background: the caller gets the state at once and OpenCode's port answers when it is up. */
function begin(input?: Invocation) {
  start(input).catch(() => {
    // Already logged and recorded in `state`; the VM stays up so the state can be read.
  });
}

async function invocation(input: Invocation) {
  const tooLate = new Promise<never>((resolve, reject) =>
    setTimeout(
      () => reject(new Error(`session storage is not mounted at ${STORAGE}`)),
      STORAGE_WAIT_MS,
    ),
  );
  await Promise.race([storageReady, tooLate]);
  if (input.action === 'init' && state.phase === 'waiting') begin(input);
  else if (input.action === 'save') await save();
  return { ...state, timings };
}

// The image's files load slowly on first access: read OpenCode's binary while git prepares the branch.
spawn('sh', ['-c', 'cat "$(command -v opencode)" > /dev/null'], {
  stdio: 'ignore',
});

spawn('node', [path.join(import.meta.dirname, 'front.ts')], {
  env: {
    ...process.env,
    PORT: String(SESSION_PORT),
    UPSTREAM_PORT: String(OPENCODE_PORT),
    ACTIVITY_FILE,
  },
  stdio: 'inherit',
}).on('exit', (code) => {
  log('forwarder-exited', { code });
  process.exit(1);
});

http
  .createServer((request, response) => {
    if (request.url === '/ping') {
      // "HealthyBusy" keeps the VM up. Once the answer is "Healthy", AgentCore stops the VM after
      // its own short idle time, counted from the moment the answer changed — so that moment is
      // reported, not the current time (which would restart the count with every ping).
      const status = awake() ? 'HealthyBusy' : 'Healthy';
      if (status !== health.status) {
        health = { status, since: Math.floor(Date.now() / 1000) };
        log('health', health);
      }
      return reply(response, 200, {
        status,
        time_of_last_update: health.since,
      });
    }
    if (request.url?.startsWith('/invocations') && request.method === 'POST') {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk));
      request.on('end', () => {
        invocation(JSON.parse(body || '{}') as Invocation).then(
          (result) => reply(response, 200, result),
          (error) =>
            reply(response, 500, { ...state, error: messageOf(error) }),
        );
      });
      return undefined;
    }
    return reply(response, 404, { error: 'not found' });
  })
  .listen(CONTROL_PORT, '0.0.0.0', () =>
    log('listening', { port: CONTROL_PORT }),
  );

// A woken session has its settings on session storage and starts without any call. Its saved
// files appear a moment after the mount, and the NFS client then keeps answering "no such file"
// from its cache (for up to an hour): creating and removing a file in the folder makes it ask the
// storage again.
await storageReady;
while (state.phase === 'waiting') {
  fs.writeFileSync(stored('.refresh'), '');
  fs.rmSync(stored('.refresh'));
  if (fs.existsSync(stored('init.json'))) begin();
  else await new Promise((resolve) => setTimeout(resolve, SAVED_STATE_POLL_MS));
}
