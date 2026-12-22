// Settings, laid out like OpenCode's own: a menu on the left, one page at a time on the right.
// "You" (everyone): sleep time, model keys, GitHub token; these save at once. For admins also
// "Repositories" (one page each) and "Installation (everyone)", saved together with Save, and
// "Version", where an admin switches the installation to another release. The portal checks the
// admin list on every admin call. Loaded by cloud.ts when Settings opens.
import type { Api, CreateElement } from './cloud.ts';
import { LOGO } from './style.ts';

const SETTINGS_PATH = '/api/admin/settings';

type AwsMethod = 'none' | 'role' | 'broker' | 'keys';

/**
 * An entry's AWS access as the portal returns it: stored keys and broker tokens are never sent
 * back, only that they are stored (`hasKeys`, `tokenHash`).
 */
type AwsAccess = {
  method: AwsMethod;
  roleArn?: string;
  region?: string;
  profile?: string;
  externalId?: string;
  brokerUrl?: string;
  tokenHash?: string;
  hasKeys?: boolean;
};

/**
 * One entry of the repository list. A repository can be added more than once, each time with
 * its own name (`label`) and settings; a new entry has no `id` until it is saved.
 */
type Repository = {
  id?: string;
  label: string;
  name: string;
  users?: string[];
  github?: 'token'; // mode app: sessions use each person's own GitHub token, not the App
  defaultBranch: string;
  installCommand: string;
  tasks?: boolean;
  aws?: AwsAccess;
};

/**
 * What a project account needs to know to trust this installation, and where the release's
 * templates for the project account are (agent-role.yaml, agent-broker.yaml).
 */
type Installation = { brokerRoleArn: string; templatesUrl: string };

type AdminSettings = {
  admins: string[];
  accessRule: string;
  organisation: string;
  users: string[];
  repositories: Repository[];
  aws: Installation;
  githubMode: 'app' | 'token' | 'oauth';
};

/** A published release, and whether it is newer than the installed one. */
type Release = {
  version: string;
  opencode: string;
  date: string;
  notes?: string;
  newer: boolean;
};

/**
 * What the portal says of the installation's version (GET /api/version). A build of its own
 * (no `installed.version`) has no releases: it updates from its repository.
 */
export type VersionAnswer = {
  installed: { version?: string; build: string; opencode: string };
  releases?: Release[]; // newest first
  update?: { target: string; state: 'running' | 'failed'; reason?: string };
};

/** A page Settings can open on, besides the first one. */
export type SettingsPage = 'version' | 'new-repository';

/** What the sessions list already knows about the signed-in person. */
export type Me = {
  admin: boolean;
  githubToken: boolean; // a repository uses personal GitHub tokens (mode app)
  idleMinutes: number;
  idleChoices: number[];
};

type Field = (properties: Partial<HTMLInputElement>) => HTMLInputElement;

const ACCESS_RULES = [
  ['push', 'Everyone who can push to one of the repositories'],
  ['organisation', 'Members of a GitHub organisation'],
  ['users', 'Only the users listed here'],
];

/** How the installation reaches a repository, by GitHub mode. */
const REACH = {
  app: 'The GitHub App must be installed on it, or, where it cannot be, sessions use each person\'s own GitHub token (stored under "My GitHub token").',
  token: 'Your GitHub token must be able to see it.',
  oauth: "The installation's GitHub token must be able to see it.",
};

const YOU = 'Applies only to you.';
const SWITCH_WARNING =
  'Session VMs are replaced: stopped and sleeping sessions lose their saved work (push it first), and no session can be opened for about 15 minutes.';
const OLDER_WARNING =
  'It is older than the installed release. Older releases are not tested with data of newer ones: settings or sessions may be lost or not work.';
const EVERYONE =
  'Applies to the whole installation: every repository and everyone who signs in.';

