'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createSidebar, readDemos, videoKind, videoLength, when} = require('../sidebar.cjs');
const {createCommands} = require('../extension.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-sidebar-'));
const touch = (...parts) => { const file = path.join(...parts); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, '{}'); return file; };

// Two demos and some things that aren't demos.
const home = path.join(root, 'work', 'stand-in');
const older = 'wikipedia.org-2026-11-22-14-05', newer = 'fidelity.com-2026-11-29-09-41';
touch(home, older, `${older}-recording.mp4`); // named as before
touch(home, older, `${older}-plan.json`);
touch(home, newer, `${newer}-original.mp4`);
touch(home, newer, `${newer}-plan.json`);
fs.writeFileSync(path.join(home, newer, `${newer}-plan.json`), JSON.stringify({url: 'https://www.fidelity.com/', pace: 'relaxed', steps: [{action: 'caption', text: 'Hi'}]}));
touch(home, newer, `${newer}-timeline.json`);
touch(home, newer, `${newer}-effects-incomplete.mp4`);
touch(home, newer, `${newer}-captions-2.mp4`);
touch(home, newer, `${newer}-captions.mp4`);
touch(home, newer, 'notes.txt');
touch(home, '.sessions', 'stand-in', 'Default', 'Cookies');
fs.mkdirSync(path.join(home, 'empty folder'), {recursive: true});
// "With captions 2" was made last.
const at = s => new Date(Date.UTC(2026, 10, 29, 15, 0, s));
for (const [file, s] of [['original', 0], ['effects-incomplete', 10], ['captions', 20], ['captions-2', 30]])
  fs.utimesSync(path.join(home, newer, `${newer}-${file}.mp4`), at(s), at(s));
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
  assert.deepEqual(videoKind('x', 'x-effects-2-incomplete.mp4'), {label: 'With effects 2', order: 2002.5, incomplete: true});
  // Names from before are still recognised.
  assert.equal(videoKind('x', 'x-polished.mp4').label, 'With captions');
  assert.equal(videoKind('x', 'x-recording.mp4').label, 'Original video');
  assert.equal(videoKind('x', 'x-something.mp4'), null);
});

test('the sidebar lists each demo with its videos, in order, and its plan', () => {
  const demos = readDemos(home, new Date(2026, 11, 1));
  assert.deepEqual(demos.map(d => d.name).sort(), [newer, older].sort());
  const demo = demos.find(d => d.name === newer);
  assert.equal(demo.site, 'fidelity.com');
  assert.equal(demo.when, 'Nov 29 9:41');
  assert.equal(demo.captionable, true);
  assert.deepEqual(demo.videos.map(v => v.label), ['Original video', 'With captions', 'With captions 2', 'With effects']);
  assert.equal(demo.videos.at(-1).incomplete, true);
  assert.equal(demos.find(d => d.name === older).captionable, false);
  assert.deepEqual(readDemos(path.join(root, 'nowhere')), []);
});

