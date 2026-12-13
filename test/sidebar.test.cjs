'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createSidebar, describeWork, readDemos, scriptCheck, statusFile, videoLength, when} = require('../sidebar.cjs');
const {createCommands} = require('../extension.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-sidebar-'));
const touch = (...parts) => { const file = path.join(...parts); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, '{}'); return file; };

// Three demos and some things that aren't demos.
const home = path.join(root, 'work', 'stand-in');
const older = 'wikipedia.org-2026-11-22-14-05', newer = 'example.net-2026-11-29-09-41';
// Only re-recorded, never recorded here: no recording to add captions to.
touch(home, older, `${older}.mp4`);
touch(home, older, `${older}-plan.json`);
touch(home, newer, `${newer}.mp4`);
touch(home, newer, `${newer}-plan.json`);
fs.writeFileSync(path.join(home, newer, `${newer}-plan.json`), JSON.stringify({url: 'https://www.example.net/', pace: 'relaxed', steps: [{action: 'caption', text: 'Hi'}]}));
touch(home, newer, '.footage.mp4');
touch(home, newer, '.timeline.json');
touch(home, newer, 'notes.txt');
// A demo with a name.
const named = 'example.net-2026-11-30-08-00';
touch(home, named, `${named}-plan.json`);
fs.writeFileSync(path.join(home, named, `${named}-plan.json`), JSON.stringify({title: 'product tour', url: 'https://www.example.net/', steps: []}));
touch(home, named, 'example.net-product-tour.mp4');
touch(home, named, '.footage.mp4');
touch(home, named, '.timeline.json');
fs.writeFileSync(path.join(home, named, '.video.json'), JSON.stringify({file: 'example.net-product-tour.mp4', captions: true}));
touch(home, '.sessions', 'stand-in', 'Default', 'Cookies');
fs.mkdirSync(path.join(home, 'empty folder'), {recursive: true});
const text = i => i.name ?? i.label;

const vscode = {
  EventEmitter: class { constructor() { this.listeners = []; this.event = l => this.listeners.push(l); } fire() { this.listeners.forEach(l => l()); } },
  TreeItem: class { constructor(label, collapsibleState) { Object.assign(this, {label, collapsibleState}); } },
  TreeItemCollapsibleState: {None: 0, Collapsed: 1, Expanded: 2},
  ThemeIcon: class { constructor(id, color) { this.id = id; this.color = color; } },
  ThemeColor: class { constructor(id) { this.id = id; } },
  Uri: {file: value => ({fsPath: value})},
};

test('the sidebar says when a demo was made, in words', () => {
  const now = new Date(2026, 11, 1, 9, 0);
  assert.equal(when(new Date(2026, 11, 1, 7, 5), now), 'today 7:05');
  assert.equal(when(new Date(2026, 10, 30, 14, 5), now), 'yesterday 14:05');
  assert.equal(when(new Date(2026, 10, 22, 14, 5), now), 'Nov 22 14:05');
  assert.equal(when(new Date(2025, 10, 22, 14, 5), now), 'Nov 22, 2025 14:05');
});

test('the sidebar lists each demo with its one video and its plan', () => {
  const demos = readDemos(home, new Date(2026, 11, 1));
  assert.deepEqual(demos.map(d => d.name).sort(), [newer, named, older].sort());
  const demo = demos.find(d => d.name === newer);
  assert.equal(demo.site, 'example.net');
  assert.equal(demo.when, 'Nov 29 9:41');
  assert.equal(demo.captionable, true);
  assert.equal(demo.video.file, path.join(home, newer, `${newer}.mp4`));
  assert.equal(demos.find(d => d.name === older).video.file, path.join(home, older, `${older}.mp4`));
  assert.equal(demos.find(d => d.name === older).captionable, false);
  // The video Stand-in last made, named after the demo.
  const one = demos.find(d => d.name === named);
  assert.deepEqual([one.title, one.video.file, one.video.captions, one.captionable],
    ['product tour', path.join(home, named, 'example.net-product-tour.mp4'), true, true]);
  assert.deepEqual(readDemos(path.join(root, 'nowhere')), []);
});

