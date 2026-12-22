// The look shared by every page and dialog of this project, after OpenCode's own: its fonts
// (served with its web UI), quiet borders, one blue for the main action, light and dark.
// An element with the class `oc` gets the colours; dialogs need it themselves, because the top
// layer does not inherit from the page.
const STYLE = `
  @font-face { font-family: 'OC Inter'; src: url('/fonts/InterVariable.woff2') format('woff2'); font-weight: 100 900; }
  @font-face { font-family: 'OC Mono'; src: url('/fonts/OpenMono-Regular.woff2') format('woff2'); }
  .oc { color-scheme: light dark;
    --bg: light-dark(#fff, #101010); --text: light-dark(#171717, #ededed); --weak: light-dark(#666, #a3a3a3);
    --line: light-dark(#e9e9e9, #2a2a2a); --card: light-dark(#fcfcfc, #161616); --hover: light-dark(#ededed, #242424);
    --accent: light-dark(#2f63e0, #6d9bff); --on-accent: light-dark(#fff, #0b1530); --danger: light-dark(#c62828, #ff7b72);
    --warn: light-dark(#8a4b00, #f5c26b); --warn-bg: light-dark(#fff7e6, #2b2110);
    --mono: 'OC Mono', ui-monospace, monospace;
    --strip: light-dark(#fafafa, #080808); --pill-line: light-dark(#d9d9d9, #333); --track: light-dark(#f0f0f0, #1c1c1c);
    --current: light-dark(#1d4ed8, #a9c2ff); --current-bg: light-dark(#e6eeff, #172340); --current-line: light-dark(#c7d7fe, #2c4377);
    background: var(--bg); color: var(--text); font: 14px/1.45 'OC Inter', ui-sans-serif, system-ui, sans-serif; }
  :root[data-scheme='light'] .oc { color-scheme: light; }
  :root[data-scheme='dark'] .oc { color-scheme: dark; }
  .oc :is(button, input, select, textarea) { font: inherit; color: inherit; }
  .oc :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .oc [hidden] { display: none !important; }
  .oc h1 { margin: 0; font-size: 18px; font-weight: 600; }
  .oc h2 { margin: 0; font-size: 16px; font-weight: 600; overflow-wrap: anywhere; }
  .oc h3 { margin: 28px 0 10px; font-size: 14px; font-weight: 500; }
  .oc .oc-weak { color: var(--weak); }
  .oc .oc-mono { font: 13px/1.5 var(--mono); }
  .oc .oc-btn { padding: 7px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg);
    cursor: pointer; white-space: nowrap; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
  .oc a.oc-btn { color: inherit; }
  .oc .oc-btn:hover:enabled, .oc a.oc-btn:hover { background: var(--hover); }
  .oc .oc-btn:disabled { opacity: 0.6; cursor: default; }
  .oc .oc-primary, .oc .oc-primary:hover:enabled { border-color: var(--accent); background: var(--accent); color: var(--on-accent); font-weight: 500; }
  .oc .oc-primary:hover:enabled { filter: brightness(1.08); }
  .oc .oc-danger { color: var(--danger); }
  .oc .oc-plain { border: 0; background: none; padding: 6px 10px; border-radius: 6px; cursor: pointer; text-align: left; }
  .oc .oc-plain:hover { background: var(--hover); }
  .oc :is(input[type='text'], input[type='password'], select, textarea) { box-sizing: border-box; padding: 7px 10px;
    border: 1px solid var(--line); border-radius: 6px; background: var(--bg); min-width: 0; }
  .oc textarea { display: block; width: 100%; resize: vertical; font: 13px/1.5 var(--mono); tab-size: 2; }
  .oc .oc-card { border: 1px solid var(--line); border-radius: 8px; background: var(--card); padding: 0 20px; }
  .oc .oc-row { display: flex; flex-wrap: wrap; gap: 8px 24px; align-items: center; padding: 16px 0; }
  .oc .oc-row + .oc-row { border-top: 1px solid var(--line); }
  .oc .oc-text { flex: 1 1 260px; min-width: 0; }
  .oc .oc-text b { display: block; font-weight: 500; }
  .oc .oc-text span { color: var(--weak); }
  .oc .oc-control { flex: 0 1 300px; min-width: 0; display: flex; justify-content: flex-end; gap: 8px; }
  .oc .oc-control > :is(input, select) { width: 100%; }
  .oc .oc-wide { flex: 1 1 100%; }
  .oc .oc-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; background: var(--weak); }
  .oc .oc-dot[data-state='working'] { background: #d97706; }
  .oc .oc-dot:is([data-state='idle'], [data-state='starting']) { background: #16a34a; }
  .oc .oc-dot[data-state='failed'] { background: var(--danger); }
  .oc .oc-link { color: var(--accent); margin-right: auto; }
  .oc .oc-progress { height: 4px; border-radius: 2px; background: var(--hover); overflow: hidden; }
  .oc .oc-progress > div { height: 100%; width: 0; background: var(--accent); transition: width 1s linear; }
  .oc .oc-choices { display: flex; flex-direction: column; padding: 4px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
  .oc .oc-choices label { display: flex; gap: 12px; align-items: center; padding: 10px 12px; border-radius: 6px; cursor: pointer; }
  .oc .oc-choices label:has(:checked) { background: var(--hover); }
  .oc .oc-choices input { margin: 0; accent-color: var(--accent); }
  .oc .oc-choices .oc-entry { display: block; }
  .oc .oc-choices b.oc-entry { font-weight: 600; }
  .oc .oc-warning { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--warn-bg); color: var(--warn); font-size: 13px; }
  .oc .oc-error { margin: 0; color: var(--danger); }
  .oc .oc-error:empty { display: none; }
  .oc .oc-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: flex-end; }
  /* OpenCode's frame: a title strip, and the screen in a panel below it */
  body.oc { background: var(--strip); }
  .oc .oc-strip { display: flex; justify-content: flex-end; align-items: center; height: 48px; padding: 0 12px; box-sizing: border-box; }
  .oc .oc-panel { margin: 0 8px 8px; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); box-sizing: border-box; }
  .oc .oc-logo { margin-right: auto; }
  :root[data-scheme='light'] .oc-logo[data-for='dark'], :root[data-scheme='dark'] .oc-logo[data-for='light'] { display: none; }
  .oc .oc-mark { width: 20px; height: 20px; flex-shrink: 0; color: var(--text); }
  /* the bar every screen shares */
  .oc.oc-nav { display: flex; align-items: center; gap: 6px; padding: 4px; font-size: 13px; background: var(--bg);
    border: 1px solid var(--pill-line); border-radius: 10px; box-shadow: 0 2px 10px rgb(0 0 0 / 0.08); }
  .oc .oc-brand { display: flex; gap: 6px; align-items: center; padding: 0 8px 0 7px; color: var(--accent); font-weight: 600; white-space: nowrap; }
  .oc .oc-divider { width: 1px; height: 18px; background: var(--line); }
  .oc .oc-sessions-status { display: flex; gap: 7px; align-items: center; padding: 5px 9px; border: 0; border-radius: 6px; background: none; cursor: pointer; white-space: nowrap; }
  .oc .oc-sessions-status:hover { background: var(--hover); }
  .oc .oc-sessions-status .oc-dot[data-state='working'] { box-shadow: 0 0 0 3px rgb(217 119 6 / 0.2); }
  .oc .oc-track { display: flex; gap: 2px; padding: 2px; border-radius: 7px; background: var(--track); }
  .oc .oc-track .oc-tab { padding: 4px 12px; border-radius: 5px; color: var(--weak); text-decoration: none; text-align: center; white-space: nowrap; }
  .oc .oc-track .oc-tab:hover { color: var(--text); }
  .oc .oc-track .oc-tab[aria-current='page'] { background: var(--current-bg); color: var(--current); font-weight: 600;
    box-shadow: inset 0 0 0 1px var(--current-line); }
  .oc .oc-track .oc-tab[aria-disabled='true'] { opacity: 0.45; cursor: not-allowed; }
  .oc.oc-nav .oc-new { padding: 5px 12px; }
  /* the sessions list the status opens; on a phone, a sheet that holds the rest of the bar too */
  dialog.oc-dialog.oc-pop { padding: 8px; }
  dialog.oc-dialog.oc-pop > * + * { margin-top: 0; }
  .oc-pop .oc-label { margin: 0; padding: 6px 10px; font-size: 12px; color: var(--weak); }
  .oc-pop .oc-item { display: flex; gap: 12px; align-items: center; width: 100%; padding: 10px; }
  .oc-pop .oc-item > div { flex: 1; min-width: 0; }
  .oc-pop .oc-item b { display: block; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-pop .oc-item small { color: var(--weak); font-size: 13px; }
  .oc-pop .oc-item > span:last-child { color: var(--weak); font-size: 13px; }
  .oc-pop .oc-brand { padding: 4px 4px 10px; font-size: 13px; }
  .oc-pop .oc-track { margin-bottom: 8px; }
  .oc-pop .oc-track .oc-tab { flex: 1; padding: 9px 0; }
  .oc-pop .oc-primary { width: 100%; margin-top: 8px; justify-content: center; padding: 11px; }
  @media (min-width: 601px) {
    .oc .oc-mobile { display: none !important; }
    dialog.oc-dialog.oc-pop { position: fixed; inset: 50px 12px auto auto; margin: 0; width: 380px; max-height: calc(100vh - 64px); }
    dialog.oc-dialog.oc-pop::backdrop { background: transparent; }
  }
  @media (max-width: 600px) {
    .oc .oc-desk { display: none !important; }
    .oc.oc-nav { padding: 2px; }
    .oc .oc-sessions-status { gap: 6px; padding: 5px 8px; }
    dialog.oc-dialog.oc-pop { padding: 16px 12px 24px; }
  }
  dialog.oc-dialog { width: min(440px, calc(100vw - 32px)); box-sizing: border-box; padding: 24px; border: 1px solid var(--line);
    border-radius: 12px; box-shadow: 0 16px 48px rgb(0 0 0 / 0.16); }
  dialog.oc-dialog::backdrop { background: rgb(0 0 0 / 0.25); }
  dialog.oc-dialog > * + * { margin-top: 16px; }
  dialog.oc-dialog h2 + p { margin-top: 4px; }
  @media (max-width: 600px) {
    dialog.oc-dialog { width: 100%; max-width: 100%; margin: auto 0 0; border-radius: 16px 16px 0 0; padding: 20px 16px 24px; }
    dialog.oc-dialog .oc-actions { flex-direction: column-reverse; align-items: stretch; }
    dialog.oc-dialog .oc-actions .oc-btn { justify-content: center; padding: 11px; }
    dialog.oc-dialog .oc-link { margin: 0; text-align: center; }
    .oc .oc-choices label { padding: 12px; }
  }`;