test('the sidebar starts with Record, then the demos newest first; a demo has its videos and plan', () => {
  const sidebar = createSidebar(vscode, {homes: () => [home, path.join(root, 'work', 'stand-in'), path.join(root, 'missing', 'stand-in')]});
  const top = sidebar.provider.getChildren();
  assert.deepEqual(top.map(i => i.label), ['Record a website…', 'fidelity.com', 'wikipedia.org']);
  assert.equal(top[0].command.command, 'standIn.record');
  assert.equal(top[1].contextValue, 'demo captionable');
  assert.equal(top[2].contextValue, 'demo planned');
  assert.equal(top[1].collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
  assert.equal(top[2].collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
  const inside = sidebar.provider.getChildren(top[1]);
  assert.deepEqual(inside.map(i => [text(i), i.description]),
    [['Original video', ''], ['With captions', ''], ['With captions 2', 'newest'], ['With effects', 'stopped early'], ['Plan', 'edit it, or ask Copilot']]);
  // The newest stands out: bold (highlighted) label, and an icon in the highlight color.
  const newest = inside[2];
  assert.deepEqual(newest.label, {label: 'With captions 2', highlights: [[0, 15]]});
  assert.deepEqual([newest.iconPath.id, newest.iconPath.color.id], ['play-circle', 'list.highlightForeground']);
  assert.equal(inside[1].label, 'With captions');
  assert.equal(inside[1].iconPath.color, undefined);
  // A demo with one video has nothing to tell apart.
  const single = sidebar.provider.getChildren(top[2]);
  assert.equal(single[0].label, 'Original video');
  assert.equal(single[0].description, '');
  assert.equal(inside[0].command.command, 'standIn.openVideo');
  assert.equal(inside.at(-1).command.command, 'vscode.open');
  assert.equal(inside.at(-1).contextValue, 'plan captionable');
  sidebar.dispose();
});

test('while Stand-in runs, the sidebar shows what it is doing, with a timer and Stop', () => {
  const sidebar = createSidebar(vscode, {homes: () => []});
  const execution = {task: {definition: {type: 'stand-in'}, name: 'Record website'}, terminate() { this.stopped = true; }};
  sidebar.started({task: {definition: {type: 'npm'}, name: 'build'}});
  sidebar.started(execution);
  const [running, record] = sidebar.provider.getChildren();
  assert.match(running.label, /^Recording 0:0\d$/);
  assert.equal(running.description, 'press Shift twice in Chrome to stop');
  assert.equal(running.contextValue, 'running');
  assert.equal(record.label, 'Record a website…');
  sidebar.ended(execution);
  // No demos and nothing running: empty, so VS Code shows the welcome message with its Record button.
  assert.deepEqual(sidebar.provider.getChildren(), []);
  sidebar.dispose();
});

test('sidebar buttons run the commands on the demo they belong to', async () => {
  const tasks = [], opened = [], revealed = [];
  const commands = createCommands({
    workspace: {workspaceFolders: [{uri: {scheme: 'file', fsPath: '/elsewhere'}}], textDocuments: []},
    window: {showOpenDialog: async () => assert.fail('no file dialog'), showInformationMessage: async () => {}},
    commands: {executeCommand: async (...args) => revealed.push(args)},
    env: {openExternal: async uri => opened.push(uri)},
    Uri: {file: value => ({file: value})},
    TaskScope: {Global: 1}, TaskRevealKind: {Always: 1}, TaskPanelKind: {Dedicated: 2},
    ProcessExecution: class { constructor(command, args, options) { Object.assign(this, {command, args, options}); } },
    Task: class { constructor(definition, scope, name, source, execution) { Object.assign(this, {definition, name, execution}); } },
    tasks: {executeTask: async task => tasks.push(task), onDidEndTaskProcess: () => ({dispose() {}})},
  }, '/ext', {runtime: () => ({command: 'node', env: {}}), videosFolder: () => path.join(root, 'Movies')});
  const sidebar = createSidebar(vscode, {homes: () => [home]});
  const demo = sidebar.provider.getChildren()[1];
  await commands.addCaptions(demo);
  assert.deepEqual(tasks[0].execution.args.slice(1), ['captions', path.join(home, newer, `${newer}-plan.json`)]);
  assert.equal(tasks[0].execution.options.cwd, path.join(root, 'work'));
  const plan = sidebar.provider.getChildren(demo).at(-1);
  await commands.reRecord(plan);
  assert.deepEqual(tasks[1].execution.args.slice(1), ['effects', plan.path]);
  const video = sidebar.provider.getChildren(demo)[0];
  await commands.openVideo(video);
  assert.deepEqual(revealed[0], ['vscode.openWith', {file: video.path}, 'vscode.videoPreview', {preview: false, preserveFocus: true}]);
  await commands.openInPlayer(video);
  assert.deepEqual(opened, [{file: video.path}]);
  await commands.showInFolder(demo);
  assert.deepEqual(revealed[1], ['revealFileInOS', {file: demo.path}]);
  // The folder open in VS Code, then Movies.
  assert.deepEqual(commands.homes(), [path.join('/elsewhere', 'stand-in'), path.join(root, 'Movies', 'stand-in')]);
  const stopped = {terminate() { this.done = true; }};
  await commands.stop({execution: stopped});
  assert.equal(stopped.done, true);
  sidebar.dispose();
});

test('videos and demos go to the Trash after one clear question, never while Stand-in is working on them', async () => {
  const trashRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-trash-'));
  const trashHome = path.join(trashRoot, 'stand-in');
  const a = 'example.com-2026-12-01-10-00', b = 'example.org-2026-12-02-08-15';
  touch(trashHome, a, `${a}-original.mp4`); touch(trashHome, a, `${a}-captions.mp4`); touch(trashHome, a, `${a}-plan.json`);
  touch(trashHome, b, `${b}-original.mp4`); touch(trashHome, b, `${b}-plan.json`);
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
  const [original, captions] = sidebar.provider.getChildren(older);
  const bin = process.platform === 'win32' ? 'Recycle Bin' : 'Trash';

  // One video, from its menu.
  await commands.trash(captions);
  assert.equal(asked[0].message, `Move "With captions" to the ${bin}?`);
  assert.equal(asked[0].options.modal, true);
  assert.match(asked[0].options.detail, new RegExp(`You can put it back from the ${bin}\\.`));
  assert.deepEqual(deleted, [[captions.path, {recursive: true, useTrash: true}]]);

  // The original video warns that captions can't be added without it.
  await commands.trash(original);
  assert.match(asked[1].options.detail, /Without the original video, you won't be able to add captions to this demo\. Re-recording with effects still works\./);

  // A whole demo says what's in it.
  await commands.trash(older);
  assert.equal(asked[2].message, `Move the example.com demo from ${older.description} to the ${bin}?`);
  assert.match(asked[2].options.detail, /This includes its 2 videos and its plan\./);
  assert.deepEqual(deleted.at(-1), [path.join(trashHome, a), {recursive: true, useTrash: true}]);

  // Several selected, with the Delete key: a video goes with its selected demo.
  deleted.length = 0;
  await commands.trash(undefined, [older, captions, newest]);
  assert.equal(asked[3].message, `Move these 2 items to the ${bin}?`);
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

test('a video made outside Stand-in (by Copilot, say) is found and announced once, when it has stopped growing', async () => {
  const newRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-new-'));
  const newHome = path.join(newRoot, 'stand-in'), name = 'example.com-2026-12-04-04-30';
  touch(newHome, name, `${name}-original.mp4`); touch(newHome, name, `${name}-plan.json`);
  const announced = [];
  let fired = 0;
  const sidebar = createSidebar(vscode, {homes: () => [newHome], pollMs: 0, settleMs: 1000, onNewVideo: v => announced.push(v)});
  sidebar.provider.onDidChangeTreeData(() => fired++);
  const t0 = Date.now() + 60000;
  sidebar.poll(t0);                            // what's there already isn't new
  const file = path.join(newHome, name, `${name}-effects.mp4`);
  fs.writeFileSync(file, 'part');
  sidebar.poll(t0);                            // appears, so the list is redrawn...
  assert.ok(fired >= 1);
  fs.appendFileSync(file, ' more');
  sidebar.poll(t0);                            // ...but it's still growing
  assert.deepEqual(announced, []);
  sidebar.poll(t0);                            // same size as last time: done
  assert.deepEqual(announced.map(v => [v.name, v.path, v.demo.site]), [['With effects', file, 'example.com']]);
  sidebar.poll(t0);
  assert.equal(announced.length, 1);
  // The sidebar can show it: its parent is its demo.
  assert.equal(sidebar.provider.getParent(announced[0]).id, `demo:${path.join(newHome, name)}`);

  // One of Stand-in's own commands says so itself, so its video isn't announced twice.
  const execution = {task: {definition: {type: 'stand-in'}, name: 'Add captions', execution: {args: ['captions', path.join(newHome, name, `${name}-plan.json`)]}}};
  sidebar.started(execution);
  fs.writeFileSync(path.join(newHome, name, `${name}-captions.mp4`), 'done');
  sidebar.poll(t0); sidebar.poll(t0);
  sidebar.ended(execution);
  sidebar.poll(t0); sidebar.poll(t0);
  assert.equal(announced.length, 1);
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
  fs.writeFileSync(path.join(lenHome, name, `${name}-original.mp4`), mp4(48.2));
  fs.writeFileSync(path.join(lenHome, name, `${name}-captions.mp4`), mp4(52));
  fs.utimesSync(path.join(lenHome, name, `${name}-original.mp4`), new Date(2020, 0, 1), new Date(2020, 0, 1));
  touch(lenHome, name, `${name}-plan.json`);
  const sidebar = createSidebar(vscode, {homes: () => [lenHome], pollMs: 0});
  const [, demo] = sidebar.provider.getChildren();
  assert.deepEqual(sidebar.provider.getChildren(demo).slice(0, 2).map(i => i.description), ['0:48', '0:52 · newest']);
  // And finds a video's sidebar item, to show and select it when it's made.
  assert.equal(sidebar.videoItem(path.join(lenHome, name, `${name}-captions.mp4`)).name, 'With captions');
  assert.equal(sidebar.videoItem(path.join(lenHome, 'nope.mp4')), null);
  sidebar.dispose();
});
