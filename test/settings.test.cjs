'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createSettingsPanel, nextDemoSettings, savePlanSettings, checkSetting, needs, settingsHtml, DEMO_SETTINGS, NEXT_DEMO} = require('../settings.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-settings-'));
const demo = (home, name, plan) => {
  fs.mkdirSync(path.join(home, name), {recursive: true});
  const file = path.join(home, name, `${name}-plan.json`);
  fs.writeFileSync(file, JSON.stringify({url: 'https://example.com/', steps: [], ...plan}, null, 2));
  return file;
};

// Waits for something the panel picks up from disk (it checks files about every 0.7 s; slower disks take longer).
async function eventually(check, ms = 5000) {
  const until = Date.now() + ms;
  for (;;) {
    try { return check(); } catch (error) { if (Date.now() > until) throw error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

// A stand-in for VS Code's webview panel: what the page would be sent, and a way to talk back.
function fakeVscode() {
  const sent = [], shown = [];
  let receive, disposed;
  const panel = {title: '', iconPath: null, webview: {html: '', cspSource: 'vscode-resource:', postMessage: m => { sent.push(m); return Promise.resolve(true); },
    onDidReceiveMessage: f => { receive = f; }}, reveal() {}, onDidDispose: f => { disposed = f; }, dispose() { disposed?.(); }};
  return {
    sent, shown, panel, say: m => receive(m),
    last: () => sent.filter(m => m.type === 'show').at(-1),
    vscode: {window: {createWebviewPanel: () => panel, showTextDocument: async (...a) => shown.push(a)},
      workspace: {textDocuments: []}, ViewColumn: {Active: -1, Beside: -2}, Uri: {file: f => ({fsPath: f})}},
  };
}

test('the panel and the recorder agree on what the next demo starts with', async () => {
  const {nextDemoSettings: recorders} = await import(pathToFileURL(path.join(__dirname, '..', 'tools', 'recorder', 'record.mjs')).href);
  const home = path.join(root, 'agree', 'stand-in');
  const both = async () => { const ours = nextDemoSettings(home); assert.deepEqual(await recorders(home), ours); return ours; };
  assert.deepEqual(await both(), {});
  fs.mkdirSync(home, {recursive: true});
  fs.writeFileSync(path.join(home, NEXT_DEMO), JSON.stringify({settings: {cursorSize: 40}, newest: null}));
  assert.deepEqual(await both(), {cursorSize: 40});
  const plan = demo(home, 'example.com-2026-12-01-09-00', {cursorSize: 40, zoom: 1.5});
  assert.deepEqual(await both(), {zoom: 1.5, cursorSize: 40});
  fs.writeFileSync(path.join(home, NEXT_DEMO), JSON.stringify({settings: {pace: 'brisk'},
    newest: {demo: 'example.com-2026-12-01-09-00', settings: {cursorSize: 40, zoom: 1.5}}}));
  assert.deepEqual(await both(), {pace: 'brisk'});
  savePlanSettings(plan, {cursorSize: 60, zoom: 1.5});
  assert.deepEqual(await both(), {zoom: 1.5, cursorSize: 60});
  assert.deepEqual(require('../settings.cjs').DEMO_SETTINGS, (await import(pathToFileURL(path.join(__dirname, '..', 'tools', 'recorder', 'record.mjs')).href)).DEMO_SETTINGS);
});

test('settings go into the plan after its name and address, in the same order, and the rest stays as it was', () => {
  const home = path.join(root, 'order', 'stand-in');
  const plan = demo(home, 'example.com-2026-12-01-09-00', {});
  fs.writeFileSync(plan, JSON.stringify({$schema: 'x', title: 'Search', url: 'https://example.com/', pace: 'brisk', viewport: {width: 1280, height: 720},
    fps: 60, profileDir: '../.sessions/stand-in', steps: [{action: 'click', target: {text: 'Go'}}]}));
  savePlanSettings(plan, {cursorSize: 40, viewport: {width: 1920, height: 1080}, zoom: 1.25});
  const saved = JSON.parse(fs.readFileSync(plan, 'utf8'));
  assert.deepEqual(Object.keys(saved), ['$schema', 'title', 'url', 'viewport', 'zoom', 'cursorSize', 'fps', 'profileDir', 'steps']);
  assert.equal(saved.pace, undefined);
  assert.deepEqual(saved.steps, [{action: 'click', target: {text: 'Go'}}]);
});

test('each setting is checked before it is saved, in plain words', () => {
  assert.deepEqual(checkSetting('viewport', {width: 1281, height: 721}), {width: 1282, height: 722});
  assert.throws(() => checkSetting('viewport', {width: 100, height: 720}), /The width must be between 320 and 3840/);
  assert.equal(checkSetting('zoom', 1.254), 1.25);
  assert.equal(checkSetting('leadInMs', 2500), 2500);
  assert.throws(() => checkSetting('tailMs', -1), /The end must be between 0 and 10000/);
  assert.equal(checkSetting('pauseAfter', null), null);
  assert.throws(() => checkSetting('pace', 'fast'), /Choose a pace/);
  assert.equal(checkSetting('accent', '#0B6BCB'), '#0b6bcb');
  assert.throws(() => checkSetting('cursorColor', 'red'), /Choose a color/);
  assert.equal(checkSetting('cursor', 0), false);
  assert.throws(() => checkSetting('fps', 30), /no setting called fps/);
  // What each change needs to reach the video.
  assert.equal(needs('captionSize', false), 'captions');
  assert.equal(needs('leadInMs', false), 'captions');
  assert.equal(needs('leadInMs', true), 'effects');
  assert.equal(needs('cursorSize', false), 'effects');
  assert.equal(needs('viewport', false), 'effects');
});

test('the next demo\'s settings: set before recording, saved as they change, with a Record button', async () => {
  const home = path.join(root, 'next', 'stand-in');
  const v = fakeVscode();
  const runs = [];
  const panel = createSettingsPanel(v.vscode, {run: async (action, target) => runs.push([action, target.kind])});
  panel.open({kind: 'next', home});
  assert.equal(v.panel.title, 'Stand-in: Next Demo Settings');
  assert.match(v.panel.webview.html, /Content-Security-Policy/);
  assert.deepEqual(v.last().settings, {});
  assert.deepEqual(v.last().groups.map(g => g.title), ['Shape the recording', 'Added with captions', 'Only in a re-recording']);
  assert.deepEqual(v.last().groups.flatMap(g => g.keys).sort(), [...DEMO_SETTINGS].sort());
  await v.say({type: 'set', key: 'cursorSize', value: 44});
  await v.say({type: 'set', key: 'viewport', value: {width: 1280, height: 720}});
  assert.deepEqual(v.last().settings, {viewport: {width: 1280, height: 720}, cursorSize: 44});
  assert.deepEqual(nextDemoSettings(home), {viewport: {width: 1280, height: 720}, cursorSize: 44});
  // No video to update yet: it's for the next demo.
  assert.equal(v.last().needs, null);
  assert.equal(v.last().target.canAddCaptions, false);
  // A value it can't use: said next to the setting, and nothing saved.
  const problem = await v.say({type: 'set', key: 'zoom', value: 9});
  assert.match(problem.text, /Zoom must be between 0.5 and 3/);
  assert.equal(v.sent.at(-1).type, 'problem');
  assert.equal(nextDemoSettings(home).zoom, undefined);
  await v.say({type: 'run', action: 'record'});
  assert.deepEqual(runs, [['record', 'next']]);
  // Back to Stand-in's own defaults.
  await v.say({type: 'reset'});
  assert.deepEqual(nextDemoSettings(home), {});
  panel.dispose();
});

test('a demo\'s settings: saved to its plan, and the button the changes need is the one highlighted', async () => {
  const home = path.join(root, 'demo', 'stand-in');
  const older = demo(home, 'example.com-2026-12-01-09-00', {cursorSize: 30});
  const plan = demo(home, 'example.com-2026-12-02-09-00', {title: 'Search', captionSize: 40});
  fs.writeFileSync(path.join(home, 'example.com-2026-12-02-09-00', '.timeline.json'), JSON.stringify({source: 'recording', moments: []}));
  const v = fakeVscode();
  const runs = [];
  const panel = createSettingsPanel(v.vscode, {run: async (action, target) => runs.push([action, target.plan])});
  panel.open({kind: 'demo', plan, label: '"Search" Demo'});
  assert.equal(v.panel.title, 'Stand-in: "Search" Demo Settings');
  assert.deepEqual(v.last().settings, {captionSize: 40});
  assert.equal(v.last().target.canAddCaptions, true);
  assert.equal(v.last().needs, null);
  // No captions yet: the panel says so and offers to have Copilot write them.
  assert.equal(v.last().target.hasCaptions, false);
  await v.say({type: 'run', action: 'askCaptions'});
  assert.deepEqual(runs.at(-1), ['askCaptions', plan]);
  runs.length = 0;
  // A new caption size alone asks for nothing yet.
  await v.say({type: 'set', key: 'captionSize', value: 46});
  assert.equal(v.last().needs, null);
  // Copilot writes captions: the panel shows it, and now the caption size needs Add Captions.
  const written = JSON.parse(fs.readFileSync(plan, 'utf8'));
  written.steps.unshift({action: 'caption', text: 'Example caption'});
  fs.writeFileSync(plan, JSON.stringify(written, null, 2));
  await eventually(() => assert.equal(v.last().target.hasCaptions, true));
  assert.equal(v.last().needs, 'captions');
  // A bigger caption and a longer start: Add Captions does it.
  await v.say({type: 'set', key: 'captionSize', value: 48});
  await v.say({type: 'set', key: 'leadInMs', value: 1000});
  assert.equal(v.last().needs, 'captions');
  assert.deepEqual(JSON.parse(fs.readFileSync(plan, 'utf8')), {title: 'Search', url: 'https://example.com/', leadInMs: 1000, captionSize: 48,
    steps: [{action: 'caption', text: 'Example caption'}]});
  // A bigger cursor too: that needs Chrome to do the demo again.
  await v.say({type: 'set', key: 'cursorSize', value: 50});
  assert.equal(v.last().needs, 'effects');
  await v.say({type: 'run', action: 'effects'});
  assert.deepEqual(runs, [['effects', plan]]);
  assert.equal(v.last().needs, null);
  // It's the newest demo, so the next one starts with its settings; the older demo is left alone.
  assert.deepEqual(nextDemoSettings(home), {leadInMs: 1000, captionSize: 48, cursorSize: 50});
  assert.equal(JSON.parse(fs.readFileSync(older, 'utf8')).cursorSize, 30);
  // Copilot (or an editor) changes the plan: the panel shows it.
  const changed = JSON.parse(fs.readFileSync(plan, 'utf8'));
  changed.accent = '#0b6bcb';
  fs.writeFileSync(plan, JSON.stringify(changed, null, 2));
  await eventually(() => assert.equal(v.last().settings.accent, '#0b6bcb'));
  // Open Plan opens it beside the panel.
  await v.say({type: 'openPlan'});
  assert.equal(v.shown[0][0].fsPath, plan);
  panel.dispose();
});

test('a re-recorded demo\'s start and end need another re-recording', async () => {
  const home = path.join(root, 'rerecorded', 'stand-in');
  const plan = demo(home, 'example.com-2026-12-03-09-00', {});
  fs.writeFileSync(path.join(home, 'example.com-2026-12-03-09-00', '.timeline.json'), JSON.stringify({source: 're-recording', moments: []}));
  const v = fakeVscode();
  const panel = createSettingsPanel(v.vscode);
  panel.open({kind: 'demo', plan, label: 'example.com Demo'});
  assert.equal(v.last().target.rerecorded, true);
  await v.say({type: 'set', key: 'tailMs', value: 3000});
  assert.equal(v.last().needs, 'effects');
  panel.dispose();
});

test('the panel page is plain and can be used with the keyboard', () => {
  const html = settingsHtml('n0nce', 'vscode-resource:');
  assert.match(html, /script-src 'nonce-n0nce'/);
  assert.doesNotMatch(html, /https?:\/\//, 'nothing loaded from the internet');
  assert.match(html, /:focus-visible/);
  assert.match(html, /role="radiogroup"/);
  assert.match(html, /<label for="/);
  assert.match(html, /This demo has no captions yet, so the caption size has nothing to change/);
  assert.match(html, /Ask Copilot to Write Captions/);
});

test('Settings is at the top of the sidebar, and on each demo', () => {
  const pkg = require('../package.json');
  const menus = pkg.contributes.menus;
  assert.ok(pkg.contributes.commands.some(c => c.command === 'standIn.settings' && c.title === 'Settings'));
  assert.ok(menus['view/title'].some(m => m.command === 'standIn.settings'));
  assert.ok(menus['view/item/context'].some(m => m.command === 'standIn.settings' && /inline/.test(m.group) && /demo planned/.test(m.when)));
  assert.match(fs.readFileSync(path.join(__dirname, '..', '.vscodeignore'), 'utf8'), /^!settings\.cjs$/m);
});

test('without Copilot, the panel offers to add a caption by hand', async () => {
  const home = path.join(root, 'no-copilot', 'stand-in');
  const plan = demo(home, 'example.com-2026-12-08-09-00', {});
  const v = fakeVscode();
  const runs = [];
  const panel = createSettingsPanel(v.vscode, {copilot: () => false, run: async action => runs.push(action)});
  panel.open({kind: 'demo', plan, label: 'example.com Demo'});
  assert.equal(v.last().target.copilot, false);
  await v.say({type: 'run', action: 'addCaption'});
  assert.deepEqual(runs, ['addCaption']);
  assert.match(settingsHtml('n'), /id="addCaption">Add a Caption</);
  panel.dispose();
});