test('the sidebar starts with Record, then the demos newest first; a demo has its video and plan', () => {
  const sidebar = createSidebar(vscode, {homes: () => [home, path.join(root, 'work', 'stand-in'), path.join(root, 'missing', 'stand-in')]});
  const top = sidebar.provider.getChildren();
  // A named demo shows its name, then its site and when.
  assert.deepEqual(top.map(i => [i.label, i.description]), [['Record a website…', undefined], ['product tour', 'example.net · Nov 30 8:00'],
    ['example.net', 'Nov 29 9:41'], ['wikipedia.org', 'Nov 22 14:05']]);
  assert.equal(top[0].command.command, 'standIn.record');
  assert.equal(top[1].contextValue, 'demo planned captionable');
  assert.equal(top[3].contextValue, 'demo planned');
  assert.equal(top[1].collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
  assert.equal(top[2].collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
  const inside = sidebar.provider.getChildren(top[1]);
  assert.deepEqual(inside.map(i => [text(i), i.description]), [['Video', 'with captions'], ['Plan', 'edit it, or ask Copilot']]);
  assert.equal(inside[0].iconPath.id, 'play-circle');
  assert.equal(inside[0].command.command, 'standIn.openVideo');
  assert.equal(inside[0].path, path.join(home, named, 'example.net-product-tour.mp4'));
  assert.equal(inside.at(-1).command.command, 'standIn.openPlan');
  assert.equal(inside.at(-1).contextValue, 'plan captionable');
  assert.deepEqual(sidebar.provider.getChildren(top[2]).map(text), ['Video', 'Plan']);
  sidebar.dispose();
});

test('a script that no longer matches its plan says so, and which changed last', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-drift-'));
  const name = 'example.net-2026-12-13-08-30', folder = path.join(dir, name);
  fs.mkdirSync(folder);
  const scriptPath = path.join(folder, `${name}-script.md`), planPath = path.join(folder, `${name}-plan.json`);
  const write = (file, content, minutesAgo) => {
    fs.writeFileSync(file, content);
    const t = new Date(Date.now() - minutesAgo * 60000);
    fs.utimesSync(file, t, t);
  };
  const plan = (...captions) => JSON.stringify({url: 'https://example.net/', steps: captions.flatMap(caption =>
    [{action: 'caption', text: caption}, {action: 'click', target: {text: 'Go'}}]).concat({action: 'caption', text: null})});
  write(scriptPath, '# Script: Launch\n\nAbout 30 seconds.\n\n1. “Here’s the report.” *reports: the report*\n' +
    '2. "Compare plans side by side" *pricing*\n', 10);
  // Curly quotes, a closing full stop and spacing don't count as a difference.
  write(planPath, plan("Here's the report", 'Compare plans  side by side'), 5);
  assert.deepEqual(scriptCheck(scriptPath, planPath), {matches: true, newer: 'plan'});
  write(planPath, plan("Here's the report", 'Compare every plan'), 5);
  assert.deepEqual(scriptCheck(scriptPath, planPath), {matches: false, newer: 'plan',
    detail: 'Caption 2: the script says “Compare plans side by side”; the plan says “Compare every plan”.'});
  write(planPath, plan("Here's the report"), 15);
  assert.deepEqual(scriptCheck(scriptPath, planPath), {matches: false, newer: 'script',
    detail: "The script's caption 2, “Compare plans side by side”, isn't in the plan."});
  write(planPath, plan("Here's the report", 'Compare plans side by side', 'Try it today'), 5);
  assert.equal(scriptCheck(scriptPath, planPath).detail, "The plan has a caption the script doesn't: “Try it today”.");
  write(planPath, plan(), 5);
  assert.equal(scriptCheck(scriptPath, planPath).detail, "The plan has none of the script's 2 captions yet.");
  // A template still being filled in, or a script without quoted captions, isn't compared.
  write(scriptPath, '1. "Here\'s ___."\n2. "Then ___."\n', 1);
  assert.equal(scriptCheck(scriptPath, planPath), null);
  write(scriptPath, '# Notes\n\nJust some thoughts.\n', 1);
  assert.equal(scriptCheck(scriptPath, planPath), null);

  // In the sidebar: a warning, what differs, and which to change.
  write(scriptPath, '1. "Compare plans side by side" *pricing*\n', 1);
  write(planPath, plan('Compare every plan'), 10);
  const sidebar = createSidebar(vscode, {homes: () => [dir]});
  const script = sidebar.provider.getChildren(sidebar.provider.getChildren()[1]).find(i => text(i) === 'Script');
  assert.equal(script.description, "doesn't match the plan");
  assert.equal(script.contextValue, 'script differs');
  assert.deepEqual([script.ask, script.newer, script.planPath], ['script', 'script', planPath]);
  assert.match(script.tooltip, /Caption 1: the script says .*\. The plan is what gets recorded\. The script was changed last: make the plan's captions match it, then choose Add Captions\.$/);
  // Matching again, it's the plain script entry.
  write(planPath, plan('Compare plans side by side'), 0);
  sidebar.refresh();
  const again = sidebar.provider.getChildren(sidebar.provider.getChildren()[1]).find(i => text(i) === 'Script');
  assert.deepEqual([again.description, again.contextValue], ['the story its captions tell', 'script']);
  sidebar.dispose();
});

test('a demo being planned shows with its script before it has a plan or video, and can be recorded into', () => {
  const planning = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-script-'));
  const name = 'example.net-2026-12-13-05-50', folder = path.join(planning, name);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, `${name}-script.md`), '# Script: Spring launch\n');
  const [demo] = readDemos(planning, new Date(2026, 11, 13));
  assert.deepEqual([demo.name, demo.script, demo.plan, demo.video], [name, path.join(folder, `${name}-script.md`), null, null]);
  const sidebar = createSidebar(vscode, {homes: () => [planning]});
  const [, item] = sidebar.provider.getChildren();
  assert.equal(item.contextValue, 'demo scripted');
  // Its Record button records into it (and only a demo being planned has one).
  const menus = require('../package.json').contributes.menus['view/item/context'].filter(m => m.command === 'standIn.record');
  assert.deepEqual(menus.map(m => m.group).sort(), ['1_make@1', 'inline@1']);
  assert.ok(menus.every(m => m.when.endsWith("viewItem == 'demo scripted'")));
  const [script] = sidebar.provider.getChildren(item);
  assert.deepEqual([text(script), script.description, script.command.command, script.path],
    ['Script', 'the story its captions tell', 'standIn.openScript', path.join(folder, `${name}-script.md`)]);
  // Once the plan is written, both show: the script first.
  fs.writeFileSync(path.join(folder, `${name}-plan.json`), JSON.stringify({url: 'https://example.net/', steps: []}));
  sidebar.refresh();
  const [, recorded] = sidebar.provider.getChildren();
  assert.equal(recorded.contextValue, 'demo planned');
  assert.deepEqual(sidebar.provider.getChildren(recorded).map(text), ['Script', 'Plan']);
  sidebar.dispose();
});