// The layout of this page; the shared look (colours, buttons, rows) comes from style.ts.
const STYLE = `
  .oc-settings { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0;
    padding: 0; border: 0; }
  .oc-settings { background: var(--strip); }
  .oc-settings[open] { display: flex; flex-direction: column; }
  .oc-settings > .oc-panel { flex: 1; min-height: 0; display: flex; flex-wrap: wrap; align-items: flex-start; overflow: auto; }
  .oc-settings .oc-side { flex: 1 1 220px; max-width: 280px; box-sizing: border-box; padding: 40px 16px 24px 24px;
    display: flex; flex-direction: column; gap: 2px; }
  .oc-settings .oc-side .oc-title { margin: 0 10px; }
  .oc-settings .oc-side .oc-group { margin: 22px 10px 4px; font-size: 12px; color: var(--weak); }
  .oc-settings .oc-side .oc-plain { display: block; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-settings .oc-side [aria-current='page'] { background: var(--hover); }
  .oc-settings .oc-side .oc-add { color: var(--accent); }
  .oc-settings main { flex: 999 1 520px; min-width: 0; max-width: 840px; box-sizing: border-box; padding: 40px 24px 24px; }
  .oc-settings main section > p { margin: 4px 0 0; color: var(--weak); }
  .oc-settings main input[type='text'], .oc-settings main input[type='password'] { width: 100%; }
  .oc-settings .oc-key { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .oc-settings .oc-add-key { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; padding: 16px 0; }
  .oc-settings .oc-add-key label { flex: 1 1 200px; display: flex; flex-direction: column; gap: 4px; color: var(--weak); }
  .oc-settings .oc-status { margin: 10px 0 0; color: var(--weak); }
  .oc-settings .oc-status:empty { display: none; }
  .oc-settings input[role='switch'] { appearance: none; width: 28px; height: 16px; margin: 0; padding: 0; border-radius: 5px;
    border: 1px solid var(--line); background: var(--hover); position: relative; cursor: pointer; }
  .oc-settings input[role='switch']::after { content: ''; position: absolute; top: 2px; left: 2px; width: 10px; height: 10px;
    border-radius: 3px; background: var(--bg); box-shadow: 0 0 0 1px var(--line); }
  .oc-settings input[role='switch']:checked { background: var(--accent); border-color: var(--accent); }
  .oc-settings input[role='switch']:checked::after { left: 14px; box-shadow: none; }
  .oc-settings .oc-aws-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 12px; }
  .oc-settings .oc-aws-fields label { display: flex; flex-direction: column; gap: 4px; color: var(--weak); }
  .oc-settings .oc-help { margin: 10px 0 0; color: var(--weak); }
  .oc-settings .oc-help:empty { display: none; }
  .oc-settings .oc-aws-fields[hidden], .oc-settings .oc-aws-fields label[hidden] { display: none; }
  .oc-settings .oc-ok { color: light-dark(#1b7f3b, #56d364); }
  .oc-settings .oc-head { display: flex; justify-content: flex-end; margin-top: 12px; }
  .oc-settings .oc-side .oc-repo small { display: block; font: 12px/1.5 var(--mono); color: var(--weak);
    overflow: hidden; text-overflow: ellipsis; }
  .oc-settings .oc-aws-choices { display: flex; flex-direction: column; gap: 8px; }
  .oc-settings .oc-aws-choice { display: flex; gap: 12px; align-items: flex-start; padding: 10px 12px; cursor: pointer;
    border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
  .oc-settings .oc-aws-choice.oc-selected { border-color: var(--accent); }
  .oc-settings .oc-aws-choice input { margin: 3px 0 0; accent-color: var(--accent); }
  .oc-settings .oc-aws-choice b { display: block; font-weight: 500; }
  .oc-settings .oc-aws-choice span span { color: var(--weak); }
  .oc-settings .oc-method { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--line); }
  .oc-settings .oc-method[hidden] { display: none; }
  .oc-settings .oc-steps { list-style: none; counter-reset: step; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 18px; }
  .oc-settings .oc-steps > li { counter-increment: step; position: relative; padding-left: 34px; }
  .oc-settings .oc-steps > li::before { content: counter(step); position: absolute; left: 0; top: 0; width: 22px; height: 22px;
    border-radius: 50%; background: var(--hover); display: grid; place-items: center; font-size: 12px; font-weight: 600; }
  .oc-settings .oc-steps > li > b { display: block; font-weight: 500; }
  .oc-settings .oc-steps .oc-aws-fields { margin-top: 8px; }
  .oc-settings .oc-launch { display: inline-block; margin-top: 8px; padding: 7px 14px; border-radius: 6px;
    background: var(--accent); color: #fff; font-weight: 500; text-decoration: none; }
  .oc-settings .oc-launch:hover { filter: brightness(1.1); }
  .oc-settings .oc-box { margin-top: 8px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px;
    background: var(--bg); display: flex; flex-direction: column; gap: 6px; }
  .oc-settings .oc-box code { font: 12px/1.5 var(--mono); overflow-wrap: anywhere; user-select: all; }
  .oc-settings details { margin-top: 14px; color: var(--weak); }
  .oc-settings details .oc-aws-fields { margin-top: 10px; }
  .oc-settings summary { cursor: pointer; }
  .oc-settings .oc-to-menu { display: none; }
  .oc-settings .oc-save { position: sticky; bottom: 0; margin-top: 32px; padding: 14px 0 6px; background: var(--bg);
    border-top: 1px solid var(--line); }
  .oc-settings .oc-save .oc-error { margin-right: auto; }
  @media (max-width: 600px) {
    .oc-settings .oc-side { max-width: none; padding: 24px 16px; }
    .oc-settings .oc-side .oc-plain { padding: 12px 10px; }
    .oc-settings main { padding: 24px 16px; }
    .oc-settings[data-view='menu'] main, .oc-settings[data-view='page'] .oc-side { display: none; }
    .oc-settings[data-view='menu'] .oc-side [aria-current='page'] { background: none; }
    .oc-settings .oc-to-menu { display: block; margin: 0 0 12px -10px; }
    .oc-settings .oc-row { padding: 14px 0; }
    .oc-settings .oc-card { padding: 0 14px; }
    .oc-settings .oc-control { flex-basis: 100%; justify-content: stretch; }
    .oc-settings .oc-save .oc-btn { flex: 1; justify-content: center; padding: 11px; }
  }`;

const AWS_METHODS: [AwsMethod, string, string][] = [
  ['none', 'None', 'The agent cannot use AWS.'],
  [
    'role',
    'Role that trusts this installation',
    'Recommended. A role in the project account, this one or another. No key, no extra Lambda.',
  ],
  [
    'broker',
    'Broker in the project account',
    'For an account that may not trust other accounts. A small Lambda there hands out the credentials.',
  ],
  [
    'keys',
    'Access keys',
    "When you only have an IAM user's keys. Stored encrypted; they never reach a session.",
  ],
];

const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;

/** A name CloudFormation accepts in a stack name, made from the entry's name. */
const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z\d]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'repository';

/**
 * The AWS console's page that creates a stack from one of the release's templates, with its
 * parameters filled in. The person opens it signed in to the project account.
 */
function stackLink(
  installation: Installation,
  template: string,
  stackName: string,
  region: string,
  parameters: Record<string, string>,
) {
  const query = new URLSearchParams({
    templateURL: `${installation.templatesUrl}/${template}`,
    stackName,
  });
  for (const [name, value] of Object.entries(parameters))
    if (value) query.set(`param_${name}`, value);
  const inRegion = REGION.test(region) ? `?region=${region}` : '';
  return `https://console.aws.amazon.com/cloudformation/home${inRegion}#/stacks/create/review?${query}`;
}

