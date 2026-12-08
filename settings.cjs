'use strict';
// The Settings panel: a tab with a control for every setting that applies to a whole demo, to set up the
// next demo before recording it, or to change one demo. Changes are saved as they are made: into the
// demo's plan, or for the next demo into stand-in/.next-demo.json. The recorder reads that file the same
// way when it starts a new demo (nextDemoSettings in tools/recorder/record.mjs): the next demo gets those
// settings, unless the newest demo's settings were changed after they were saved, by this panel, by
// Copilot or by hand. Changing an older demo changes only that demo.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEMO_SETTINGS = ['viewport', 'zoom', 'leadInMs', 'tailMs', 'captionSize', 'pace', 'pauseAfter',
  'cursor', 'cursorColor', 'cursorSize', 'clickEffect', 'accent'];
const NEXT_DEMO = '.next-demo.json';
// What Stand-in uses when a plan doesn't say (pauseAfter: each kind of step has its own short pause).
const DEFAULTS = {viewport: {width: 1920, height: 1080}, zoom: 1, leadInMs: 3000, tailMs: 1500, captionSize: 34,
  pace: 'normal', pauseAfter: null, cursor: true, cursorColor: '#ffffff', cursorSize: 28, clickEffect: true, accent: '#f5b400'};
// Grouped by when they reach the video, so nobody sets a big cursor, records by hand, and wonders where
// it went.
const GROUPS = [
  {id: 'recording', title: 'Shape the recording', keys: ['viewport', 'zoom'],
    note: 'Used while recording. For a demo already recorded, they take effect when it is re-recorded with effects.'},
  {id: 'captions', title: 'Added with captions', keys: ['leadInMs', 'tailMs', 'captionSize'],
    note: 'Take effect when captions are added (Add Captions).'},
  {id: 'effects', title: 'Only in a re-recording', keys: ['pace', 'pauseAfter', 'cursor', 'cursorColor', 'cursorSize', 'clickEffect', 'accent'],
    note: 'Recording by hand, you move the mouse yourself, so these take effect only when Chrome does the demo again (Re-record with Effects).'},
];

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const settingsOf = plan => Object.fromEntries(DEMO_SETTINGS.filter(k => plan?.[k] !== undefined && plan[k] !== null).map(k => [k, plan[k]]));
const sameSettings = (a, b) => JSON.stringify(settingsOf(a), DEMO_SETTINGS.concat('width', 'height')) ===
  JSON.stringify(settingsOf(b), DEMO_SETTINGS.concat('width', 'height'));

// The newest demo in a stand-in/ folder: the one recorded last (its name ends with when).
function newestDemo(home) {
  let names = [];
  try { names = fs.readdirSync(home, {withFileTypes: true}).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name); } catch {}
  const when = name => /-(\d{4}-\d\d-\d\d-\d\d-\d\d)(?:-(\d+))?$/.exec(name);
  const dated = names.filter(n => when(n) && fs.existsSync(path.join(home, n, `${n}-plan.json`)))
    .sort((a, b) => { const x = when(a), y = when(b); return x[1].localeCompare(y[1]) || (+(x[2] ?? 1)) - (+(y[2] ?? 1)); });
  return dated.at(-1) ?? null;
}
// The settings the next demo will start with (the same rule as the recorder's).
function nextDemoSettings(home) {
  const next = readJson(path.join(home, NEXT_DEMO));
  const newest = newestDemo(home);
  const current = newest ? settingsOf(readJson(path.join(home, newest, `${newest}-plan.json`))) : null;
  if (!current) return settingsOf(next?.settings);
  if (!next || next.newest?.demo !== newest || !sameSettings(current, next.newest?.settings)) return current;
  return settingsOf(next.settings);
}
function saveNextDemo(home, settings) {
  const newest = newestDemo(home);
  fs.mkdirSync(home, {recursive: true});
  fs.writeFileSync(path.join(home, NEXT_DEMO), JSON.stringify({settings: settingsOf(settings),
    newest: newest ? {demo: newest, settings: settingsOf(readJson(path.join(home, newest, `${newest}-plan.json`)))} : null}, null, 2) + '\n');
}
// A demo's settings go after its name and address, in the same order every time; the rest stays as it was.
function savePlanSettings(planPath, settings) {
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const chosen = settingsOf(settings), next = {};
  let placed = false;
  const place = () => { if (!placed) { Object.assign(next, chosen); placed = true; } };
  for (const [key, value] of Object.entries(plan)) {
    if (DEMO_SETTINGS.includes(key)) continue;
    if (!['$schema', 'title', 'description', 'notes', 'url'].includes(key)) place();
    next[key] = value;
  }
  place();
  fs.writeFileSync(planPath, JSON.stringify(next, null, 2) + '\n');
}