test('while Stand-in works, the sidebar says exactly what is happening, from what the recorder reports', () => {
  const sidebar = createSidebar(vscode, {homes: () => [], pollMs: 0});
  const id = `test-${process.pid}-${Date.now()}`;
  const execution = {task: {definition: {type: 'stand-in', run: id}, name: 'Record website'}, terminate() { this.stopped = true; }};
  const report = data => fs.writeFileSync(statusFile(id), JSON.stringify(data));
  const top = () => sidebar.provider.getChildren()[0];
  sidebar.started({task: {definition: {type: 'npm'}, name: 'build'}});
  sidebar.started(execution);
  // Before the recorder says anything: no "Recording" yet, because nothing is being recorded.
  assert.equal(top().label, 'Opening Chrome…');
  assert.equal(top().contextValue, 'running');
  assert.equal(sidebar.provider.getChildren()[1].label, 'Record a website…');
  report({state: 'loading', site: 'example.net'});
  assert.equal(top().label, 'Opening example.net…');
  report({state: 'ready'});
  assert.deepEqual([top().label, top().description], ['Ready to record', 'press Shift twice in the page to start']);
  // Only once Shift has been pressed twice: Recording, with a timer from that moment.
  report({state: 'recording', since: Date.now() - 12200});
  assert.deepEqual([top().label, top().description], ['Recording 0:12', 'press Shift twice to stop']);
  assert.equal(top().iconPath.color.id, 'charts.red');
  report({state: 'saving'});
  assert.equal(top().label, 'Saving the recording…');
  report({state: 'finishing', percent: 45});
  assert.deepEqual([top().label, top().description], ['Making your video… 45%', 'it opens in a separate tab when ready']);
  sidebar.ended(execution);
  assert.deepEqual(sidebar.provider.getChildren(), []);
  assert.equal(fs.existsSync(statusFile(id)), false);
  sidebar.dispose();
});