/** A new broker token: 32 random bytes, base64url. Only its SHA-256 goes to the broker stack. */
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

const orEmpty = (given?: string) => given ?? '';
const trimmed = (input: HTMLInputElement) => input.value.trim();

/**
 * The AWS access of one entry: a choice of method, then numbered steps for it. Sessions get
 * one-hour credentials; `installation` is what a project account needs to trust this
 * installation and where the release's templates are. `name` gives the entry's name, for
 * the stack names.
 */
function awsFields(
  element: CreateElement,
  field: Field,
  aws: AwsAccess = { method: 'none' },
  installation: Installation,
  name: () => string,
) {
  const group = `aws-${crypto.randomUUID()}`;
  const radios = AWS_METHODS.map(([value, title, description]) => {
    const input = element('input', {
      type: 'radio',
      name: group,
      value,
      checked: value === aws.method,
    });
    const label = element('label', { className: 'oc-aws-choice' }, [
      input,
      element('span', {}, [
        element('b', { textContent: title }),
        element('span', { textContent: description }),
      ]),
    ]);
    return { input, label };
  });
  const method = () =>
    (radios.find((radio) => radio.input.checked)?.input.value ??
      'none') as AwsMethod;

  const labelled = (text: string, input: HTMLInputElement) =>
    element('label', {}, [text, input]);
  const step = (title: string, ...content: (Node | string)[]) =>
    element('li', {}, [element('b', { textContent: title }), ...content]);
  const weak = (textContent: string) =>
    element('span', { className: 'oc-weak', textContent });
  const grid = (...labels: HTMLLabelElement[]) =>
    element('div', { className: 'oc-aws-fields' }, labels);
  const advanced = (summary: string, ...content: Node[]) =>
    element('details', {}, [
      element('summary', { textContent: summary }),
      ...content,
    ]);
  const launch = (textContent: string) =>
    element('a', {
      className: 'oc-launch',
      textContent,
      target: '_blank',
      rel: 'noopener',
    });

  // Fields, one set per method so that switching back and forth keeps what was typed.
  const region = {
    role: field({ value: orEmpty(aws.region), placeholder: 'eu-west-1' }),
    broker: field({ value: orEmpty(aws.region), placeholder: 'eu-west-1' }),
    keys: field({ value: orEmpty(aws.region), placeholder: 'eu-west-1' }),
  };
  const profile = {
    role: field({
      value: orEmpty(aws.profile),
      placeholder: 'only the default profile',
    }),
    broker: field({
      value: orEmpty(aws.profile),
      placeholder: 'only the default profile',
    }),
    keys: field({
      value: orEmpty(aws.profile),
      placeholder: 'only the default profile',
    }),
  };
  const roleArn = field({
    value: aws.method === 'role' ? orEmpty(aws.roleArn) : '',
    placeholder: 'arn:aws:iam::123456789012:role/opencode-agent-…',
  });
  const externalId = field({
    value: orEmpty(aws.externalId),
    placeholder: 'none',
  });
  const brokerUrl = field({
    value: orEmpty(aws.brokerUrl),
    placeholder: 'https://….lambda-url.eu-west-1.on.aws/',
  });
  const keysRoleArn = field({
    value: aws.method === 'keys' ? orEmpty(aws.roleArn) : '',
    placeholder: "none: the user's own permissions",
  });
  const accessKeyId = field({ autocomplete: 'off' });
  const secretAccessKey = field({ type: 'password', autocomplete: 'off' });

  // Role.
  const roleLink = launch('Create role in AWS ↗');
  const updateRoleLink = () => {
    roleLink.href = stackLink(
      installation,
      'agent-role.yaml',
      `opencode-agent-${slug(name())}`,
      region.role.value.trim(),
      {
        InstallationRoleArn: installation.brokerRoleArn,
        ExternalId: externalId.value.trim(),
      },
    );
  };
  const role = element('ol', { className: 'oc-steps' }, [
    step(
      'Create the role in the project account',
      weak(
        'Sign in to the AWS console of the project account (this one or another), then open the link. It creates a stack with one role that trusts this installation. Pick its permissions there; the default reads everything except secrets.',
      ),
      element('div', {}, [roleLink]),
      element('p', {
        className: 'oc-help',
        textContent: `Already have a role? Its trust policy must allow sts:AssumeRole to ${installation.brokerRoleArn}, and its name must start with "opencode-agent-" (unless the installation allows other names).`,
      }),
    ),
    step(
      'Enter the role and the region',
      weak("Copy the role ARN from the stack's Outputs tab."),
      grid(labelled('Role ARN', roleArn), labelled('Region', region.role)),
    ),
  ]);
  const roleAdvanced = advanced(
    'Advanced: profile name, external id',
    grid(
      labelled('Profile name (optional)', profile.role),
      labelled('External id (optional)', externalId),
    ),
    element('p', {
      className: 'oc-help',
      textContent:
        'Profile name: the credentials are also written under this profile, for scripts that use one. External id: only when the project account belongs to someone who does not run this installation. Set it before you open the link above; the role then requires it.',
    }),
  );

  // Broker. A token is made when the method is chosen and none is stored; Save stores it.
  let token: string | undefined;
  let tokenHash = aws.method === 'broker' ? aws.tokenHash : undefined;
  const brokerLink = launch('Create broker in AWS ↗');
  const tokenState = element('div', { className: 'oc-box' });
  const updateBrokerLink = () => {
    brokerLink.href = stackLink(
      installation,
      'agent-broker.yaml',
      `opencode-broker-${slug(name())}`,
      region.broker.value.trim(),
      { TokenHash: tokenHash ?? '' },
    );
  };
  const replace = element('button', {
    type: 'button',
    className: 'oc-btn',
    textContent: 'Replace token…',
  });
  const showToken = () => {
    const fingerprint = element('code', { textContent: tokenHash ?? '' });
    tokenState.replaceChildren(
      ...(token
        ? [
            weak(
              'A new secret token was made for this broker. The link passes only its fingerprint; the token is stored when you save.',
            ),
          ]
        : [
            element('span', {
              className: 'oc-ok',
              textContent: '✓ Token stored',
            }),
          ]),
      element('div', {}, [weak('Fingerprint (TokenHash): '), fingerprint]),
      ...(token
        ? []
        : [
            element('div', {}, [
              replace,
              weak(
                ' Then update the broker stack: CloudFormation → the stack → Update → use the current template → TokenHash = the new fingerprint.',
              ),
            ]),
          ]),
    );
    updateBrokerLink();
  };
  const makeToken = async () => {
    token = newToken();
    tokenHash = await sha256Hex(token);
    showToken();
  };
  replace.addEventListener('click', () => {
    if (
      confirm(
        'Make a new token? The broker refuses the old one as soon as its stack has the new fingerprint, and accepts the new one only from then.',
      )
    )
      void makeToken();
  });
  const broker = element('ol', { className: 'oc-steps' }, [
    step(
      'Create the broker in the project account',
      weak(
        "Sign in to the AWS console of the project account, then open the link. It creates a stack with a small Lambda and one role, for this repository entry only. Pick the role's permissions there; the default reads everything except secrets.",
      ),
      element('div', {}, [brokerLink]),
      tokenState,
    ),
    step(
      "Enter the broker's URL and the region",
      weak("Copy the URL from the stack's Outputs tab."),
      grid(
        labelled('Broker URL', brokerUrl),
        labelled('Region', region.broker),
      ),
    ),
  ]);
  const brokerAdvanced = advanced(
    'Advanced: profile name',
    grid(labelled('Profile name (optional)', profile.broker)),
  );

  // Keys.
  const keysStored = aws.method === 'keys' && aws.hasKeys === true;
  const keys = element('ol', { className: 'oc-steps' }, [
    step(
      'Enter the keys of an IAM user in the project account',
      weak(
        'Stored encrypted, used only by this installation, never shown again and never in a session.',
      ),
      grid(
        labelled('Access key id', accessKeyId),
        labelled('Secret access key', secretAccessKey),
      ),
      ...(keysStored
        ? [
            element('div', { className: 'oc-box' }, [
              element('span', {
                className: 'oc-ok',
                textContent: '✓ Keys stored',
              }),
              weak(' · leave the two fields empty to keep them'),
            ]),
          ]
        : []),
    ),
    step('Enter the region', grid(labelled('Region', region.keys))),
  ]);
  const keysAdvanced = advanced(
    'Advanced: role, profile name',
    grid(
      labelled('Role ARN (optional)', keysRoleArn),
      labelled('Profile name (optional)', profile.keys),
    ),
    element('p', {
      className: 'oc-help',
      textContent:
        "With a role, sessions get the role's permissions, and the user needs only sts:AssumeRole on it. Without, sessions get the user's own permissions (without IAM calls).",
    }),
  );

  const panels: Record<AwsMethod, HTMLElement> = {
    none: element('div', {}),
    role: element('div', { className: 'oc-method' }, [role, roleAdvanced]),
    broker: element('div', { className: 'oc-method' }, [
      broker,
      brokerAdvanced,
    ]),
    keys: element('div', { className: 'oc-method' }, [keys, keysAdvanced]),
  };
  const show = () => {
    const chosen = method();
    for (const [each, panel] of Object.entries(panels))
      panel.hidden = each !== chosen;
    for (const radio of radios)
      radio.label.classList.toggle('oc-selected', radio.input.checked);
    if (chosen === 'broker' && !tokenHash) void makeToken();
    updateRoleLink();
    updateBrokerLink();
  };
  for (const radio of radios) radio.input.addEventListener('change', show);
  for (const input of [region.role, externalId])
    input.addEventListener('input', updateRoleLink);
  region.broker.addEventListener('input', updateBrokerLink);
  if (tokenHash) showToken();
  show();

  return {
    element: element('div', { className: 'oc-aws' }, [
      element(
        'div',
        { className: 'oc-aws-choices' },
        radios.map((radio) => radio.label),
      ),
      ...Object.values(panels),
    ]),
    /** Updates the stack names in the links after the entry's name changed. */
    renamed: () => {
      updateRoleLink();
      updateBrokerLink();
    },
    read: () => {
      const chosen = method();
      if (chosen === 'none') return { method: 'none' };
      const common = {
        method: chosen,
        region: trimmed(region[chosen]),
        profile: trimmed(profile[chosen]),
      };
      if (chosen === 'role')
        return {
          ...common,
          roleArn: trimmed(roleArn),
          externalId: trimmed(externalId),
        };
      if (chosen === 'broker')
        return { ...common, brokerUrl: trimmed(brokerUrl), brokerToken: token };
      return {
        ...common,
        roleArn: trimmed(keysRoleArn),
        accessKeyId: trimmed(accessKeyId),
        secretAccessKey: trimmed(secretAccessKey),
      };
    },
  };
}

