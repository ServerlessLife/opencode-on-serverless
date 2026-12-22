// Runs on the sessions page and, as an overlay, on top of OpenCode's web UI (same address).
// Keeps the login token fresh, keeps OpenCode's server list equal to the user's session VMs,
// and offers "New VM": a new session VM, opened in OpenCode's own new-session window.
import type { Me, SettingsPage, VersionAnswer } from './settings.ts';
import { followOpenCodeScheme, LOGO, MARK, useStyle } from './style.ts';

const SERVER_LIST_KEY = 'opencode.global.dat:server'; // read by OpenCode's web UI (2.6.x)
const APPLIED_KEY = 'opencode-cloud:applied';
const DISMISSED_RELEASE_KEY = 'opencode-cloud:dismissed-release'; // a release's notice closed here
const RENEW_EVERY_MS = 30 * 60 * 1000; // the login token lasts one hour
const PAUSE_CHECK_MS = 60 * 1000;
const LIST_REFRESH_MS = 1000; // while the sessions list is on screen
const START_ATTEMPTS = 40;
const START_RETRY_MS = 3000;
const WORKSPACE = '/workspace'; // the repository's folder in every session VM

/** Calls the portal; cloud.ts passes it to settings.ts. */
export type Api = (
  method: string,
  path: string,
  body?: unknown,
) => Promise<unknown>;

/** Creates a DOM element; cloud.ts passes it to settings.ts. */
export type CreateElement = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties?: Partial<HTMLElementTagNameMap[K]>,
  children?: (Node | string)[],
) => HTMLElementTagNameMap[K];

/** A session as the portal lists it: what it stored, plus what the VM last reported. */
type Session = {
  id: string;
  name: string;
  repository?: string;
  label?: string; // the name of the session's repository entry
  branch: string;
  endpointId: string;
  password: string;
  createdAt: string;
  stopped: boolean;
  state: string;
  title?: string;
  error?: string;
  install?: string;
  lastActivityAt?: string;
  idleMinutes?: number; // the sleep time the VM last read
  conversations?: number;
  commits?: number;
  unpushed?: number;
  uncommitted?: number;
};

/** A repository entry the user may start a VM with; a repository can have several. */
type Entry = {
  id: string;
  label: string;
  repository: string;
  aws: 'none' | 'role' | 'broker' | 'keys';
  limited: boolean; // only some people may use it
};

type SessionsAnswer = {
  login: string;
  sessions: Session[];
  settings: { idleMinutes: number; idleChoices: number[] };
  entries: Entry[];
  admin: boolean;
  githubToken: boolean;
};

type SessionsList = HTMLDivElement & { refresh: () => Promise<Session[]> };

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function api(
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const text = body === undefined ? '' : JSON.stringify(body);
  // CloudFront signs the request to the portal Lambda, which needs the body's hash from the sender.
  const headers = {
    'content-type': 'application/json',
    'x-amz-content-sha256': await sha256Hex(text),
  };
  const send = () => fetch(path, { method, headers, body: text || undefined });
  let response = await send();
  if (response.status === 401) {
    const renewed = await fetch('/auth/refresh');
    if (!renewed.ok) {
      location.href = '/auth/login';
      throw new Error('Not signed in: going to the login page');
    }
    response = await send();
  }
  if (!response.ok) {
    const answer = await response.text();
    // The portal explains a refusal in `error`; anything else is shown as it came.
    const message = answer.startsWith('{')
      ? (JSON.parse(answer) as { error?: string }).error
      : '';
    throw new Error(
      message || `${method} ${path}: ${response.status} ${answer}`,
    );
  }
  return response.json();
}

let idleMinutes = 15; // the user's sleep setting, replaced by what the portal returns
let entries: Entry[] = []; // what a new VM can be started with, replaced by what the portal returns
// What the portal said of the signed-in person; it checks the admin list again on every call.
let openCodeReady = false; // whether a session runs, which OpenCode needs to connect to
let lastSessions: Session[] = []; // as last read, for the status in the bar
let me: Me & { login: string } = {
  login: '',
  admin: false,
  githubToken: false,
  idleMinutes,
  idleChoices: [],
};