test('the sidebar describes adding captions and re-recording step by step', () => {
  assert.deepEqual(describeWork('Add captions', null).label, 'Adding captions…');
  assert.deepEqual(describeWork('Add captions', {state: 'captions', percent: 30}).label, 'Adding captions… 30%');
  assert.deepEqual(describeWork('Re-record with effects', null).label, 'Opening Chrome…');
  assert.match(describeWork('Re-record with effects', {state: 're-recording', step: 1, steps: 3}).note, /ignores your mouse and keyboard/);
  const step = describeWork('Re-record with effects', {state: 're-recording', step: 3, steps: 9, what: 'click the link “Pricing”'});
  assert.deepEqual([step.label, step.hint], ['Re-recording: step 3 of 9', 'click the link “Pricing”']);
  assert.equal(describeWork('Re-record with effects', {state: 'rehearsing', step: 1, steps: 2}).label, 'Rehearsing: step 1 of 2');
});

test('sidebar buttons run the commands on the demo they belong to', async () => {
  const tasks = [], opened = [], revealed = [], shown = [];
  const commands = createCommands({
    workspace: {workspaceFolders: [{uri: {scheme: 'file', fsPath: '/elsewhere'}}], textDocuments: []},
    window: {showOpenDialog: async () => assert.fail('no file dialog'), showInformationMessage: async () => {},
      showTextDocument: async (...args) => shown.push(args)},
    ViewColumn: {One: 1, Two: 2},
    commands: {executeCommand: async (...args) => revealed.push(args)},
    env: {openExternal: async uri => opened.push(uri)},
    Uri: {file: value => ({file: value})},
    TaskScope: {Global: 1}, TaskRevealKind: {Always: 'always', Never: 'never'}, TaskPanelKind: {Dedicated: 2},
    ProcessExecution: class { constructor(command, args, options) { Object.assign(this, {command, args, options}); } },
    Task: class { constructor(definition, scope, name, source, execution) { Object.assign(this, {definition, name, execution}); } },
    tasks: {executeTask: async task => tasks.push(task), onDidEndTaskProcess: () => ({dispose() {}})},
  }, '/ext', {runtime: () => ({command: 'node', env: {}}), videosFolder: () => path.join(root, 'Movies')});
  const sidebar = createSidebar(vscode, {homes: () => [home]});
  const demo = sidebar.provider.getChildren()[2];
  await commands.addCaptions(demo);
  assert.deepEqual(tasks[0].execution.args.slice(1), ['captions', path.join(home, newer, `${newer}-plan.json`)]);
  assert.equal(tasks[0].execution.options.cwd, path.join(root, 'work'));
  const plan = sidebar.provider.getChildren(demo).at(-1);
  await commands.reRecord(plan);
  assert.deepEqual(tasks[1].execution.args.slice(1), ['effects', plan.path]);
  const video = sidebar.provider.getChildren(demo)[0];
  revealed.length = 0;
  await commands.openVideo(video);
  assert.deepEqual(revealed[0], ['vscode.openWith', {file: video.path}, 'vscode.videoPreview', {preview: false, preserveFocus: true}]);
  await commands.openInPlayer(video);
  assert.deepEqual(opened, [{file: video.path}]);
  await commands.showInFolder(demo);
  assert.deepEqual(revealed[1], ['revealFileInOS', {file: demo.path}]);
  // The plan opens beside the demo's video.
  revealed.length = 0;
  await commands.openPlan(plan);
  assert.deepEqual(revealed[0], ['vscode.openWith', {file: video.path}, 'vscode.videoPreview', {viewColumn: 1, preview: false, preserveFocus: true}]);
  assert.deepEqual(shown, [[{file: plan.path}, {preview: false, viewColumn: 2}]]);
  // The folder open in VS Code, then Movies.
  assert.deepEqual(commands.homes(), [path.join('/elsewhere', 'stand-in'), path.join(root, 'Movies', 'stand-in')]);
  const stopped = {terminate() { this.done = true; }};
  await commands.stop({execution: stopped});
  assert.equal(stopped.done, true);
  sidebar.dispose();
});