/** "a, b c" → ['a', 'b', 'c'] */
const names = (text: string) => text.split(/[\s,]+/).filter(Boolean);

/**
 * Stored model keys on `path` (a person's own, or the shared ones) and a form to add one. A key
 * is named like the environment variable OpenCode reads; its value is never shown again.
 */
function modelKeys(api: Api, element: CreateElement, path: string) {
  const list = element('div', { className: 'oc-card' });
  const error = element('p', { className: 'oc-error', role: 'alert' });
  const attempt = async (work: () => Promise<unknown>) => {
    error.textContent = '';
    try {
      await work();
      await refresh();
    } catch (cause) {
      error.textContent = (cause as Error).message;
    }
  };
  const refresh = async () => {
    const { names: stored } = (await api('GET', path)) as { names: string[] };
    list.replaceChildren(
      ...(stored.length === 0
        ? [
            element('div', {
              className: 'oc-row oc-weak',
              textContent: 'No keys stored.',
            }),
          ]
        : stored.map((name) => {
            const remove = element('button', {
              type: 'button',
              className: 'oc-btn oc-danger',
              textContent: 'Remove',
              ariaLabel: `Remove ${name}`,
            });
            remove.addEventListener(
              'click',
              () => void attempt(() => api('DELETE', `${path}/${name}`)),
            );
            return element('div', { className: 'oc-row' }, [
              element('span', {
                className: 'oc-key oc-mono',
                textContent: name,
              }),
              remove,
            ]);
          })),
    );
  };
  const name = element('input', {
    type: 'text',
    placeholder: 'OPENROUTER_API_KEY',
    spellcheck: false,
    required: true,
    className: 'oc-mono',
  });
  const value = element('input', {
    type: 'password',
    autocomplete: 'off',
    required: true,
  });
  const form = element('form', { className: 'oc-add-key' }, [
    element('label', {}, ['Name, as OpenCode reads it', name]),
    element('label', {}, ['Value', value]),
    element('button', {
      type: 'submit',
      className: 'oc-btn oc-primary',
      textContent: 'Store',
    }),
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void attempt(async () => {
      await api('PUT', `${path}/${name.value.trim()}`, { value: value.value });
      form.reset();
    });
  });
  return {
    nodes: [
      element('h3', { textContent: 'Stored keys' }),
      list,
      element('h3', { textContent: 'Add a key' }),
      element('div', { className: 'oc-card' }, [form]),
      error,
    ],
    refresh,
  };
}