/** The bird of the project's logo (docs/public/logo-light.svg), for a place too small for the name. */
export const MARK =
  '<svg class="oc-mark" viewBox="66 60 288 288" aria-hidden="true"><path fill="#ff7000" d="M104 80L244 138 274 167 291 147Q311 137 349 164Q326 164 319 177L278 240 211 274 256 216 209 162H178Z"/><path fill="currentColor" fill-rule="evenodd" d="M153 167H121L71 219 115 266H149L110 219Z M166 168H204L244 218 208 262 121 328 206 217Z"/></svg>';

/** The project's logo, for the pages that set `data-scheme` (followOpenCodeScheme). */
export const LOGO = ['light', 'dark']
  .map(
    (scheme) =>
      `<img class="oc-logo" data-for="${scheme}" src="/serverless-logo-${scheme}.svg" alt="OpenCode on Serverless" width="142" height="40">`,
  )
  .join('');

/** Adds the shared style to the page, once. */
export function useStyle(): void {
  if (document.getElementById('oc-style')) return;
  const style = document.createElement('style');
  style.id = 'oc-style';
  style.textContent = STYLE;
  document.head.append(style);
}

// OpenCode's own choice of light, dark or system, where its web UI keeps it (undocumented, see
// docs/contributing/development.md). Over OpenCode its script sets `data-scheme` on the page itself.
const SCHEME_KEYS = [
  'opencode.global.dat:rune.settings',
  'opencode.global.dat:theme',
  'opencode.global.dat:settings.v3',
  'opencode-color-scheme',
];