/** Reads the user's sessions and keeps what else the portal says with them. */
async function loadSessions(): Promise<SessionsAnswer> {
  const answer = (await api('GET', '/api/sessions')) as SessionsAnswer;
  idleMinutes = answer.settings.idleMinutes;
  entries = answer.entries;
  lastSessions = answer.sessions;
  openCodeReady = running(answer.sessions).length > 0;
  for (const tab of document.querySelectorAll<HTMLElement>('.oc-opencode-tab'))
    markOpenCodeTab(tab);
  for (const button of document.querySelectorAll<HTMLElement>(
    '.oc-sessions-status',
  ))
    describeStatus(button);
  me = {
    login: answer.login,
    admin: answer.admin,
    githubToken: answer.githubToken,
    idleMinutes: answer.settings.idleMinutes,
    idleChoices: answer.settings.idleChoices,
  };
  return answer;
}

const sessionUrl = (session: Session) =>
  `${location.origin}/s/${session.endpointId}`;

/** Stopped sessions stay out of OpenCode: a connection from it would start their VM again. */
const running = (sessions: Session[]) =>
  sessions.filter((session) => !session.stopped);

/** Writes the running sessions as OpenCode's server list; true when the list changed. */
function syncServers(sessions: Session[]): boolean {
  const list = running(sessions).map((session) => ({
    type: 'http',
    http: { url: sessionUrl(session), password: session.password },
    displayName: session.name,
  }));
  const wanted = JSON.stringify(list);
  if (localStorage.getItem(APPLIED_KEY) === wanted) return false;
  localStorage.setItem(SERVER_LIST_KEY, JSON.stringify({ hidden: {}, list }));
  localStorage.setItem(APPLIED_KEY, wanted);
  return true;
}

/** Waits until the session's OpenCode answers (the VM boots, prepares the branch and starts it). */
async function sessionReady(session: Session): Promise<void> {
  for (let attempt = 0; attempt < START_ATTEMPTS; attempt += 1) {
    const response = await fetch(`${sessionUrl(session)}/api/session/active`, {
      headers: {
        authorization: `Basic ${btoa(`opencode:${session.password}`)}`,
      },
    });
    if (response.ok) return;
    await new Promise((resolve) => setTimeout(resolve, START_RETRY_MS));
  }
  throw new Error(
    'The session did not start. Try again, or check the session VM logs.',
  );
}

/**
 * Makes OpenCode start in its new-session window on this session VM: a draft tab in the stored
 * state of this browser window (OpenCode 2.6.x). Before OpenCode has run once in this browser
 * there is no such state, and it starts on Home, which lists the VM.
 */
function openDraft(session: Session): void {
  const windowKey = Object.keys(localStorage).find((key) =>
    key.startsWith('opencode.settings:browserLastWindow.'),
  );
  if (!windowKey) return;
  // The key was just found in localStorage, so it has a value.
  const windowId = JSON.parse(localStorage.getItem(windowKey)!) as string;
  const prefix = `opencode.window.${windowId}.dat:`;
  const server = sessionUrl(session);
  const draftID = `draft_${crypto.randomUUID().replaceAll('-', '').slice(0, 26)}`;
  const tabs = JSON.parse(
    localStorage.getItem(`${prefix}tabs`) ?? '[]',
  ) as unknown[];
  tabs.push({ type: 'draft', draftID, server, directory: WORKSPACE });
  localStorage.setItem(`${prefix}tabs`, JSON.stringify(tabs));
  localStorage.setItem(
    `${prefix}lastActiveUrl`,
    JSON.stringify(`/new-session?draftId=${draftID}`),
  );
  localStorage.setItem(
    'opencode.global.dat:layout',
    JSON.stringify({ home: { selection: { server, directory: WORKSPACE } } }),
  );
}