test('demos go to the Trash after one clear question, never while Stand-in is working on them', async () => {
  const trashRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-trash-'));
  const trashHome = path.join(trashRoot, 'stand-in');
  const a = 'example.com-2026-12-01-10-00', b = 'example.org-2026-12-02-08-15';
  touch(trashHome, a, `${a}.mp4`); touch(trashHome, a, `${a}-plan.json`);
  touch(trashHome, b, `${b}.mp4`); touch(trashHome, b, `${b}-plan.json`);
  const asked = [], deleted = [], errors = [];
  let answer = process.platform === 'win32' ? 'Move to Recycle Bin' : 'Move to Trash', busyFolder = null;
  const commands = createCommands({
    workspace: {workspaceFolders: [], fs: {delete: async (uri, options) => { deleted.push([uri.fsPath, options]); }}},
    window: {
      showWarningMessage: async (message, ...rest) => { asked.push({message, options: rest[0], items: rest.slice(1)}); return rest.length > 1 ? answer : undefined; },
      showErrorMessage: async message => errors.push(message),
    },
    Uri: {file: value => ({fsPath: value})},
  }, '/ext', {videosFolder: () => trashRoot, busy: folder => folder === busyFolder});
  const sidebar = createSidebar(vscode, {homes: () => [trashHome]});
  const [, newest, older] = sidebar.provider.getChildren();
  const [video] = sidebar.provider.getChildren(older);
  const bin = process.platform === 'win32' ? 'Recycle Bin' : 'Trash';

  // A video on its own isn't moved: the demo is its video.
  await commands.trash(video);
  assert.deepEqual([asked, deleted], [[], []]);

  // A demo says what's in it.
  await commands.trash(older);
  assert.equal(asked[0].message, `Move the example.com demo from ${older.description} to the ${bin}?`);
  assert.equal(asked[0].options.modal, true);
  assert.match(asked[0].options.detail, /This includes its video and its plan\./);
  assert.match(asked[0].options.detail, new RegExp(`You can put it back from the ${bin}\\.`));
  assert.deepEqual(deleted.at(-1), [path.join(trashHome, a), {recursive: true, useTrash: true}]);

  // Several selected, with the Delete key.
  deleted.length = 0;
  await commands.trash(undefined, [older, video, newest]);
  assert.equal(asked[1].message, `Move these 2 items to the ${bin}?`);
  assert.deepEqual(deleted.map(d => d[0]), [path.join(trashHome, a), path.join(trashHome, b)]);

  // Cancelled: nothing happens.
  answer = undefined; deleted.length = 0;
  await commands.trash(newest);
  assert.deepEqual(deleted, []);

  // Stand-in is working on it: it says so, and doesn't ask.
  answer = process.platform === 'win32' ? 'Move to Recycle Bin' : 'Move to Trash'; busyFolder = path.join(trashHome, b);
  const before = asked.length;
  await commands.trash(newest);
  assert.match(asked[before].message, /still working on this demo/);
  assert.equal(asked[before].options, undefined);
  assert.deepEqual(deleted, []);
  sidebar.dispose();
});

test('the sidebar knows which demo Stand-in is working on', () => {
  const sidebar = createSidebar(vscode, {homes: () => [home]});
  const planPath = path.join(home, newer, `${newer}-plan.json`);
  const execution = {task: {definition: {type: 'stand-in'}, name: 'Add captions', execution: {args: ['/ext/record.mjs', 'captions', planPath]}}};
  sidebar.started(execution);
  assert.equal(sidebar.busy(path.join(home, newer)), true);
  assert.equal(sidebar.busy(path.join(home, older)), false);
  sidebar.ended(execution);
  assert.equal(sidebar.busy(path.join(home, newer)), false);
  sidebar.dispose();
});