const asScheme = (value: unknown) => {
  const scheme = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return ['light', 'dark', 'system'].includes(scheme) ? scheme : undefined;
};

/** Reads the stored choice the way OpenCode's start script does. */
function storedScheme(): string | undefined {
  for (const key of SCHEME_KEYS) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    const direct = asScheme(raw);
    if (direct) return direct;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue; // OpenCode's data in a shape it does not read either: the next key decides
    }
    if (typeof parsed === 'string') {
      if (asScheme(parsed)) return asScheme(parsed);
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const object = parsed as Record<string, unknown>;
    const appearance = (object.appearance ?? {}) as Record<string, unknown>;
    const found = [
      object.appearance,
      object.colorScheme,
      object.scheme,
      object.mode,
      appearance.colorScheme,
      appearance.scheme,
    ]
      .map(asScheme)
      .find(Boolean);
    if (found) return found;
  }
  return undefined;
}

/** Makes this page light or dark as OpenCode is, and follows changes made in another tab. */
export function followOpenCodeScheme(): void {
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const mode = storedScheme() ?? 'system';
    document.documentElement.dataset.scheme =
      mode === 'system' ? (systemDark.matches ? 'dark' : 'light') : mode;
  };
  apply();
  systemDark.addEventListener('change', apply);
  addEventListener('storage', (event) => {
    if (event.key === null || SCHEME_KEYS.includes(event.key)) apply();
  });
}