/**
 * Opens Settings over the whole window. `me` is what the sessions list knows of the person;
 * `closed` is called when Settings closes (after a save, or without one). `page` opens an
 * admin's Settings on Version, or on a new, empty repository.
 */
export async function openSettings({
  api,
  element,
  me,
  nav,
  closed,
  page: initialPage,
}: {
  api: Api;
  element: CreateElement;
  me: Me;
  /** The bar shared by every screen; leaving through it asks first, as Escape does. */
  nav: HTMLElement;
  closed: () => Promise<unknown>;
  page?: SettingsPage;
}): Promise<void> {
  const [settings, version] = me.admin
    ? await Promise.all([
        api('GET', SETTINGS_PATH) as Promise<AdminSettings>,
        api('GET', '/api/version') as Promise<VersionAnswer>,
      ])
    : [];
  const field: Field = (properties) =>
    element('input', { type: 'text', spellcheck: false, ...properties });
  let changed = false; // in the admin pages, since Settings opened

  /** One setting: its name and what it does on the left, its control on the right (or below). */
  const row = (
    title: string,
    description: string | Node,
    control: Node | Node[],
    wide = false,
  ) =>
    element('div', { className: 'oc-row' }, [
      element('div', { className: 'oc-text' }, [
        element('b', { textContent: title }),
        element('span', {}, [description]),
      ]),
      element(
        'div',
        { className: wide ? 'oc-wide' : 'oc-control' },
        Array.isArray(control) ? control : [control],
      ),
    ]);
  const card = (...rows: HTMLElement[]) =>
    element('div', { className: 'oc-card' }, rows);
  const heading = (textContent: string) => element('h3', { textContent });

  // The menu on the left and the page each of its buttons shows. Admin pages are saved by Save.
  const pages = new Map<HTMLButtonElement, HTMLElement>();
  const adminPages = new Set<HTMLElement>();
  const main = element('main', {});
  const saveBar = element('div', { className: 'oc-save oc-actions' });
  // On a phone the menu and a page take turns (data-view); on a wider screen both show.
  const show = (button: HTMLButtonElement) => {
    dialog.dataset.view = 'page';
    for (const [each, page] of pages) {
      page.hidden = each !== button;
      each.ariaCurrent = each === button ? 'page' : null;
    }
    const page = pages.get(button);
    saveBar.hidden = !page || !adminPages.has(page);
  };
  const menuItem = (textContent: string, page: HTMLElement, admin: boolean) => {
    const button = element('button', {
      type: 'button',
      className: 'oc-plain',
      textContent,
    });
    button.addEventListener('click', () => show(button));
    pages.set(button, page);
    if (admin) {
      adminPages.add(page);
      page.addEventListener('input', () => (changed = true));
      page.addEventListener('change', () => (changed = true));
    }
    main.append(page);
    return button;
  };
  const pageOf = (
    title: HTMLElement,
    note: string | HTMLElement,
    content: Node[],
  ) =>
    element('section', { hidden: true }, [
      title,
      typeof note === 'string' ? element('p', { textContent: note }) : note,
      ...content,
    ]);
  const titled = (textContent: string) => element('h2', { textContent });

  // You: what applies to the signed-in person only. These save at once.
  const sleep = element(
    'select',
    { ariaLabel: 'Sleep after' },
    me.idleChoices.map((minutes) =>
      element('option', {
        value: String(minutes),
        textContent: minutes < 60 ? `${minutes} min` : `${minutes / 60} h`,
        selected: minutes === me.idleMinutes,
      }),
    ),
  );
  const sleepStatus = element('p', { className: 'oc-status', role: 'status' });
  sleep.addEventListener('change', async () => {
    sleepStatus.textContent = '';
    try {
      await api('PUT', '/api/settings', { idleMinutes: Number(sleep.value) });
      sleepStatus.textContent = 'Saved.';
    } catch (cause) {
      sleepStatus.textContent = (cause as Error).message;
    }
  });
  const sleepItem = menuItem(
    'Sleep',
    pageOf(titled('Sleep'), YOU, [
      heading('Sleep'),
      card(
        row(
          'Sleep after',
          'Time without keyboard or mouse input, while no agent is working. OpenCode then closes, so that your session VMs can go to sleep; opening a session wakes it. Applies to all your sessions.',
          sleep,
        ),
      ),
      sleepStatus,
    ]),
    false,
  );
  const ownKeys = modelKeys(api, element, '/api/keys');
  const keysItem = menuItem(
    'My model keys',
    pageOf(
      titled('My model keys'),
      `${YOU} A key of yours replaces a shared key of the same name. Sessions get the keys when they next start or wake.`,
      ownKeys.nodes,
    ),
    false,
  );
  const youItems = [sleepItem, keysItem];
  if (me.githubToken) {
    const token = element('input', {
      type: 'password',
      placeholder: 'github_pat_…',
      ariaLabel: 'GitHub token',
      autocomplete: 'off',
      required: true,
    });
    const status = element('p', { className: 'oc-status', role: 'status' });
    const attempt = async (work: () => Promise<unknown>, done: string) => {
      status.textContent = '';
      try {
        await work();
        status.textContent = done;
      } catch (cause) {
        status.textContent = (cause as Error).message;
      }
    };
    const store = element('form', { className: 'oc-control' }, [
      token,
      element('button', {
        type: 'submit',
        className: 'oc-btn oc-primary',
        textContent: 'Store',
      }),
    ]);
    store.addEventListener('submit', (event) => {
      event.preventDefault();
      void attempt(async () => {
        await api('PUT', '/api/github-token', { token: token.value });
        store.reset();
      }, 'Stored. Sessions you start from now on use it.');
    });
    const remove = element('button', {
      type: 'button',
      className: 'oc-btn oc-danger',
      textContent: 'Remove my token',
    });
    remove.addEventListener(
      'click',
      () =>
        void attempt(
          () => api('DELETE', '/api/github-token'),
          'Removed, if one was stored.',
        ),
    );
    const storeRow = element('div', { className: 'oc-row' }, [
      element('div', { className: 'oc-text' }, [
        element('b', { textContent: 'Store a token' }),
        element('span', {
          textContent:
            'A fine-grained token (GitHub → Settings → Developer settings) for those repositories, with Contents and Pull requests: Read and write, and Actions and Deployments: Read. It is not shown again; storing a new one replaces it.',
        }),
      ]),
      store,
    ]);
    youItems.push(
      menuItem(
        'My GitHub token',
        pageOf(
          titled('My GitHub token'),
          `${YOU} Some repositories here cannot use the GitHub App: their sessions push with your own token, as you.`,
          [
            heading('Token'),
            card(storeRow, row('Remove', 'Removes your stored token.', remove)),
            status,
          ],
        ),
        false,
      ),
    );
  }

  const menu: Node[] = [
    element('h1', { className: 'oc-title', textContent: 'Settings' }),
    element('div', { className: 'oc-group', textContent: 'You' }),
    ...youItems,
  ];
  const readers = new Map<HTMLButtonElement, () => unknown>(); // a repository's menu item → reads its fields
  let readSettings: (() => object) | undefined; // the installation pages (admins)
  let add: HTMLButtonElement | undefined;
  let versionItem: HTMLButtonElement | undefined;
  if (settings && version) {
    // Repositories: each one a menu item and a page of its own.
    const repositoryItems = element('div', {});
    const addRepository = (repository: Repository) => {
      const label = field({
        value: repository.label,
        placeholder: 'e.g. Website: deploy',
        ariaLabel: 'Name',
        required: true,
        maxLength: 80,
      });
      const name = field({
        value: repository.name,
        placeholder: 'owner/name',
        ariaLabel: 'Repository',
      });
      const users = field({
        value: (repository.users ?? []).join(' '),
        placeholder: 'everyone who may use the repository',
        ariaLabel: 'Who may use this entry',
      });
      const defaultBranch = field({
        value: repository.defaultBranch,
        ariaLabel: 'Default branch',
      });
      // A whole bash script fits: it runs with `bash -lc` in the repository's folder. The box
      // grows with the script, up to 20 lines; it scrolls beyond that.
      const installCommand = element('textarea', {
        value: repository.installCommand,
        placeholder: 'none, e.g. npm ci',
        ariaLabel: 'Install script',
        spellcheck: false,
      });
      const fit = () =>
        (installCommand.rows = Math.min(
          20,
          Math.max(4, installCommand.value.split('\n').length + 1),
        ));
      fit();
      installCommand.addEventListener('input', fit);
      const aws = awsFields(
        element,
        field,
        repository.aws,
        settings.aws,
        () => label.value.trim() || name.value.trim(),
      );
      const tasks = element('input', {
        type: 'checkbox',
        role: 'switch',
        ariaLabel: 'Tasks',
        checked: repository.tasks === true,
      });
      // Only mode app has a choice: the other modes always use tokens.
      const github = element('select', { ariaLabel: 'GitHub access' }, [
        element('option', { value: 'app', textContent: 'The GitHub App' }),
        element('option', {
          value: 'token',
          textContent: "Each person's own GitHub token",
        }),
      ]);
      github.value = repository.github ?? 'app';
      const githubRow = row(
        'GitHub access',
        'How sessions of this entry reach GitHub.',
        github,
      );
      githubRow.hidden = settings.githubMode !== 'app';
      const duplicate = element('button', {
        type: 'button',
        className: 'oc-btn',
        textContent: 'Duplicate entry',
      });
      const remove = element('button', {
        type: 'button',
        className: 'oc-btn oc-danger',
        textContent: 'Remove entry',
      });
      const tasksHint = element('span', {});
      const hint = () =>
        (tasksHint.textContent = `GitHub Actions workflows of this repository may start tasks with this entry. When several entries of the repository allow tasks, a workflow names one with the action's input entry: "${label.value.trim()}".`);
      hint();
      label.addEventListener('input', hint);

      const title = element('h2', {});
      const item = menuItem(
        '',
        pageOf(
          title,
          'Applies only to sessions started with this entry. A repository can be added more than once, each time with its own name and settings.',
          [
            element('div', { className: 'oc-head' }, [duplicate]),
            heading('Repository'),
            card(
              row(
                'Name',
                'Required, and unique in this list. What people pick in New VM and see in the session list.',
                label,
              ),
              row(
                'Repository',
                `owner/name on GitHub. ${REACH[settings.githubMode]}`,
                name,
              ),
              row(
                'Who may use this entry',
                'GitHub users, separated by spaces or commas. Empty: everyone who may use the repository. Admins always may.',
                users,
              ),
              row(
                'Default branch',
                'A session starts on a new branch from it.',
                defaultBranch,
              ),
              row(
                'Install script',
                'Bash, for example "npm ci" or a whole script. It runs in the background in the repository\'s folder when a session starts or wakes.',
                installCommand,
                true,
              ),
            ),
            heading('Access'),
            card(
              githubRow,
              row(
                'AWS access',
                'What the agent in a session of this entry may do in AWS. A session only ever gets one-hour credentials; no key reaches it.',
                aws.element,
                true,
              ),
              row('Tasks', tasksHint, tasks),
            ),
            heading('Remove'),
            card(row('Remove entry', 'Takes it off this list.', remove)),
          ],
        ),
        true,
      );
      item.classList.add('oc-repo');
      const itemLabel = element('span', {});
      const itemRepository = element('small', {});
      item.append(itemLabel, itemRepository);
      const named = () => {
        const text = label.value.trim() || 'New repository';
        itemLabel.textContent = text;
        title.textContent = text;
        itemRepository.textContent = name.value.trim();
        aws.renamed();
      };
      named();
      label.addEventListener('input', named);
      name.addEventListener('input', named);
      repositoryItems.append(item);
      const read = () => ({
        id: repository.id,
        label: label.value.trim(),
        name: name.value.trim(),
        users: names(users.value),
        github: settings.githubMode === 'app' ? github.value : undefined,
        defaultBranch: defaultBranch.value.trim(),
        installCommand: installCommand.value,
        tasks: tasks.checked,
        aws: aws.read(),
      });
      readers.set(item, read);
      // A copy with no id, name or secrets: it becomes a new entry when saved.
      duplicate.addEventListener('click', () => {
        const copy = read();
        show(
          addRepository({
            ...copy,
            id: undefined,
            label: '',
            github: copy.github === 'token' ? 'token' : undefined,
            // A role has no secret, so it can be copied; a broker's token and keys cannot.
            aws:
              copy.aws.method === 'role' ? (copy.aws as AwsAccess) : undefined,
          }),
        );
        changed = true;
      });
      remove.addEventListener('click', () => {
        readers.delete(item);
        pages.get(item)?.remove();
        pages.delete(item);
        item.remove();
        changed = true;
        show([...readers.keys()][0] ?? sleepItem);
      });
      return item;
    };
    settings.repositories.forEach(addRepository);
    const addButton = element('button', {
      type: 'button',
      className: 'oc-plain oc-add',
      textContent: '+ Add repository',
    });
    addButton.addEventListener('click', () => {
      show(
        addRepository({
          label: '',
          name: '',
          defaultBranch: 'main',
          installCommand: '',
        }),
      );
      changed = true;
    });
    add = addButton;

    // Who may sign in.
    const rule = element(
      'select',
      { ariaLabel: 'Who may sign in' },
      ACCESS_RULES.map(([value, textContent]) =>
        element('option', {
          value,
          textContent,
          selected: value === settings.accessRule,
        }),
      ),
    );
    const organisation = field({
      value: settings.organisation,
      ariaLabel: 'Organisation',
    });
    const users = field({
      value: settings.users.join(', '),
      ariaLabel: 'Users',
    });
    const organisationRow = row(
      'Organisation',
      'The GitHub App must be installed on it, with the permission "Members: read".',
      organisation,
    );
    const usersRow = row(
      'Users',
      'GitHub user names, separated by commas.',
      users,
    );
    const showRule = () => {
      organisationRow.hidden = rule.value !== 'organisation';
      usersRow.hidden = rule.value !== 'users';
    };
    rule.addEventListener('change', showRule);
    showRule();
    const admins = field({
      value: settings.admins.join(', '),
      ariaLabel: 'Admins',
    });
    const sharedKeys = modelKeys(api, element, '/api/admin/keys');
    await sharedKeys.refresh();
    readSettings = () => ({
      admins: names(admins.value),
      accessRule: rule.value,
      organisation: organisation.value.trim(),
      users: names(users.value),
    });
    menu.push(
      element('div', {
        className: 'oc-group',
        textContent: 'Repositories',
      }),
      repositoryItems,
      addButton,
      element('div', {
        className: 'oc-group',
        textContent: 'Installation (everyone)',
      }),
      menuItem(
        'Who may sign in',
        pageOf(titled('Who may sign in'), EVERYONE, [
          heading('Sign-in'),
          card(
            row(
              'Who may sign in',
              'Starting a session for a repository always needs push access to it. Admins can always sign in.',
              rule,
            ),
            organisationRow,
            usersRow,
          ),
        ]),
        true,
      ),
      menuItem(
        'Admins',
        pageOf(titled('Admins'), EVERYONE, [
          heading('Admins'),
          card(
            row(
              'Admins',
              'GitHub user names, separated by commas. Admins can change these settings.',
              admins,
            ),
          ),
        ]),
        true,
      ),
      // Shared keys save at once, like a person's own.
      menuItem(
        'Shared model keys',
        pageOf(
          titled('Shared model keys'),
          `${EVERYONE} Used in everyone's sessions, unless a person stores a key of the same name. Keys save at once.`,
          sharedKeys.nodes,
        ),
        false,
      ),
    );

    // Version: what the installation runs and, for a release, the switch to any other one.
    const { installed, releases, update } = version;
    const versionStatus = element('p', {
      className: 'oc-status',
      role: 'status',
    });
    const switches: HTMLButtonElement[] = [];
    const switchTo = async (release: Release) => {
      const question = [
        `${release.newer ? 'Update' : 'Switch'} this installation to ${release.version} (OpenCode ${release.opencode})?`,
        SWITCH_WARNING,
        ...(release.newer ? [] : [OLDER_WARNING]),
      ].join('\n\n');
      if (!confirm(question)) return;
      versionStatus.textContent = '';
      for (const button of switches) button.disabled = true;
      try {
        await api('POST', '/api/admin/update', { version: release.version });
        versionStatus.textContent = `Started: ${release.version} is being installed. It takes about 15 minutes; if it fails, CloudFormation undoes it. Reload the page when it is done.`;
      } catch (cause) {
        versionStatus.textContent = (cause as Error).message;
        for (const button of switches) button.disabled = false;
      }
    };
    const releaseRow = (release: Release) => {
      const about = element('span', {}, [
        `OpenCode ${release.opencode} · ${release.date}`,
      ]);
      if (release.notes)
        about.append(
          ' · ',
          element('a', {
            href: release.notes,
            target: '_blank',
            rel: 'noopener',
            className: 'oc-link',
            textContent: 'Release notes',
          }),
        );
      if (release.version === installed.version)
        return row(
          release.version,
          about,
          element('span', { className: 'oc-weak', textContent: 'Installed' }),
        );
      const button = element('button', {
        type: 'button',
        className: release.newer ? 'oc-btn oc-primary' : 'oc-btn',
        textContent: release.newer ? 'Update' : 'Switch',
        disabled: update?.state === 'running',
      });
      button.addEventListener('click', () => void switchTo(release));
      switches.push(button);
      return row(release.version, about, button);
    };
    const updateNote = update
      ? [
          element('p', {
            className: 'oc-warning',
            textContent:
              update.state === 'running'
                ? `Installing ${update.target}. Sessions cannot be opened until it is done.`
                : `The update to ${update.target} failed and was undone: ${update.reason ?? "see the stack's events in CloudFormation"}.`,
          }),
        ]
      : [];
    versionItem = menuItem(
      'Version',
      pageOf(titled('Version'), EVERYONE, [
        ...updateNote,
        heading('Installed'),
        card(
          row(
            installed.version ?? 'Built from its repository',
            installed.version
              ? `OpenCode ${installed.opencode}`
              : `OpenCode ${installed.opencode} · files ${installed.build}. It is updated from its repository (deploy.sh or its deploy workflow), not from here.`,
            [],
          ),
        ),
        ...(releases
          ? [
              heading('Releases'),
              card(...releases.map(releaseRow)),
              element('p', {
                className: 'oc-help',
                textContent: `Any release can be installed, newer or older. ${SWITCH_WARNING}`,
              }),
              versionStatus,
            ]
          : []),
      ]),
      false,
    );
    menu.push(versionItem);
  }
  await ownKeys.refresh();

  const toMenu = element('button', {
    type: 'button',
    className: 'oc-plain oc-to-menu',
    textContent: '← Settings',
  });
  toMenu.addEventListener('click', () => (dialog.dataset.view = 'menu'));
  main.prepend(toMenu);
  const error = element('p', { className: 'oc-error', role: 'alert' });
  const save = element('button', {
    type: 'button',
    className: 'oc-btn oc-primary',
    textContent: 'Save',
  });
  saveBar.append(error, save);
  main.append(saveBar);
  const strip = element('div', { className: 'oc-strip' }, [nav]);
  strip.insertAdjacentHTML('afterbegin', LOGO);
  const dialog = element(
    'dialog',
    { className: 'oc oc-settings', ariaLabel: 'Serverless hosting settings' },
    [
      element('style', { textContent: STYLE }),
      strip,
      element('div', { className: 'oc-panel' }, [
        element('nav', { className: 'oc-side', ariaLabel: 'Settings' }, menu),
        main,
      ]),
    ],
  );

  // Leaving with unsaved admin changes asks first.
  const leave = () =>
    !changed || confirm('Leave Settings without saving your changes?');
  // The bar, and the sheet it opens on a phone, mark what leaves this screen.
  const asked = (event: MouseEvent) => {
    const target = (event.target as Element).closest('.oc-leave');
    if (target && target.ariaCurrent !== 'page' && !leave()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  document.addEventListener('click', asked, { capture: true });
  dialog.addEventListener('cancel', (event) => {
    if (!leave()) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    document.removeEventListener('click', asked, { capture: true });
    dialog.remove();
    void closed();
  });

  const submit = async () => {
    error.textContent = '';
    save.disabled = true;
    try {
      await api('PUT', SETTINGS_PATH, {
        ...readSettings?.(),
        repositories: [...readers.values()].map((read) => read()),
      });
    } catch (cause) {
      error.textContent = (cause as Error).message;
      return;
    } finally {
      save.disabled = false;
    }
    changed = false;
    dialog.close();
  };
  save.addEventListener('click', () => void submit());
  document.body.append(dialog);
  dialog.showModal();
  if (initialPage === 'new-repository' && add) {
    add.click();
    changed = false; // an empty repository is not a change worth asking about
  } else if (initialPage === 'version' && versionItem) {
    show(versionItem);
  } else {
    show(me.admin ? ([...readers.keys()][0] ?? sleepItem) : sleepItem);
    dialog.dataset.view = 'menu';
  }
}