test('a video made or updated outside Stand-in (by Copilot, say) is found and announced once, when it has stopped growing', async () => {
  const newRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-new-'));
  const newHome = path.join(newRoot, 'stand-in'), name = 'example.com-2026-12-04-04-30', other = 'example.org-2026-12-04-05-00';
  touch(newHome, name, `${name}.mp4`); touch(newHome, name, `${name}-plan.json`);
  const file = path.join(newHome, name, `${name}.mp4`);
  fs.utimesSync(file, new Date(2020, 0, 1), new Date(2020, 0, 1));
  const announced = [];
  let fired = 0;
  const sidebar = createSidebar(vscode, {homes: () => [newHome], pollMs: 0, settleMs: 1000, onNewVideo: (v, how) => announced.push([v, how])});
  sidebar.provider.onDidChangeTreeData(() => fired++);
  const t0 = Date.now() + 60000;
  sidebar.poll(t0);                            // what's there already isn't new
  // Copilot updates the video (adds captions, say).
  fs.writeFileSync(file, 'part');
  sidebar.poll(t0);                            // changed, so the list is redrawn...
  assert.ok(fired >= 1);
  fs.appendFileSync(file, ' more');
  sidebar.poll(t0);                            // ...but it's still growing
  assert.deepEqual(announced, []);
  sidebar.poll(t0);                            // same size as last time: done
  assert.deepEqual(announced.map(([v, how]) => [v.name, v.path, v.demo.site, how.updated]), [['Video', file, 'example.com', true]]);
  sidebar.poll(t0);
  assert.equal(announced.length, 1);
  // The sidebar can show it: its parent is its demo.
  assert.equal(sidebar.provider.getParent(announced[0][0]).id, `demo:${path.join(newHome, name)}`);
  // A new demo (recorded on the command line) is new.
  touch(newHome, other, `${other}.mp4`); touch(newHome, other, `${other}-plan.json`);
  sidebar.poll(t0); sidebar.poll(t0);
  assert.deepEqual(announced.map(([v, how]) => [v.demo.site, how.updated]).at(-1), ['example.org', false]);

  // One of Stand-in's own commands says so itself, so its video isn't announced twice.
  const execution = {task: {definition: {type: 'stand-in'}, name: 'Add captions', execution: {args: ['captions', path.join(newHome, name, `${name}-plan.json`)]}}};
  sidebar.started(execution);
  fs.writeFileSync(file, 'done');
  sidebar.poll(t0); sidebar.poll(t0);
  sidebar.ended(execution);
  sidebar.poll(t0); sidebar.poll(t0);
  assert.equal(announced.length, 2);
  sidebar.dispose();
});

// A tiny MP4: just enough boxes to say how long it lasts.
function mp4(seconds, {moovLast = false, version = 0} = {}) {
  const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
  let mvhd;
  if (version === 1) {
    mvhd = Buffer.alloc(32); mvhd[0] = 1; mvhd.writeUInt32BE(600, 20); mvhd.writeBigUInt64BE(BigInt(Math.round(seconds * 600)), 24);
  } else {
    mvhd = Buffer.alloc(20); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(Math.round(seconds * 1000), 16);
  }
  const ftyp = box('ftyp', Buffer.from('isom0000')), moov = box('moov', box('mvhd', mvhd)), mdat = box('mdat', Buffer.alloc(4096));
  return moovLast ? Buffer.concat([ftyp, mdat, moov]) : Buffer.concat([ftyp, moov, mdat]);
}