// Checks one setting from the panel; returns the value to save (null takes it out), or throws a message.
function checkSetting(key, value) {
  const number = (v, min, max, what) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${what} must be between ${min} and ${max}.`);
    return n;
  };
  const color = v => { if (!/^#[0-9a-f]{6}$/i.test(String(v))) throw new Error('Choose a color.'); return String(v).toLowerCase(); };
  switch (key) {
    case 'viewport': {
      const even = n => Math.round(n / 2) * 2;
      return {width: even(number(value?.width, 320, 3840, 'The width')), height: even(number(value?.height, 240, 2160, 'The height'))};
    }
    case 'zoom': return Math.round(number(value, 0.5, 3, 'Zoom') * 100) / 100;
    case 'leadInMs': return Math.round(number(value, 0, 10000, 'The start'));
    case 'tailMs': return Math.round(number(value, 0, 10000, 'The end'));
    case 'captionSize': return Math.round(number(value, 16, 96, 'Caption size'));
    case 'pace': if (!['relaxed', 'normal', 'brisk'].includes(value)) throw new Error('Choose a pace.'); return value;
    case 'pauseAfter': return value === null ? null : Math.round(number(value, 0, 10000, 'The pause'));
    case 'cursor': case 'clickEffect': return !!value;
    case 'cursorColor': case 'accent': return color(value);
    case 'cursorSize': return Math.round(number(value, 12, 96, 'Cursor size'));
    default: throw new Error(`There is no setting called ${key}.`);
  }
}

// What a change needs to reach a demo's video: Add Captions ("captions") or Re-record with Effects
// ("effects"). The start and end of a re-recorded video are part of the re-recording.
function needs(key, rerecorded) {
  if (key === 'captionSize') return 'captions';
  if (key === 'leadInMs' || key === 'tailMs') return rerecorded ? 'effects' : 'captions';
  return 'effects';
}
const isRerecorded = planPath => readJson(path.join(path.dirname(planPath), '.timeline.json'))?.source === 're-recording';
const hasRecording = planPath => fs.existsSync(path.join(path.dirname(planPath), '.timeline.json'));
const hasCaptions = planPath => (readJson(planPath)?.steps ?? []).some(step => step?.action === 'caption' && step.text);

// target: {kind: 'next', home} for the next demo, or {kind: 'demo', plan, label} for one demo.
function createSettingsPanel(vscode, {run = async () => {}, copilot = () => true} = {}) {
  let panel = null, target = null, changed = new Set(), watched = [], lastWrite = '', current = {};
  const fileOf = t => t.kind === 'next' ? path.join(t.home, NEXT_DEMO) : t.plan;
  const read = () => target.kind === 'next' ? nextDemoSettings(target.home) : settingsOf(readJson(target.plan));
  const unwatch = () => { for (const file of watched) fs.unwatchFile(file); watched = []; };
  const watch = () => {
    unwatch();
    // The newest demo decides the next demo's settings too, so it's watched as well.
    watched = [fileOf(target)];
    if (target.kind === 'next') { const n = newestDemo(target.home); if (n) watched.push(path.join(target.home, n, `${n}-plan.json`)); }
    for (const file of watched) fs.watchFile(file, {interval: 700, persistent: false}, () => {
      // Someone else changed it (Copilot, or the plan open in an editor): show what it says now.
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch {}
      if (text && text === lastWrite) return;
      current = read();
      show();
    });
  };
  const state = () => {
    const rerecorded = target.kind === 'demo' && isRerecorded(target.plan);
    const captioned = target.kind === 'demo' && hasCaptions(target.plan);
    // Without captions, a new caption size has nothing to change yet.
    const wanted = new Set([...changed].filter(key => captioned || key !== 'captionSize').map(key => needs(key, rerecorded)));
    return {
      type: 'show', target: {kind: target.kind, label: target.label, folder: target.kind === 'next' ? target.home : path.dirname(target.plan),
        canAddCaptions: target.kind === 'demo' && hasRecording(target.plan), rerecorded,
        hasCaptions: captioned, copilot: !!copilot()},
      settings: current, defaults: DEFAULTS, groups: GROUPS,
      needs: target.kind !== 'demo' ? null : wanted.has('effects') ? 'effects' : wanted.has('captions') ? 'captions' : null,
    };
  };
  const show = () => panel?.webview.postMessage(state());
  async function save(key, value) {
    const checked = checkSetting(key, value);
    const next = {...current};
    if (checked === null) delete next[key]; else next[key] = checked;
    if (target.kind === 'next') saveNextDemo(target.home, next);
    else {
      // The plan may be open with unsaved changes: save them first, so neither is lost.
      const open = vscode.workspace.textDocuments?.find(d => d.uri?.fsPath === target.plan);
      if (open?.isDirty) await open.save();
      savePlanSettings(target.plan, next);
    }
    lastWrite = fs.readFileSync(fileOf(target), 'utf8');
    current = read();
    changed.add(key);
  }
  async function receive(message) {
    let problem = null;
    try {
      if (message.type === 'set') await save(message.key, message.value);
      else if (message.type === 'reset') {
        if (target.kind === 'next') saveNextDemo(target.home, {}); else savePlanSettings(target.plan, {});
        lastWrite = fs.readFileSync(fileOf(target), 'utf8');
        for (const key of Object.keys(current)) changed.add(key);
        current = read();
      } else if (message.type === 'run') {
        await run(message.action, target);
        if (['captions', 'effects'].includes(message.action)) changed = new Set();
      } else if (message.type === 'openPlan' && target.kind === 'demo') {
        await vscode.window.showTextDocument(vscode.Uri.file(target.plan), {viewColumn: vscode.ViewColumn.Beside});
      }
    } catch (error) { problem = {type: 'problem', key: message.key, text: error.message}; }
    show();
    if (problem) panel?.webview.postMessage(problem);
    return problem;
  }
  return {
    // Opens the panel (or brings it forward) for the next demo, or for one demo.
    open(next) {
      if (!target || fileOf(target) !== fileOf(next)) changed = new Set();
      target = next;
      current = read();
      const title = target.kind === 'next' ? 'Stand-in: Next Demo Settings' : `Stand-in: ${target.label} Settings`;
      if (!panel) {
        panel = vscode.window.createWebviewPanel('standIn.settings', title, vscode.ViewColumn.Active, {enableScripts: true, retainContextWhenHidden: true});
        panel.iconPath = vscode.Uri.file(path.join(__dirname, 'media', 'stand-in.svg'));
        panel.webview.html = settingsHtml(crypto.randomBytes(16).toString('base64'), panel.webview.cspSource);
        panel.webview.onDidReceiveMessage(message => receive(message));
        panel.onDidDispose(() => { unwatch(); panel = null; target = null; });
      } else panel.reveal();
      panel.title = title;
      watch();
      show();
      return panel;
    },
    receive, state: () => state(),
    dispose() { unwatch(); panel?.dispose(); },
  };
}

// The panel's page: plain controls in VS Code's own colors and fonts, three groups, buttons at the end.
function settingsHtml(nonce, cspSource = '') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}' ${cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stand-in Settings</title>
<style nonce="${nonce}">
  :root { --gap: 14px; }
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground);
    background: var(--vscode-editor-background); margin: 0; padding: 28px 32px 48px; }
  main { max-width: 680px; }
  h1 { font-size: 1.55em; font-weight: 600; margin: 0 0 4px; }
  .where { color: var(--vscode-descriptionForeground); margin: 0 0 6px; word-break: break-all; }
  .intro { margin: 0 0 22px; line-height: 1.5; }
  section { border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); padding: 18px 0 6px; }
  h2 { font-size: 1.1em; font-weight: 600; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
  .when { color: var(--vscode-descriptionForeground); margin: 0 0 14px; line-height: 1.45; }
  .row { display: grid; grid-template-columns: 190px 1fr; align-items: center; gap: 10px 16px; margin: 0 0 var(--gap); }
  .row > label:first-child, .row > span:first-child { font-weight: 500; }
  .control { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .hint { color: var(--vscode-descriptionForeground); font-size: .92em; }
  input[type=number], select { background: var(--vscode-input-background); color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, transparent); padding: 4px 6px; font: inherit; border-radius: 2px; }
  input[type=number] { width: 72px; }
  input[type=range] { width: 200px; accent-color: var(--vscode-button-background); }
  input[type=color] { width: 40px; height: 26px; padding: 0 2px; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); background: none; }
  input[type=checkbox] { accent-color: var(--vscode-button-background); width: 15px; height: 15px; margin: 0; }
  :focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .pace { display: inline-flex; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); border-radius: 2px; overflow: hidden; }
  .pace label { padding: 4px 12px; cursor: pointer; }
  .pace input { position: absolute; opacity: 0; pointer-events: none; }
  .pace input:checked + span { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .pace label span { display: block; margin: -4px -12px; padding: 4px 12px; }
  .pace input:focus-visible + span { outline: 1px solid var(--vscode-focusBorder); outline-offset: -2px; }
  .sample { padding: 6px 12px; border-radius: 6px; background: rgba(0,0,0,.72); color: #fff; line-height: 1.25; max-width: 100%; }
  .none { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; margin: 0 0 16px; padding: 10px 12px; border-radius: 2px;
    border-left: 3px solid var(--vscode-editorInfo-foreground, var(--vscode-focusBorder));
    background: var(--vscode-textBlockQuote-background, rgba(127,127,127,.1)); }
  .none p { margin: 0; flex: 1 1 320px; line-height: 1.45; }
  .changed { color: var(--vscode-charts-orange, #d18616); font-size: .9em; }
  .problem { color: var(--vscode-errorForeground); font-size: .92em; grid-column: 2; margin-top: -6px; }
  .actions { border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); padding-top: 18px; margin-top: 8px; }
  .actions p { margin: 0 0 12px; line-height: 1.45; }
  .buttons { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  button { font: inherit; padding: 5px 14px; border-radius: 2px; cursor: pointer; border: 1px solid var(--vscode-button-border, transparent);
    background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button.primary:hover { background: var(--vscode-button-hoverBackground); }
  button.link { background: none; border: none; color: var(--vscode-textLink-foreground); padding: 5px 4px; }
  button.link:hover { text-decoration: underline; background: none; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1 id="title">Settings</h1>
  <p class="where" id="where"></p>
  <p class="intro" id="intro"></p>
  <form id="form" autocomplete="off"></form>
  <div class="actions">
    <p id="advice"></p>
    <div class="buttons">
      <button type="button" id="record" hidden>Record a website</button>
      <button type="button" id="captions" hidden>Add Captions</button>
      <button type="button" id="effects" hidden>Re-record with Effects</button>
      <button type="button" class="link" id="plan" hidden>Open Plan</button>
      <button type="button" class="link" id="reset">Use Stand-in's defaults</button>
    </div>
  </div>
</main>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const LABELS = {
  viewport: ['Video size', 'Width × height of the page, in pixels'],
  zoom: ['Zoom', 'Enlarges the page so small text is readable'],
  leadInMs: ['Start', 'How long the first page shows before the first action'],
  tailMs: ['End', 'How long the video runs on after the last action'],
  captionSize: ['Caption size', ''],
  pace: ['Pace', 'The speed of the whole re-recording, cursor included'],
  pauseAfter: ['Pause after each step', ''],
  cursor: ['Cursor', ''], cursorColor: ['Cursor color', ''], cursorSize: ['Cursor size', ''],
  clickEffect: ['Click ring', ''], accent: ['Accent color', 'The click ring and highlights'],
};
const SIZES = [[1280, 720, 'HD'], [1920, 1080, 'Full HD'], [2560, 1440, 'QHD'], [3840, 2160, '4K']];
let state = null, problems = {}, customSize = false;
const value = key => state.settings[key] ?? state.defaults[key];
const send = (key, v) => vscode.postMessage({type: 'set', key, value: v});
const seconds = ms => Math.round(ms / 100) / 10;
function row(key, control, after = '') {
  const [label, hint] = LABELS[key];
  const id = 'f-' + key;
  return '<div class="row"><label for="' + id + '">' + label + '</label><div class="control">' + control.replace('ID', id) +
    (hint ? '<span class="hint">' + hint + '</span>' : '') + after + '</div>' +
    (problems[key] ? '<div class="problem" role="alert">' + problems[key] + '</div>' : '') + '</div>';
}
function controls(key) {
  const v = value(key);
  switch (key) {
    case 'viewport': {
      const preset = customSize ? null : SIZES.find(([w, h]) => w === v.width && h === v.height);
      return row(key, '<select id="ID" data-key="viewport">' + SIZES.map(([w, h, n]) =>
        '<option value="' + w + 'x' + h + '"' + (preset && preset[0] === w ? ' selected' : '') + '>' + w + ' × ' + h + ' (' + n + ')</option>').join('') +
        '<option value="custom"' + (preset ? '' : ' selected') + '>Other size…</option></select>',
        preset ? '' : '<input type="number" id="vw" min="320" max="3840" step="2" value="' + v.width + '" aria-label="Width"> × ' +
          '<input type="number" id="vh" min="240" max="2160" step="2" value="' + v.height + '" aria-label="Height">');
    }
    case 'zoom': return row(key, '<input type="range" id="ID" data-key="zoom" min="50" max="200" step="5" value="' + Math.round(v * 100) + '">' +
      '<output id="zoomOut">' + Math.round(v * 100) + '%</output>');
    case 'leadInMs': case 'tailMs': return row(key, '<input type="number" id="ID" data-key="' + key + '" data-ms min="0" max="10" step="0.5" value="' + seconds(v) + '"> seconds');
    case 'captionSize': return row(key, '<input type="range" id="ID" data-key="captionSize" min="16" max="96" step="1" value="' + v + '">' +
      '<output id="capOut">' + v + ' px</output>', '<div class="sample" id="capSample">Example caption</div>');
    case 'pace': return row(key, '<span class="pace" role="radiogroup" aria-label="Pace">' + ['relaxed', 'normal', 'brisk'].map(p =>
      '<label><input type="radio" name="pace" data-key="pace" value="' + p + '"' + (v === p ? ' checked' : '') + '><span>' + p[0].toUpperCase() + p.slice(1) + '</span></label>').join('') + '</span>');
    case 'pauseAfter': return row(key, '<select id="ID" data-key="pauseAfter-mode"><option value="auto"' + (v === null ? ' selected' : '') +
      '>Automatic (about half a second)</option><option value="fixed"' + (v === null ? '' : ' selected') + '>The same after every step</option></select>',
      v === null ? '' : '<input type="number" id="pauseSec" data-key="pauseAfter" data-ms min="0" max="10" step="0.5" value="' + seconds(v) + '" aria-label="Seconds"> seconds');
    case 'cursor': case 'clickEffect': return row(key, '<input type="checkbox" id="ID" data-key="' + key + '"' + (v ? ' checked' : '') + '><label for="ID">' +
      (key === 'cursor' ? 'Show the cursor' : 'Show a ring on each click') + '</label>');
    case 'cursorColor': case 'accent': return row(key, '<input type="color" id="ID" data-key="' + key + '" value="' + v + '"><span class="hint">' + v + '</span>');
    case 'cursorSize': return row(key, '<input type="range" id="ID" data-key="cursorSize" min="12" max="96" step="1" value="' + v + '"><output id="curOut">' + v + ' px</output>');
  }
}
function render() {
  const t = state.target, demo = t.kind === 'demo';
  $('title').textContent = demo ? t.label : 'Your next demo';
  $('where').textContent = demo ? t.folder : 'Saved for the next demo you record, in ' + t.folder;
  $('intro').textContent = demo
    ? 'Changes are saved to this demo\\'s plan as you make them, and stay with this demo.'
    : 'Set these before you record. Changes are saved as you make them, and the next demo starts with them.';
  const focused = document.activeElement?.id;
  $('form').innerHTML = state.groups.map(g => {
    let note = g.note;
    if (demo && g.id === 'captions' && t.rerecorded) note = 'Caption size takes effect when captions are added (Add Captions). This video was re-recorded, so a new start or end takes effect when it is re-recorded with effects.';
    // Caption size changes nothing until the demo has captions: say so, and offer to write them.
    const none = demo && g.id === 'captions' && !t.hasCaptions ? (t.copilot
      ? '<div class="none"><p>This demo has no captions yet, so the caption size has nothing to change. Ask Copilot to write them, ' +
        'or add caption steps to the plan.</p><button type="button" id="askCaptions">Ask Copilot to Write Captions</button></div>'
      : '<div class="none"><p>This demo has no captions yet, so the caption size has nothing to change. Add caption steps to its ' +
        'plan, save it, then choose Add Captions.</p><button type="button" id="addCaption">Add a Caption</button></div>') : '';
    return '<section aria-labelledby="g-' + g.id + '"><h2 id="g-' + g.id + '">' + g.title + '</h2><p class="when">' + note + '</p>' + none + g.keys.map(controls).join('') + '</section>';
  }).join('');
  for (const action of ['askCaptions', 'addCaption']) if ($(action)) $(action).addEventListener('click', () => vscode.postMessage({type: 'run', action}));
  if (focused && $(focused)) $(focused).focus();
  // Set here, not in the markup: the panel's security policy allows no inline styles.
  $('capSample').style.fontSize = Math.max(11, value('captionSize') / 2.2) + 'px';
  $('record').hidden = demo;
  $('captions').hidden = !demo || !t.canAddCaptions;
  $('effects').hidden = !demo;
  $('plan').hidden = !demo;
  $('record').className = 'primary';
  $('captions').className = state.needs === 'captions' ? 'primary' : '';
  $('effects').className = state.needs === 'effects' ? 'primary' : '';
  $('advice').textContent = !demo ? 'When you are ready, record the website. The new demo starts with these settings.'
    : state.needs === 'effects' ? 'To see your changes in the video, re-record it with effects (Chrome does the demo again).'
    : state.needs === 'captions' ? 'To see your changes in the video, add captions again.'
    : 'Change a setting, then update the video with the button it needs.';
}
document.addEventListener('change', e => {
  const el = e.target, key = el.dataset.key;
  if (!key) {
    if (el.id === 'vw' || el.id === 'vh') send('viewport', {width: +$('vw').value, height: +$('vh').value});
    return;
  }
  if (key === 'viewport') {
    if (el.value === 'custom') { customSize = true; render(); $('vw').focus(); return; }
    customSize = false;
    const [w, h] = el.value.split('x').map(Number); send('viewport', {width: w, height: h});
  } else if (key === 'zoom') send('zoom', +el.value / 100);
  else if (key === 'pauseAfter-mode') send('pauseAfter', el.value === 'auto' ? null : 500);
  else if (el.type === 'checkbox') send(key, el.checked);
  else if (el.dataset.ms !== undefined) send(key, Math.round(+el.value * 1000));
  else if (el.type === 'range') send(key, +el.value);
  else send(key, el.value);
});
// Live readouts while dragging; saved when let go.
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.key === 'zoom') $('zoomOut').textContent = el.value + '%';
  if (el.dataset.key === 'cursorSize') $('curOut').textContent = el.value + ' px';
  if (el.dataset.key === 'captionSize') { $('capOut').textContent = el.value + ' px'; $('capSample').style.fontSize = Math.max(11, el.value / 2.2) + 'px'; }
});
for (const action of ['record', 'captions', 'effects']) $(action).addEventListener('click', () => vscode.postMessage({type: 'run', action}));
$('plan').addEventListener('click', () => vscode.postMessage({type: 'openPlan'}));
$('reset').addEventListener('click', () => vscode.postMessage({type: 'reset'}));
window.addEventListener('message', ({data}) => {
  if (data.type === 'show') { state = data; problems = {}; render(); }
  if (data.type === 'problem') { problems[data.key] = data.text; if (state) render(); }
});
vscode.postMessage({type: 'ready'});
</script>
</body>
</html>`;
}

module.exports = {createSettingsPanel, nextDemoSettings, saveNextDemo, savePlanSettings, checkSetting, needs, settingsOf,
  newestDemo, settingsHtml, DEMO_SETTINGS, DEFAULTS, GROUPS, NEXT_DEMO};