/** Creates a session VM and opens OpenCode on it; the prompt and model are chosen there. */
async function newVm(entry: Entry | null): Promise<void> {
  const session = (await api('POST', '/api/sessions', {
    entry: entry?.id ?? null,
  })) as Session;
  await sessionReady(session);
  const { sessions } = await loadSessions();
  syncServers(sessions);
  openDraft(session);
  location.href = '/';
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties?: Partial<HTMLElementTagNameMap[K]>,
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

/**
 * Covers the page while a VM starts, so that the session shown behind it is not mistaken for the
 * new one. Returns a function that turns the screen into an error message with a Close button.
 */
function startingScreen(entry: Entry | null): (error: Error) => void {
  const started = Date.now();
  const text = element('p', { className: 'oc-weak' });
  const bar = element('div', {});
  const tick = () => {
    const seconds = Math.round((Date.now() - started) / 1000);
    text.textContent = `About 45 seconds (${seconds} s so far). OpenCode then opens on the new VM.`;
    bar.style.width = `${Math.min(95, (seconds / 45) * 100)}%`;
  };
  tick();
  const timer = setInterval(tick, 1000);
  const title = element('h2', {
    textContent: entry
      ? `Starting a VM for ${entry.label}`
      : 'Starting a VM without a repository',
  });
  const progress = element('div', { className: 'oc-progress' }, [bar]);
  const dialog = element('dialog', { className: 'oc oc-dialog' }, [
    title,
    progress,
    text,
  ]);
  dialog.addEventListener('cancel', (event) => event.preventDefault()); // Escape does not stop the start
  document.body.append(dialog);
  dialog.showModal();
  return (error) => {
    clearInterval(timer);
    title.textContent = 'The VM did not start';
    progress.remove();
    text.textContent = error.message;
    const close = element('button', {
      type: 'button',
      className: 'oc-btn',
      textContent: 'Close',
    });
    close.addEventListener('click', () => dialog.remove());
    dialog.append(element('div', { className: 'oc-actions' }, [close]));
  };
}

/** Starts a VM with the repository entry (null: none) behind the covering start screen. */
function startVm(entry: Entry | null): void {
  const failed = startingScreen(entry);
  newVm(entry).catch((error: unknown) => {
    failed(error as Error);
    throw error;
  });
}

/** Opens Settings; `closed` runs when it closes, after the sessions list was read again. */
async function showSettings(
  closed: () => unknown = () => undefined,
  page?: SettingsPage,
): Promise<void> {
  const { openSettings } = await import('./settings.ts');
  await openSettings({
    api,
    element,
    me,
    nav: navBar('settings'),
    page,
    closed: async () => {
      await loadSessions();
      await closed();
    },
  });
}

type Place = 'sessions' | 'settings' | 'opencode';

const settingsDialog = () =>
  document.querySelector<HTMLDialogElement>('dialog.oc-settings');

function markOpenCodeTab(tab: HTMLElement): void {
  tab.ariaDisabled = String(!openCodeReady);
  tab.title = openCodeReady
    ? ''
    : 'Open or start a session first: OpenCode works on a running session';
}

/** What the status button says: how many sessions work, else just "Sessions". */
function describeStatus(button: HTMLElement): void {
  const working = lastSessions.filter((session) => session.state === 'working');
  button.querySelector('.oc-label')!.textContent =
    working.length > 0 ? `${working.length} working` : 'Sessions';
  button.querySelector<HTMLElement>('.oc-dot')!.dataset.state =
    working.length > 0
      ? 'working'
      : running(lastSessions).length > 0
        ? 'idle'
        : 'asleep';
}

/** "Serverless hosting" with the bird of the logo: whose screens these are. */
function brand(className: string): HTMLElement {
  const label = element('span', {
    className: `oc-brand ${className}`,
    textContent: 'Serverless hosting',
  });
  label.insertAdjacentHTML('afterbegin', MARK); // a constant icon
  return label;
}

/**
 * The three places as tabs, `current` marked. Settings opens over the sessions page, so there
 * Sessions and Settings switch in place; over OpenCode the tabs are plain links. Everything that
 * leaves the screen carries `oc-leave`, so Settings can ask first about unsaved changes.
 */
function placeTabs(current: Place, className: string): HTMLElement {
  const tab = (place: Place, textContent: string, href: string) => {
    const link = element('a', {
      className: `oc-tab oc-leave oc-${place}-tab`,
      href,
      textContent,
    });
    if (place === current) link.ariaCurrent = 'page';
    return link;
  };
  const sessionsTab = tab('sessions', 'Sessions', '/sessions.html');
  const settingsTab = tab('settings', 'Settings', '/sessions.html#settings');
  const openCodeTab = tab('opencode', 'OpenCode', '/');
  markOpenCodeTab(openCodeTab);
  openCodeTab.addEventListener('click', (event) => {
    if (openCodeTab.ariaDisabled === 'true') event.preventDefault();
  });
  if (current !== 'opencode') {
    sessionsTab.addEventListener('click', (event) => {
      event.preventDefault();
      settingsDialog()?.close();
    });
    settingsTab.addEventListener('click', (event) => {
      event.preventDefault();
      if (!settingsDialog()) void showSettings();
    });
  }
  return element('div', { className: `oc-track ${className}` }, [
    sessionsTab,
    settingsTab,
    openCodeTab,
  ]);
}

/** The status button and the short list of sessions it opens (on a phone, everything else too). */
function sessionsPanel(current: Place): HTMLButtonElement {
  const status = element(
    'button',
    { type: 'button', className: 'oc-sessions-status', title: 'Your sessions' },
    [
      element('span', { className: 'oc-dot', ariaHidden: 'true' }),
      element('span', { className: 'oc-label oc-desk' }),
      element('span', { ariaHidden: 'true', textContent: '▾' }),
    ],
  );
  status.insertAdjacentHTML(
    'afterbegin',
    MARK.replace('oc-mark', 'oc-mark oc-mobile'),
  );
  describeStatus(status);
  const items = element('div', {});
  const panel = element(
    'dialog',
    { className: 'oc oc-dialog oc-pop', ariaLabel: 'Your sessions' },
    [
      brand('oc-mobile'),
      placeTabs(current, 'oc-mobile'),
      element('p', { className: 'oc-label', textContent: 'Your sessions' }),
      items,
      newVmButton('oc-btn oc-primary oc-leave oc-mobile'),
    ],
  );
  const fill = (list: Session[]) =>
    items.replaceChildren(
      ...list.map((session) => {
        const item = element(
          'button',
          {
            type: 'button',
            className: 'oc-plain oc-item oc-leave',
            title: session.stopped ? 'Start and open' : 'Open',
          },
          [
            element('span', { className: 'oc-dot', ariaHidden: 'true' }),
            element('div', {}, [
              element('b', { textContent: session.title ?? session.name }),
              element('small', {
                textContent:
                  session.label ?? session.repository ?? 'no repository',
              }),
            ]),
            element('span', {
              textContent: STATE_LABELS[session.state] ?? session.state,
            }),
          ],
        );
        item.querySelector<HTMLElement>('.oc-dot')!.dataset.state =
          session.state;
        item.addEventListener('click', () => {
          item.disabled = true;
          if (session.stopped) void startAndOpen(session);
          else open(session, list);
        });
        return item;
      }),
    );
  let refreshing: ReturnType<typeof setInterval> | undefined;
  const refresh = async () => fill((await loadSessions()).sessions);
  status.addEventListener('click', async () => {
    await refresh();
    document.body.append(panel);
    panel.showModal();
    refreshing = setInterval(() => void refresh(), LIST_REFRESH_MS);
  });
  panel.addEventListener('click', (event) => {
    const target = event.target as Element;
    // a click on the backdrop, or on something that goes elsewhere
    if (target === panel || target.closest('.oc-leave')) panel.close();
  });
  panel.addEventListener('close', () => {
    clearInterval(refreshing);
    panel.remove();
  });
  return status;
}

/**
 * The bar every screen shares, always at the right end of the title strip: "Serverless hosting",
 * the status of the sessions (opens their list), the three places and + New VM. On a phone only
 * the status button shows; its sheet holds the rest.
 */
function navBar(current: Place): HTMLElement {
  return element(
    'nav',
    {
      className: `oc oc-nav${current === 'opencode' ? ' oc-overlay' : ''}`,
      ariaLabel: 'Serverless hosting',
    },
    [
      brand('oc-desk'),
      element('span', { className: 'oc-divider oc-desk' }),
      sessionsPanel(current),
      placeTabs(current, 'oc-desk'),
      newVmButton('oc-btn oc-primary oc-new oc-leave oc-desk'),
    ],
  );
}

function newVmButton(className = 'oc-btn oc-primary'): HTMLButtonElement {
  const button = element('button', {
    type: 'button',
    className,
    textContent: '+ New VM',
    title: 'Starts a new session VM on a fresh branch (about 45 seconds)',
  });
  button.addEventListener('click', chooseRepository);
  return button;
}

/** What New VM says about an entry's AWS access. */
const AWS_LABELS: Record<Entry['aws'], string> = {
  none: 'No AWS access',
  role: 'AWS: role in the project account',
  broker: 'AWS: broker in the project account',
  keys: 'AWS: access keys',
};

/**
 * Asks which repository entry the new VM is for, or none (with a warning what that means). Every
 * entry is its own choice, named as the admin named it. Admins can go to Settings from here to
 * add a repository; the question comes back when Settings closes.
 */
function chooseRepository(): void {
  const choice = (value: string, content: Node[]) =>
    element('label', {}, [
      element('input', {
        type: 'radio',
        name: 'oc-repository',
        value,
        checked: value === (entries[0]?.id ?? ''),
      }),
      element('span', {}, content),
    ]);
  const choices = element('div', { className: 'oc-choices' }, [
    ...entries.map((entry) =>
      choice(entry.id, [
        element('b', { className: 'oc-entry', textContent: entry.label }),
        element('span', {
          className: 'oc-mono oc-weak oc-entry',
          textContent: entry.repository,
        }),
        element('small', {
          className: 'oc-weak oc-entry',
          textContent: [
            AWS_LABELS[entry.aws],
            entry.limited ? 'only some people' : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }),
      ]),
    ),
    choice('', [document.createTextNode('No repository')]),
  ]);
  const warning = element('p', {
    className: 'oc-warning',
    textContent:
      'A VM without a repository starts in an empty folder and cannot push anywhere. Its files stay while the session exists, also asleep, but are lost for good when you delete it or when the installation gets a new session image.',
  });
  const selected = () =>
    choices.querySelector<HTMLInputElement>('input:checked')?.value ?? '';
  const showWarning = () => (warning.hidden = selected() !== '');
  choices.addEventListener('change', showWarning);
  showWarning();
  const settings = element('button', {
    type: 'button',
    className: 'oc-plain oc-link',
    textContent: 'Add a repository in Settings',
  });
  settings.addEventListener('click', () => {
    dialog.remove();
    void showSettings(chooseRepository, 'new-repository');
  });
  const cancel = element('button', {
    type: 'button',
    className: 'oc-btn',
    textContent: 'Cancel',
  });
  const start = element('button', {
    type: 'button',
    className: 'oc-btn oc-primary',
    textContent: 'Start VM',
  });
  start.addEventListener('click', () => {
    dialog.remove();
    startVm(entries.find((entry) => entry.id === selected()) ?? null);
  });
  const intro =
    entries.length > 0
      ? "It starts on a new branch from the repository's default branch."
      : me.admin
        ? 'No repository is set up yet. A VM normally works on a GitHub repository: add one in Settings first.'
        : 'No repository is set up yet. A VM normally works on a GitHub repository: ask an admin to add one in Settings.';
  const dialog = element(
    'dialog',
    { className: 'oc oc-dialog', ariaLabel: 'New VM' },
    [
      element('div', {}, [
        element('h2', { textContent: 'New VM' }),
        element('p', { className: 'oc-weak', textContent: intro }),
      ]),
      choices,
      warning,
      element('div', { className: 'oc-actions' }, [
        ...(me.admin ? [settings] : []),
        cancel,
        start,
      ]),
    ],
  );
  cancel.addEventListener('click', () => dialog.remove());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

const STATE_LABELS: Record<string, string> = {
  starting: 'Starting',
  working: 'Working',
  idle: 'Ready',
  asleep: 'Asleep',
  stopped: 'Stopped',
  failed: 'Failed',
};

function timeAgo(isoTime: string | undefined): string {
  if (!isoTime) return '';
  const minutes = Math.round((Date.now() - Date.parse(isoTime)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / (24 * 60))} days ago`;
}

const count = (number: number, noun: string) =>
  `${number} ${noun}${number === 1 ? '' : 's'}`;

/** What the VM last reported about the branch, e.g. "2 commits (1 not pushed), 3 changed files". */
function workSummary(session: Session): string {
  if (session.commits === undefined) return '';
  const notPushed =
    session.commits > 0 && (session.unpushed ?? 0) > 0
      ? ` (${session.unpushed} not pushed)`
      : '';
  const changed =
    session.uncommitted !== undefined && session.uncommitted > 0
      ? `, ${count(session.uncommitted, 'changed file')}`
      : '';
  return `${count(session.commits, 'commit')}${notPushed}${changed}`;
}

/** The second line of a session: its repository, its work and its chats. */
const sessionMeta = (session: Session) =>
  [
    session.label ?? session.repository ?? 'no repository',
    workSummary(session),
    session.conversations ? count(session.conversations, 'chat') : '',
  ]
    .filter(Boolean)
    .join(' · ');

/** When a ready VM goes to sleep, from what it last reported (up to a minute old). */
function sleepsIn(session: Session): string {
  if (!session.lastActivityAt || !session.idleMinutes) return '';
  const minutes = Math.ceil(
    (Date.parse(session.lastActivityAt) +
      session.idleMinutes * 60_000 -
      Date.now()) /
      60_000,
  );
  if (minutes < 1) return 'going to sleep';
  return minutes < 60
    ? `sleeps in ${minutes} min`
    : `sleeps in ${Math.round(minutes / 60)} h`;
}

/** What the session is doing, and since when or what went wrong. */
const sessionWhen = (session: Session) =>
  session.error ??
  (session.install === 'running'
    ? 'installing…'
    : session.install?.startsWith('failed')
      ? `install ${session.install}`
      : session.state === 'idle'
        ? sleepsIn(session)
        : timeAgo(session.lastActivityAt));

const LIST_STYLE = `
  main.oc-panel { min-height: calc(100vh - 56px); }
  .oc-sessions-page { max-width: 960px; margin: 0 auto; padding: 32px; display: flex; flex-direction: column; gap: 20px; }
  .oc-sessions-page header p { margin: 4px 0 0; }
  .oc-sessions-page > p { margin: 0; font-size: 13px; }
  .oc-session { display: grid; grid-template-columns: 8px minmax(0, 1fr) 160px auto auto; gap: 6px 16px;
    align-items: center; padding: 14px 0; }
  .oc-session + .oc-session { border-top: 1px solid var(--line); }
  .oc-session .oc-dot { align-self: start; margin-top: 7px; }
  .oc-session .oc-title { display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; }
  .oc-session .oc-title b { font-weight: 500; overflow-wrap: anywhere; }
  .oc-session .oc-title .oc-mono { font-size: 12px; color: var(--weak); }
  .oc-session small { display: block; color: var(--weak); font-size: 13px; overflow-wrap: anywhere; }
  .oc-session .oc-open { min-width: 72px; justify-content: center; }
  .oc-session .oc-more { position: relative; }
  .oc-session .oc-more > button { width: 32px; height: 32px; padding: 0; text-align: center; font-size: 18px; color: var(--weak); }
  .oc-menu { position: absolute; right: 0; top: 36px; z-index: 2; width: 180px; padding: 4px; display: flex; flex-direction: column;
    border: 1px solid var(--line); border-radius: 8px; background: var(--bg); box-shadow: 0 8px 24px rgb(0 0 0 / 0.12); }
  .oc-menu .oc-plain { padding: 8px 10px; }
  .oc-notice { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
  .oc-notice span { flex: 1 1 300px; }
  .oc-notice .oc-btn { padding: 4px 10px; background: transparent; border-color: currentColor; color: inherit; }
  @media (max-width: 600px) {
    .oc-sessions-page { padding: 24px 16px; }
    .oc-session { grid-template-columns: 8px minmax(0, 1fr) 44px; }
    .oc-session > div:nth-child(2) { grid-column: 2 / 4; }
    .oc-session > .oc-state { grid-column: 2 / 4; }
    .oc-session > .oc-state small { display: inline; margin-left: 6px; }
    .oc-session > .oc-open { grid-column: 2; padding: 9px; }
    .oc-session > .oc-more { grid-column: 3; }
    .oc-session .oc-more > button { width: 44px; height: 40px; border: 1px solid var(--line); }
  }`;

/** Opens OpenCode's new-session window on the session's VM. */
function open(session: Session, sessions: Session[]): void {
  syncServers(sessions);
  openDraft(session);
  location.href = '/';
}

/** Starts a stopped session again and opens it. */
async function startAndOpen(session: Session): Promise<void> {
  await api('POST', `/api/sessions/${encodeURIComponent(session.id)}/start`);
  const { sessions: started } = await loadSessions();
  open(session, started);
}

/**
 * The sessions list of the sessions page. `list.refresh()` reads the portal again; the portal
 * answers from its tables, so listing never wakes a VM.
 */
function sessionsList(): SessionsList {
  const card = element('div', { className: 'oc-card' });
  let menu: HTMLElement | undefined; // the open "⋯" menu, if any
  const closeMenu = () => {
    menu?.remove();
    menu = undefined;
  };
  addEventListener('click', (event) => {
    if (menu && !(event.target as Element).closest('.oc-more')) closeMenu();
  });
  const act = (
    label: string,
    work: () => Promise<boolean | void>,
    className = 'oc-btn',
  ) => {
    const button = element('button', {
      type: 'button',
      className,
      textContent: label,
    });
    // `work` returns true when it changed the list; the button is free again before the redraw.
    const run = async () => {
      button.disabled = true;
      closeMenu();
      const listChanged = await work();
      button.disabled = false;
      if (listChanged) await refresh();
    };
    button.addEventListener('click', () => void run());
    return button;
  };
  const row = (session: Session, sessions: Session[]) => {
    const path = `/api/sessions/${encodeURIComponent(session.id)}`;
    // Opening a session shows OpenCode's new-session window on its VM (an asleep VM wakes up).
    const main = session.stopped
      ? act('Start', () => startAndOpen(session), 'oc-btn oc-open')
      : act('Open', async () => open(session, sessions), 'oc-btn oc-open');
    const stop = act(
      'Stop',
      async () => {
        await api('POST', `${path}/stop`);
        return true;
      },
      'oc-plain',
    );
    const remove = act(
      'Delete…',
      async () => {
        const lost = !session.repository
          ? ' It has no repository: all its files will be lost.'
          : (session.unpushed ?? 0) > 0 || (session.uncommitted ?? 0) > 0
            ? ' Its work that is not pushed will be lost.'
            : '';
        if (!confirm(`Delete the session ${session.name}?${lost}`))
          return false;
        await api('DELETE', path);
        return true;
      },
      'oc-plain oc-danger',
    );
    const more = element('button', {
      type: 'button',
      className: 'oc-plain',
      textContent: '⋯',
      ariaLabel: `More for ${session.name}`,
      ariaHasPopup: 'menu',
    });
    const moreBox = element('div', { className: 'oc-more' }, [more]);
    more.addEventListener('click', () => {
      const wasOpen = menu?.parentElement === moreBox;
      closeMenu();
      if (wasOpen) return;
      menu = element('div', { className: 'oc-menu', role: 'menu' }, [
        ...(session.stopped ? [] : [stop]),
        remove,
      ]);
      moreBox.append(menu);
    });
    return element(
      'div',
      {
        className: 'oc-session',
        title: `Created ${new Date(session.createdAt).toLocaleString()} · branch ${session.branch}`,
      },
      [
        element('span', { className: 'oc-dot', ariaHidden: 'true' }),
        element('div', {}, [
          element('div', { className: 'oc-title' }, [
            element('b', { textContent: session.title ?? session.name }),
            ...(session.title
              ? [
                  element('span', {
                    className: 'oc-mono',
                    textContent: session.name,
                  }),
                ]
              : []),
          ]),
          element('small', { textContent: sessionMeta(session) }),
        ]),
        element('div', { className: 'oc-state' }, [
          STATE_LABELS[session.state] ?? session.state,
          element('small', { textContent: sessionWhen(session) }),
        ]),
        main,
        moreBox,
      ],
    );
  };
  const refresh = async () => {
    const { sessions } = await loadSessions();
    const rows = sessions.map((session) => row(session, sessions));
    for (const [index, session] of sessions.entries())
      rows[index]!.querySelector<HTMLElement>('.oc-dot')!.dataset.state =
        session.state;
    // A button in use (a click being handled) or an open menu must not be replaced under the user.
    if (!card.querySelector('button:disabled') && !menu)
      card.replaceChildren(
        ...(rows.length > 0
          ? rows
          : [
              element('div', {
                className: 'oc-row oc-weak',
                textContent: 'No sessions yet. Start one with + New VM.',
              }),
            ]),
      );
    return sessions;
  };
  return Object.assign(card, { refresh });
}

/**
 * A note on the sessions page about the installation's version, for everyone: a switch to
 * another release that runs or failed, or a newer release (until closed, per release). Admins
 * get a button to Settings → Version, where they update. Undefined when there is nothing to say.
 */
async function versionNotice(): Promise<HTMLElement | undefined> {
  const {
    installed,
    releases = [],
    update,
  } = (await api('GET', '/api/version')) as VersionAnswer;
  const toSettings = element('button', {
    type: 'button',
    className: 'oc-btn',
    textContent: 'Settings → Version',
  });
  toSettings.addEventListener('click', () => {
    if (!settingsDialog()) void showSettings(undefined, 'version');
  });
  const notice = (text: string, buttons: HTMLElement[] = []) =>
    element('div', { className: 'oc-warning oc-notice', role: 'status' }, [
      element('span', { textContent: text }),
      ...buttons,
    ]);
  if (update?.state === 'running')
    return notice(
      `Updating to ${update.target}. Sessions are unavailable until it is done, about 15 minutes; reload this page then.`,
    );
  if (update?.state === 'failed')
    return notice(
      `The update to ${update.target} failed and was undone. ${me.admin ? '' : 'An admin can try again in Settings.'}`,
      me.admin ? [toSettings] : [],
    );
  const latest = releases[0];
  if (
    !latest?.newer ||
    localStorage.getItem(DISMISSED_RELEASE_KEY) === latest.version
  )
    return undefined;
  const close = element('button', {
    type: 'button',
    className: 'oc-btn',
    textContent: 'Close',
  });
  const shown = notice(
    `${latest.version} (OpenCode ${latest.opencode}) is available. This installation runs ${installed.version} (OpenCode ${installed.opencode}).${me.admin ? '' : ' An admin can update it in Settings.'}`,
    [...(me.admin ? [toSettings] : []), close],
  );
  close.addEventListener('click', () => {
    localStorage.setItem(DISMISSED_RELEASE_KEY, latest.version);
    shown.remove();
  });
  return shown;
}

/** The sessions page: where a login lands, and where the tab waits while OpenCode is paused. */
async function renderSessionsPage(root: HTMLElement): Promise<void> {
  root.className = 'oc-panel';
  const page = element('div', { className: 'oc-sessions-page' });
  const signedIn = element('p', { className: 'oc-weak' });
  const list = sessionsList();
  const refresh = async () => {
    const sessions = await list.refresh();
    signedIn.textContent = `Signed in as ${me.login} · VMs sleep after ${idleMinutes < 60 ? `${idleMinutes} min` : `${idleMinutes / 60} h`} without activity`;
    return sessions;
  };
  syncServers(await refresh());
  const paused =
    location.hash === '#paused'
      ? `OpenCode was closed after ${idleMinutes} minutes without input, so that idle session VMs can go to sleep. Open a session to continue.`
      : '';
  const header = element('header', {}, [
    element('h1', { textContent: 'Sessions' }),
    signedIn,
  ]);
  root.replaceChildren(element('style', { textContent: LIST_STYLE }), page);
  page.replaceChildren(
    header,
    element('p', {
      className: 'oc-warning',
      textContent: paused,
      hidden: !paused,
    }),
    list,
    element('p', {
      className: 'oc-weak',
      textContent:
        "A session's VM sleeps when nobody uses it and wakes when you open it. Stop turns it off until you start it again; Delete removes it with its files.",
    }),
  );
  const strip = element('div', { className: 'oc-strip' }, [navBar('sessions')]);
  strip.insertAdjacentHTML('afterbegin', LOGO);
  root.before(strip);
  setInterval(() => void refresh(), LIST_REFRESH_MS);
  // Not awaited: the list does not wait for the release bucket.
  void versionNotice().then((notice) => notice && header.after(notice));
  // The Settings tab over OpenCode links here.
  if (location.hash === '#settings') {
    history.replaceState(null, '', location.pathname);
    void showSettings();
  }
}

/**
 * OpenCode keeps a live connection to every listed session, which keeps their VMs awake. After
 * the user's sleep time without keyboard or mouse input (and with no agent working) the tab
 * leaves OpenCode, so the VMs can go to sleep; opening a session again wakes it.
 */
function pauseWhenUnused(): void {
  let lastInput = Date.now();
  for (const type of ['pointerdown', 'keydown', 'wheel']) {
    addEventListener(type, () => (lastInput = Date.now()), {
      capture: true,
      passive: true,
    });
  }
  const pauseIfUnused = async () => {
    if (Date.now() - lastInput < idleMinutes * 60_000) return;
    const { sessions } = await loadSessions();
    const working = sessions.some((session) => session.state === 'working');
    if (!working) location.href = '/sessions.html#paused';
  };
  setInterval(() => void pauseIfUnused(), PAUSE_CHECK_MS);
}

// OpenCode draws its UI on a canvas; the bar sits in the empty right end of its title strip (on a
// phone left of its counter).
const OVERLAY_STYLE = `
  .oc-overlay { position: fixed; top: 3px; right: 12px; z-index: 2147483647; }
  @media (max-width: 600px) { .oc-overlay { top: 4px; right: 44px; } }`;

async function renderOverlay(): Promise<void> {
  const { sessions } = await loadSessions();
  // Without a running session OpenCode falls back to this address, where no OpenCode answers:
  // the sessions list is where one is started.
  if (running(sessions).length === 0) {
    location.replace('/sessions.html');
    return;
  }
  if (syncServers(sessions)) {
    location.reload(); // OpenCode reads its server list only when it starts
    return;
  }
  document.body.append(
    element('style', { textContent: OVERLAY_STYLE }),
    navBar('opencode'),
  );
  pauseWhenUnused();
}

setInterval(() => void fetch('/auth/refresh'), RENEW_EVERY_MS);

useStyle();
const sessionsRoot = document.getElementById('sessions');
// Over OpenCode its own script marks the scheme; our pages read the same setting.
if (sessionsRoot) followOpenCodeScheme();
await (sessionsRoot ? renderSessionsPage(sessionsRoot) : renderOverlay());