test('the sidebar shows how long each video is', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-length-'));
  const file = n => path.join(dir, n);
  fs.writeFileSync(file('a.mp4'), mp4(48.2));
  fs.writeFileSync(file('b.mp4'), mp4(125, {moovLast: true}));
  fs.writeFileSync(file('c.mp4'), mp4(7.5, {version: 1}));
  fs.writeFileSync(file('d.mp4'), Buffer.from('not a video yet'));
  assert.equal(Math.round(videoLength(file('a.mp4')) * 10), 482);
  assert.equal(videoLength(file('b.mp4')), 125);
  assert.equal(videoLength(file('c.mp4')), 7.5);
  assert.equal(videoLength(file('d.mp4')), null);
  assert.equal(videoLength(file('missing.mp4')), null);

  const lenHome = path.join(dir, 'stand-in'), name = 'example.com-2026-12-04-05-30';
  fs.mkdirSync(path.join(lenHome, name), {recursive: true});
  fs.writeFileSync(path.join(lenHome, name, `${name}.mp4`), mp4(52));
  touch(lenHome, name, `${name}-plan.json`);
  const sidebar = createSidebar(vscode, {homes: () => [lenHome], pollMs: 0});
  const [, demo] = sidebar.provider.getChildren();
  assert.equal(sidebar.provider.getChildren(demo)[0].description, '0:52');
  // And finds a video's sidebar item, to show and select it when it's made.
  assert.equal(sidebar.videoItem(path.join(lenHome, name, `${name}.mp4`)).name, 'Video');
  assert.equal(sidebar.videoItem(path.join(lenHome, 'nope.mp4')), null);
  sidebar.dispose();
});

test('when the recorder asks a question in its hidden terminal, the sidebar says so and the terminal is shown, once', () => {
  const asked = [];
  const sidebar = createSidebar(vscode, {homes: () => [], pollMs: 0, onQuestion: e => asked.push(e)});
  const id = `question-${process.pid}-${Date.now()}`;
  const execution = {task: {definition: {type: 'stand-in', run: id}, name: 'Re-record with effects'}};
  sidebar.started(execution);
  fs.writeFileSync(statusFile(id), JSON.stringify({state: 'question'}));
  const top = sidebar.provider.getChildren()[0];
  assert.deepEqual([top.label, top.description], ['Waiting for your answer', 'type it in the terminal below']);
  sidebar.provider.getChildren();
  assert.deepEqual(asked, [execution]);
  sidebar.ended(execution);
  sidebar.dispose();
});

test('a video still being made is shown, but can\'t be played until it is ready; one being updated says so', () => {
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-making-'));
  const home2 = path.join(root2, 'stand-in'), name = 'example.com-2026-12-05-18-00';
  const video = path.join(home2, name, `${name}.mp4`);
  touch(home2, name, '.footage.mp4');
  fs.writeFileSync(`${video}.making`, String(process.pid));   // this process is "making" it
  const announced = [];
  const sidebar = createSidebar(vscode, {homes: () => [home2], pollMs: 0, settleMs: 0, onNewVideo: v => announced.push(v)});
  const t0 = Date.now() + 60000;
  sidebar.poll(t0);
  const demo = () => sidebar.provider.getChildren()[1];
  let [item] = sidebar.provider.getChildren(demo());
  assert.deepEqual([item.name, item.description, item.contextValue, item.command, item.iconPath.id],
    ['Video', 'being made…', 'making', undefined, 'loading~spin']);
  // Done: it can be played.
  touch(home2, name, `${name}-plan.json`);
  fs.writeFileSync(video, 'made');
  fs.rmSync(`${video}.making`);
  sidebar.poll(t0); sidebar.poll(t0);
  [item] = sidebar.provider.getChildren(demo());
  assert.deepEqual([item.contextValue, item.command.command], ['video', 'standIn.openVideo']);
  assert.equal(announced.length, 1);
  // Being updated (captions added, say): the version before still plays, and it says it's updating.
  fs.writeFileSync(`${video}.making`, String(process.pid));
  [item] = sidebar.provider.getChildren(demo());
  assert.deepEqual([item.description, item.iconPath.id, item.command.command], ['updating…', 'loading~spin', 'standIn.openVideo']);
  // A marker left by a Stand-in that has stopped doesn't count.
  fs.writeFileSync(`${video}.making`, '999999999');
  assert.equal(sidebar.provider.getChildren(demo())[0].description, '');
  sidebar.dispose();
});
