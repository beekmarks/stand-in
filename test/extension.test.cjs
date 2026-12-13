'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createCommands, recorderRuntime} = require('../extension.cjs');

// VS Code's per-user and per-workspace storage.
const memento = (values = {}) => ({get: key => values[key], update: async (key, value) => { values[key] = value; }, values});
const videos = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-videos-'));

function fixture({folders = [{name: 'Workspace', uri: {scheme: 'file', fsPath: '/work space'}}],
  input = 'https://example.com', selections = [], active, nodeProblem = null, errorChoice, messageChoice,
  memory = memento(), workspaceMemory = memento(), runtime, documentsOpen = [], clipboard = [], chat = true, failCommands = [],
  copilot = true} = {}) {
  const tasks = [], errors = [], opened = [], messages = [], commandsRun = [], documents = [], endListeners = [],
    inputs = [], picks = [];
  const vscode = {
    workspace: {workspaceFolders: folders, textDocuments: [...(active?.document ? [active.document] : []), ...documentsOpen],
      openTextDocument: async document => document},
    window: {
      activeTextEditor: active,
      showInputBox: async options => {
        assert.equal(options.validateInput('https://example.com'), null);
        assert.equal(options.validateInput('example.com'), null);
        assert.match(options.validateInput('not a URL'), /website address/);
        assert.match(options.validateInput('https://user:pass@example.com'), /user name or password/);
        inputs.push(options);
        return input;
      },
      showOpenDialog: async () => selections.shift(),
      showQuickPick: async choices => { picks.push(choices); return choices[0]; },
      showErrorMessage: async (message, ...items) => { errors.push({message, items}); return errorChoice; },
      showInformationMessage: async (message, ...items) => { messages.push({kind: 'info', message, items}); return messageChoice; },
      showWarningMessage: async (message, ...items) => { messages.push({kind: 'warning', message, items}); return messageChoice; },
      showTextDocument: async uri => documents.push(uri),
    },
    commands: {executeCommand: async (...args) => { commandsRun.push(args); if (args[0] === 'workbench.action.chat.open' && !chat) throw new Error('no chat');
      if (failCommands.includes(args[0])) throw new Error('no such command'); }},
    env: {openExternal: async uri => opened.push(uri), clipboard: {writeText: async text => clipboard.push(text)}},
    Uri: {parse: value => value, file: value => ({file: value})},
    TaskScope: {Global: 1},
    TaskRevealKind: {Always: 'always', Never: 'never'},
    TaskPanelKind: {Dedicated: 2},
    ProcessExecution: class {
      constructor(command, args, options) { Object.assign(this, {command, args, options}); }
    },
    Task: class {
      constructor(definition, scope, name, source, execution) {
        Object.assign(this, {definition, scope, name, source, execution});
      }
    },
    tasks: {
      executeTask: async task => { tasks.push(task); return {task}; },
      onDidEndTaskProcess: listener => {
        const entry = {listener, disposed: false};
        endListeners.push(entry);
        return {dispose() { entry.disposed = true; }};
      },
    },
  };
  // Pretend the task's process ended after writing `result` to the file the extension asked for.
  const finish = async (result, index = 0, exitCode = result?.ok ? 0 : 1) => {
    const task = tasks[index];
    if (result) require('node:fs').writeFileSync(task.execution.options.env.STAND_IN_RESULT, JSON.stringify(result));
    for (const entry of endListeners.filter(e => !e.disposed)) await entry.listener({execution: {task}, exitCode});
    await new Promise(resolve => setImmediate(resolve));
  };
  const revealed = [];
  const commands = createCommands(vscode, '/extension path', {memory, workspaceMemory, videosFolder: () => videos,
    runtime: runtime ?? (() => nodeProblem ? {problem: nodeProblem} : {command: 'node', env: {}}),
    reveal: async file => revealed.push(file), copilot: () => copilot});
  return {commands, tasks, errors, opened, messages, commandsRun, documents, finish, inputs, picks, memory, workspaceMemory, clipboard, revealed};
}

test('record command launches the bundled recorder in the selected workspace', async () => {
  const {commands, tasks} = fixture();
  await commands.record();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].execution.command, 'node');
  assert.deepEqual(tasks[0].execution.args, ['/extension path/tools/recorder/record.mjs', 'https://example.com/']);
  assert.equal(tasks[0].execution.options.cwd, '/work space');
  assert.equal(tasks[0].execution.options.env.STAND_IN_FOLDER, '/work space');
});

test('cancelling the address does not start a recording', async () => {
  const {commands, tasks} = fixture({input: null});
  await commands.record();
  assert.equal(tasks.length, 0);
});

test('the address box offers the last site recorded', async () => {
  const memory = memento();
  const first = fixture({input: ' wikipedia.org ', memory});
  await first.commands.record();
  assert.equal(first.inputs[0].value, undefined);
  const second = fixture({memory});
  await second.commands.record();
  assert.equal(second.inputs[0].value, 'wikipedia.org');
});

test('Re-record with Effects chooses a plan and leaves signed-in approval to the terminal', async () => {
  const {commands, tasks} = fixture({selections: [[{fsPath: '/plans/my demo.json'}]]});
  await commands.reRecord();
  assert.deepEqual(tasks[0].execution.args, ['/extension path/tools/recorder/record.mjs', 'effects', '/plans/my demo.json']);
  assert.equal(tasks[0].execution.options.cwd, '/work space');
});

test('the plan open in the editor is re-recorded at once, next to its recording', async () => {
  let saved = false;
  const plan = {uri: {scheme: 'file', fsPath: '/videos/stand-in/wikipedia.org-2026-11-22-07-04/wikipedia.org-2026-11-22-07-04-plan.json'}, isDirty: true,
    getText: () => JSON.stringify({url: 'https://www.wikipedia.org/', steps: [{action: 'caption', text: 'Hi'}], pace: 'relaxed'}), save: async () => { saved = true; }};
  const {commands, tasks} = fixture({active: {document: plan}, selections: [() => assert.fail('no file dialog')]});
  await commands.reRecord();
  assert.equal(tasks[0].execution.args[2], '/videos/stand-in/wikipedia.org-2026-11-22-07-04/wikipedia.org-2026-11-22-07-04-plan.json');
  assert.equal(tasks[0].execution.options.cwd, '/videos');
  assert.ok(saved, 'unsaved edits are saved before re-recording');
});

test('Add Captions uses the plan open in the editor, next to its recording', async () => {
  const plan = {uri: {scheme: 'file', fsPath: '/videos/stand-in/wikipedia.org-2026-11-22-07-04/wikipedia.org-2026-11-22-07-04-plan.json'}, isDirty: false,
    getText: () => JSON.stringify({url: 'https://www.wikipedia.org/', steps: [{action: 'caption', text: 'Hi'}], pace: 'relaxed'})};
  const {commands, tasks} = fixture({active: {document: plan}, selections: [() => assert.fail('no file dialog')]});
  await commands.addCaptions();
  assert.deepEqual(tasks[0].execution.args.slice(1), ['captions', '/videos/stand-in/wikipedia.org-2026-11-22-07-04/wikipedia.org-2026-11-22-07-04-plan.json']);
  assert.equal(tasks[0].execution.options.cwd, '/videos');
  assert.equal(tasks[0].name, 'Add captions');
});

test('a plan in stand-in/ runs in the folder that holds stand-in/', async () => {
  const plan = {uri: {scheme: 'file', fsPath: '/videos/stand-in/x.com-2026-11-29-06-30/x.com-2026-11-29-06-30-plan.json'}, isDirty: false,
    getText: () => JSON.stringify({url: 'https://x.com/', steps: [{action: 'caption', text: 'Hi'}], pace: 'relaxed'})};
  const {commands, tasks} = fixture({active: {document: plan}, selections: [() => assert.fail('no file dialog')]});
  await commands.reRecord();
  assert.equal(tasks[0].execution.options.cwd, '/videos');
});

test('a plan in a folder that only happens to be called stand-in is not taken for a demo', async () => {
  const plan = {uri: {scheme: 'file', fsPath: '/repos/stand-in/examples/assistant-tour.json'}, isDirty: false,
    getText: () => JSON.stringify({url: 'sample-site/home.html', steps: [{action: 'caption', text: 'Hi'}], pace: 'relaxed'})};
  const {commands, tasks} = fixture({active: {document: plan}, workspace: '/work', selections: [() => assert.fail('no file dialog')]});
  await commands.reRecord();
  assert.notEqual(tasks[0].execution.options.cwd, '/repos');
});

test('another JSON file in the editor is not mistaken for a plan', async () => {
  const other = {uri: {scheme: 'file', fsPath: '/work space/package.json'}, getText: () => '{"name": "x"}'};
  const {commands, tasks} = fixture({active: {document: other}, selections: [[{fsPath: '/plans/demo.json'}]]});
  await commands.reRecord();
  assert.equal(tasks[0].execution.args[2], '/plans/demo.json');
});

test('with no folder open, recordings go to the videos folder without asking', async () => {
  const {commands, tasks} = fixture({folders: [], selections: [() => assert.fail('no folder dialog')]});
  await commands.record();
  // VS Code only starts tasks in the home folder when no folder is open, so the recorder is told where to save.
  assert.equal(tasks[0].execution.options.cwd, os.homedir());
  assert.equal(tasks[0].execution.options.env.STAND_IN_FOLDER, videos);
  const {defaultFolder} = require('../extension.cjs');
  assert.match(defaultFolder(), process.platform === 'darwin' ? /Movies$/ : /Videos$/);
});

test('a multi-folder workspace asks once which folder gets recordings, then remembers', async () => {
  const folders = [
    {name: 'First', uri: {scheme: 'file', fsPath: '/first'}},
    {name: 'Second', uri: {scheme: 'file', fsPath: '/second'}},
  ];
  const workspaceMemory = memento();
  const first = fixture({folders, workspaceMemory});
  await first.commands.record();
  assert.equal(first.tasks[0].execution.options.cwd, '/first');
  assert.equal(first.picks.length, 1);
  const second = fixture({folders, workspaceMemory});
  await second.commands.record();
  assert.equal(second.picks.length, 0);
  assert.equal(second.tasks[0].execution.options.cwd, '/first');
});

test("VS Code's own Node runs the recorder when it is new enough, so nothing needs installing", () => {
  const vscodeRuntime = recorderRuntime({versions: {node: '22.20.0', electron: '39.6.0'}, execPath: '/Applications/Code',
    nodeCheck: () => assert.fail('PATH not needed')});
  assert.deepEqual(vscodeRuntime, {command: '/Applications/Code', env: {ELECTRON_RUN_AS_NODE: '1'}});
  const remote = recorderRuntime({versions: {node: '22.22.0'}, execPath: '/server/node', nodeCheck: () => assert.fail()});
  assert.deepEqual(remote, {command: '/server/node', env: {}});
  assert.deepEqual(recorderRuntime({versions: {node: '20.18.0', electron: '33.0.0'}, nodeCheck: () => null}), {command: 'node', env: {}});
  assert.deepEqual(recorderRuntime({versions: {node: '20.18.0'}, nodeCheck: () => 'Install Node.js'}), {problem: 'Install Node.js'});
});

test('the recorder runs with the chosen runtime', async () => {
  const {commands, tasks} = fixture({runtime: () => ({command: '/Applications/Code', env: {ELECTRON_RUN_AS_NODE: '1'}})});
  await commands.record();
  assert.equal(tasks[0].execution.command, '/Applications/Code');
  assert.equal(tasks[0].execution.options.env.ELECTRON_RUN_AS_NODE, '1');
  assert.ok(tasks[0].execution.options.env.STAND_IN_RESULT);
});

test('a missing or old Node.js is reported before anything starts', async () => {
  const {commands, tasks, errors, opened} = fixture({nodeProblem: 'Stand-in needs Node.js 22 or newer.',
    errorChoice: 'Download Node.js'});
  await commands.record();
  assert.equal(tasks.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /Node\.js 22/);
  assert.deepEqual(errors[0].items, ['Download Node.js']);
  assert.deepEqual(opened, ['https://nodejs.org/en/download']);
});

test('the Node.js check accepts the running version only when it is new enough', () => {
  const {checkNode} = require('../extension.cjs');
  const result = checkNode();
  const [major] = process.versions.node.split('.').map(Number);
  if (major >= 22) assert.equal(result, null);
  else assert.match(result, /Node\.js 22/);
});

test('a website without https:// is accepted and completed', async () => {
  const {commands, tasks} = fixture({input: 'wikipedia.org'});
  await commands.record();
  assert.equal(tasks[0].execution.args[1], 'https://wikipedia.org/');
});

test('when the video is ready, it opens in VS Code, and VS Code says where it is', async () => {
  const {commands, tasks, messages, opened, finish, revealed, commandsRun} = fixture({messageChoice: 'Open in Video Player'});
  await commands.record();
  assert.match(tasks[0].execution.options.env.STAND_IN_RESULT, /stand-in-result-.*\.json$/);
  // Where the recorder says what it's doing, for the sidebar.
  assert.match(tasks[0].execution.options.env.STAND_IN_STATUS, /stand-in-status-.*\.json$/);
  await finish({ok: true, video: '/work space/stand-in/example.com-2026-11-21-14-05/example.com-2026-11-21-14-05.mp4',
    plan: '/work space/stand-in/example.com-2026-11-21-14-05/example.com-2026-11-21-14-05-plan.json'});
  assert.equal(messages.length, 1);
  assert.equal(messages[0].kind, 'info');
  assert.equal(messages[0].message, 'Your video is ready: /work space/stand-in/example.com-2026-11-21-14-05/example.com-2026-11-21-14-05.mp4');
  assert.deepEqual(messages[0].items, ['Show in Folder', 'Open Plan', 'Open in Video Player']);
  // Opened in a VS Code tab with its video player, without taking the keyboard from where you were.
  // The Stand-in sidebar came into view when the job started.
  assert.deepEqual(commandsRun[0], ['workbench.view.extension.standIn']);
  assert.equal(tasks[0].presentationOptions.reveal, 'never');
  assert.deepEqual(commandsRun[1], ['vscode.openWith', {file: '/work space/stand-in/example.com-2026-11-21-14-05/example.com-2026-11-21-14-05.mp4'},
    'vscode.videoPreview', {preview: false, preserveFocus: true}]);
  // The computer's own player, if chosen.
  assert.deepEqual(opened, [{file: '/work space/stand-in/example.com-2026-11-21-14-05/example.com-2026-11-21-14-05.mp4'}]);
  // ...and shows it, selected, in the sidebar.
  assert.deepEqual(revealed, ['/work space/stand-in/example.com-2026-11-21-14-05/example.com-2026-11-21-14-05.mp4']);
});

test('the ready message can reveal the video or open the plan', async () => {
  const reveal = fixture({messageChoice: 'Show in Folder'});
  await reveal.commands.record();
  await reveal.finish({ok: true, video: '/v.mp4', plan: '/p.json'});
  assert.deepEqual(reveal.commandsRun.at(-1), ['revealFileInOS', {file: '/v.mp4'}]);
  const plan = fixture({messageChoice: 'Open Plan'});
  await plan.commands.record();
  await plan.finish({ok: true, video: '/v.mp4', plan: '/p.json'});
  assert.deepEqual(plan.documents, [{file: '/p.json'}]);
});

test('the ? button opens how Stand-in works', async () => {
  const {commands, opened} = fixture({});
  await commands.help();
  assert.deepEqual(opened, ['https://github.com/beekmarks/stand-in#how-it-works']);
});

test('the welcome shows the three steps and a Record button, and ? is in the sidebar title', () => {
  const pkg = require('../package.json');
  const [welcome] = pkg.contributes.viewsWelcome;
  assert.equal(welcome.view, 'standIn.demos');
  assert.match(welcome.contents, /1\. Click Record a website.*\n2\. Press Shift twice to start.*\n3\. Your video opens in a separate tab in VS Code/s);
  assert.match(welcome.contents, /\n\[Record a website\]\(command:standIn\.record\)\n/);
  // Starting from scratch: Plan a Demo is offered there, and in the sidebar's title.
  assert.match(welcome.contents, /\n\[Plan a demo\]\(command:standIn\.planDemo\)$/);
  assert.ok(pkg.contributes.menus['view/title'].some(m => m.command === 'standIn.planDemo' && m.group.startsWith('navigation')));
  assert.ok(pkg.contributes.menus['view/title'].some(m => m.command === 'standIn.help' && m.group.startsWith('navigation')));
});

test('without the video player in VS Code, a video opens in the one on the computer', async () => {
  const {commands, opened} = fixture({failCommands: ['vscode.openWith']});
  await commands.openVideo({kind: 'video', path: '/v.mp4'});
  assert.deepEqual(opened, [{file: '/v.mp4'}]);
});

test('a failure without a video shows the reason; a cancelled run shows nothing', async () => {
  const failed = fixture();
  await failed.commands.record();
  await failed.finish({ok: false, error: 'Couldn’t open https://nope.invalid/: the address could not be found.'});
  assert.match(failed.errors[0].message, /could not be found\. The details are in the terminal\./);
  // ...and the terminal, hidden until now, opens with the details.
  assert.ok(failed.commandsRun.some(c => c[0] === 'workbench.action.terminal.focus'));
  const cancelled = fixture();
  await cancelled.commands.record();
  await cancelled.finish(null, 0, 0);
  assert.equal(cancelled.errors.length + cancelled.messages.length, 0);
  // Stopped with Stop (or Ctrl+C) before anything was recorded: nothing to report either.
  const stopped = fixture();
  await stopped.commands.record();
  await stopped.finish(null, 0, 143);
  assert.equal(stopped.errors.length + stopped.messages.length, 0);
  // Ended without a word for another reason: something went wrong, so show the terminal.
  const crashed = fixture();
  await crashed.commands.record();
  await crashed.finish(null, 0, 1);
  assert.match(crashed.errors[0].message, /stopped before it finished\. The details are in the terminal\./);
});

test('a problem with a fix on the web gets a button for it', async () => {
  const {commands, errors, opened, finish} = fixture({errorChoice: 'Get Chrome'});
  await commands.record();
  await finish({ok: false, error: "Stand-in needs Google Chrome, which isn't installed.", link: 'https://www.google.com/chrome/'});
  assert.deepEqual(errors[0].items, ['Get Chrome']);
  assert.deepEqual(opened, ['https://www.google.com/chrome/']);
});

test('with nothing to add yet, Add Captions and Re-record with Effects say how, and Ask Copilot types the request', async () => {
  const planPath = '/videos/stand-in/example.net-2026-11-29-09-41/example.net-2026-11-29-09-41-plan.json';
  const plain = {uri: {scheme: 'file', fsPath: planPath}, isDirty: false,
    getText: () => JSON.stringify({url: 'https://www.example.net/', viewport: {width: 1280, height: 720}, steps: [{action: 'click', target: {text: 'Go'}}]})};
  const ask = fixture({documentsOpen: [plain], messageChoice: 'Ask Copilot', folders: [{name: 'Videos', uri: {scheme: 'file', fsPath: '/videos'}}]});
  await ask.commands.addCaptions({kind: 'demo', planPath});
  assert.equal(ask.tasks.length, 0);
  assert.match(ask.messages[0].message, /no captions yet\. Ask Copilot to write them, or add caption steps to the plan yourself/);
  assert.deepEqual(ask.messages[0].items, ['Ask Copilot', 'Edit Plan']);
  // The request starts with /stand-in, so Copilot uses the skill, and names the plan; agent mode, not sent.
  assert.deepEqual(ask.commandsRun[0], ['workbench.action.chat.open', {isPartialQuery: true, mode: 'agent',
    query: '/stand-in Add captions to my example.net demo from Nov 29 9:41 ' +
      '(plan: stand-in/example.net-2026-11-29-09-41/example.net-2026-11-29-09-41-plan.json). ' +
      'Put a short caption before each main step, saying what it shows.'}]);

  const edit = fixture({documentsOpen: [plain], messageChoice: 'Edit Plan'});
  await edit.commands.reRecord({kind: 'demo', planPath});
  assert.equal(edit.tasks.length, 0);
  assert.match(edit.messages[0].message, /no effects yet/);
  assert.deepEqual(edit.messages[0].items, ['Ask Copilot', 'Edit Plan', 'Re-record Anyway']);
  assert.deepEqual(edit.documents, [{file: planPath}]);

  // The website changed: re-record it as it is.
  const anyway = fixture({documentsOpen: [plain], messageChoice: 'Re-record Anyway'});
  await anyway.commands.reRecord({kind: 'demo', planPath});
  assert.deepEqual(anyway.tasks[0].execution.args.slice(1), ['effects', planPath]);
  assert.equal(anyway.tasks[0].name, 'Re-record with effects');

  // The sidebar's Ask Copilot button, without Copilot Chat: the request is copied instead.
  const noChat = fixture({chat: false});
  await noChat.commands.askCopilot({kind: 'plan', path: planPath});
  assert.equal(noChat.clipboard[0], `/stand-in Change my example.net demo from Nov 29 9:41 (plan: ${planPath}): `);
  // From a video in the sidebar: its demo's plan.
  const fromVideo = fixture({});
  await fromVideo.commands.askCopilot({kind: 'video', path: '/videos/x.mp4', demo: {plan: planPath}});
  assert.match(fromVideo.commandsRun[0][1].query, /^\/stand-in Change my example\.net demo from Nov 29 9:41 \(plan: /);
  assert.match(noChat.messages[0].message, /Copilot Chat isn't available\. This request is copied/);
});

test('what counts as captions and effects in a plan', () => {
  const {planContents} = require('../extension.cjs');
  assert.deepEqual(planContents({viewport: {width: 1}, steps: [{action: 'caption', text: null}]}), {captions: false, timing: false, effects: false});
  assert.deepEqual(planContents({steps: [{action: 'caption', text: 'Hi'}]}), {captions: true, timing: false, effects: false});
  // A start or end of its own: Add Captions has something to add.
  assert.equal(planContents({leadInMs: 1000, steps: []}).timing, true);
  assert.equal(planContents({cursorColor: '#f00', steps: []}).effects, true);
  assert.equal(planContents({steps: [{action: 'highlight', target: {text: 'x'}}]}).effects, true);
  assert.equal(planContents({steps: [{action: 'click', target: {text: 'x'}, pauseAfter: 2000}]}).effects, true);
});

test('Add Captions and Re-record with Effects update the demo\'s one video, and say so', async () => {
  const captions = fixture({selections: [[{fsPath: '/plans/demo.json'}]]});
  await captions.commands.addCaptions();
  await captions.finish({ok: true, video: '/s/demo/demo.mp4', plan: '/plans/demo.json'});
  assert.equal(captions.messages[0].message, 'Your video is updated: /s/demo/demo.mp4');
  assert.deepEqual(captions.revealed, ['/s/demo/demo.mp4']);
  // Editor's notes: the first shows; Copilot can be asked to act on them, or the demo kept as it is.
  const notes = [{id: 'length', text: 'The video is 1:45. For a promo, under a minute holds attention best.'},
    {id: 'no captions', text: 'There are no captions.'}];
  const noted = fixture({selections: [[{fsPath: '/plans/demo.json'}]], messageChoice: 'Improve with Copilot'});
  await noted.commands.addCaptions();
  await noted.finish({ok: true, video: '/s/demo/demo.mp4', plan: '/plans/demo.json', notes});
  assert.equal(noted.messages[0].message, "Your video is updated: /s/demo/demo.mp4. Editor's note: " +
    'The video is 1:45. For a promo, under a minute holds attention best. (1 more in the details.)');
  assert.deepEqual(noted.messages[0].items, ['Improve with Copilot', 'Keep As Is', 'Show Details', 'Open Plan']);
  const asked = noted.commandsRun.find(([command]) => command === 'workbench.action.chat.open');
  assert.match(asked[1].query, /^\/stand-in Improve my .*demo \(plan: \/plans\/demo\.json\), then update its video\. Stand-in's editor's notes on it: The video is 1:45\..* There are no captions\.$/);
  // Keep As Is: saved in the plan, before its steps, and confirmed.
  const own = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keep-')), 'demo-plan.json');
  fs.writeFileSync(own, JSON.stringify({url: 'https://www.example.net/', zoom: 1.25, steps: [{action: 'caption', text: 'Start here'}, {action: 'click', target: {text: 'Go'}}]}));
  const kept = fixture({selections: [[{fsPath: own}]], messageChoice: 'Keep As Is'});
  await kept.commands.addCaptions();
  await kept.finish({ok: true, video: '/s/demo/demo.mp4', plan: own, notes});
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(own, 'utf8'))), ['url', 'zoom', 'keepAsIs', 'steps']);
  assert.deepEqual(JSON.parse(fs.readFileSync(own, 'utf8')).keepAsIs, ['length', 'no captions']);
  assert.match(kept.messages.at(-1).message, /^Got it\. Stand-in won't mention those again for this demo\.$/);
  // A re-recording that didn't finish leaves the video as it was: it isn't opened again, and the reason shows.
  const failed = fixture({selections: [[{fsPath: '/plans/demo.json'}]]});
  await failed.commands.reRecord();
  await failed.finish({ok: false, video: '/s/demo/demo.mp4', plan: '/plans/demo.json', error: 'Step 2 of 5 failed: click “Next”\n  details'});
  assert.match(failed.errors[0].message, /^The re-recording didn't finish, so your video wasn't changed\. Step 2 of 5 failed/);
  // Something that didn't appear in time: the message mentions the connection.
  const slow = fixture({selections: [[{fsPath: '/plans/demo.json'}]]});
  await slow.commands.reRecord();
  await slow.finish({ok: false, video: '/s/demo/demo.mp4', plan: '/plans/demo.json',
    error: 'Step 3 of 5 failed: click the link “Pricing”\n  Couldn\'t find the link “Pricing” on the page within 10 seconds.'});
  assert.match(slow.errors[0].message, /If your connection is slow or your Wi-Fi weak, try again on a faster one\.$/);
  assert.doesNotMatch(failed.errors[0].message, /connection/);
  assert.deepEqual(failed.errors[0].items, ['Open Plan', 'Show Details']);
  assert.deepEqual(failed.revealed, []);
  assert.ok(!failed.commandsRun.some(c => c[0] === 'vscode.openWith'));
});

test('taking the captions out of the plan and choosing Add Captions takes them off the video', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-uncaption-'));
  const name = 'example.com-2026-12-06-10-00', folder = path.join(dir, 'stand-in', name);
  fs.mkdirSync(folder, {recursive: true});
  const planPath = path.join(folder, `${name}-plan.json`);
  fs.writeFileSync(planPath, JSON.stringify({url: 'https://example.com/', steps: [{action: 'click', target: {text: 'Go'}}]}));
  fs.writeFileSync(path.join(folder, '.video.json'), JSON.stringify({file: `${name}.mp4`, captions: true}));
  const {commands, tasks, messages} = fixture({});
  await commands.addCaptions({kind: 'demo', planPath});
  assert.deepEqual(messages, []);
  assert.deepEqual(tasks[0].execution.args.slice(1), ['captions', planPath]);
  // With none on the video either, there's nothing to do yet: it says how to add some.
  fs.writeFileSync(path.join(folder, '.video.json'), JSON.stringify({file: `${name}.mp4`, captions: false}));
  const none = fixture({});
  await none.commands.addCaptions({kind: 'demo', planPath});
  assert.equal(none.tasks.length, 0);
  assert.match(none.messages[0].message, /no captions yet/);
  // The same from the Settings panel, even with a caption size set: there's nothing for it to change...
  fs.writeFileSync(planPath, JSON.stringify({url: 'https://example.com/', captionSize: 45, steps: [{action: 'click', target: {text: 'Go'}}]}));
  const panel = fixture({});
  await panel.commands.addCaptions({planPath, fromSettings: true});
  assert.equal(panel.tasks.length, 0);
  assert.match(panel.messages[0].message, /no captions yet/);
  // ...but a new start or end is something to add.
  fs.writeFileSync(planPath, JSON.stringify({url: 'https://example.com/', leadInMs: 1000, steps: [{action: 'click', target: {text: 'Go'}}]}));
  const timed = fixture({});
  await timed.commands.addCaptions({planPath, fromSettings: true});
  assert.equal(timed.tasks.length, 1);
});

test('a demo can be named: the sidebar shows the name, and its video is named after it', async () => {
  const {renameDemo, slug, copilotRequest} = require('../extension.cjs');
  assert.equal(slug('  Product Tour — Café!  '), 'product-tour-cafe');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-rename-'));
  const name = 'example.net-2026-11-29-09-41', folder = path.join(dir, 'stand-in', name);
  fs.mkdirSync(folder, {recursive: true});
  const planPath = path.join(folder, `${name}-plan.json`);
  fs.writeFileSync(planPath, JSON.stringify({$schema: 'x', url: 'https://www.example.net/', steps: []}));
  fs.writeFileSync(path.join(folder, `${name}.mp4`), 'video');
  const inputs = [], refreshed = [], revealed = [];
  const commands = createCommands({
    workspace: {workspaceFolders: [], textDocuments: []},
    window: {showInputBox: async options => { inputs.push(options); return 'Product Tour'; }},
    Uri: {file: value => ({fsPath: value})},
  }, '/ext', {videosFolder: () => dir, refresh: () => refreshed.push(1), reveal: async file => revealed.push(file)});
  await commands.rename({kind: 'demo', planPath, demo: {folder}});
  assert.equal(inputs[0].title, 'Name the example.net demo from Nov 29 9:41');
  assert.equal(inputs[0].validateInput('!!!'), 'Use letters or numbers in the name.');
  assert.equal(inputs[0].validateInput(''), null);
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  assert.deepEqual(Object.keys(plan), ['$schema', 'title', 'url', 'steps']);
  assert.equal(plan.title, 'Product Tour');
  const video = path.join(folder, 'example.net-product-tour.mp4');
  assert.equal(fs.readFileSync(video, 'utf8'), 'video');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, '.video.json'), 'utf8')), {file: 'example.net-product-tour.mp4'});
  assert.deepEqual(revealed, [video]);
  // Copilot is told the name too.
  assert.match(copilotRequest(planPath, 'change'), /^\/stand-in Change my "Product Tour" demo \(example\.net, Nov 29 9:41\)/);
  // A script that doesn't match its plan: the one changed last is what the person most likely meant.
  assert.match(copilotRequest(planPath, 'script', undefined, ['script']),
    /^\/stand-in The script and plan of my "Product Tour" demo .* don't match\. I changed the script last: make the plan's captions match it, then update the video\.$/);
  assert.match(copilotRequest(planPath, 'script', undefined, ['plan']), /I changed the plan last: make the script match it\.$/);
  // An empty name takes it off.
  assert.equal(renameDemo(planPath, ''), path.join(folder, `${name}.mp4`));
  assert.equal(JSON.parse(fs.readFileSync(planPath, 'utf8')).title, undefined);
  assert.ok(fs.existsSync(path.join(folder, `${name}.mp4`)));
  // A folder named by hand, with no date: the video is just the name, not the folder's name and the name.
  const own = path.join(dir, 'stand-in', 'launch-video');
  fs.mkdirSync(own);
  fs.writeFileSync(path.join(own, 'launch-video-plan.json'), JSON.stringify({url: 'https://www.example.net/', steps: []}));
  fs.writeFileSync(path.join(own, 'launch-video.mp4'), 'video');
  assert.equal(renameDemo(path.join(own, 'launch-video-plan.json'), 'Launch video'), path.join(own, 'launch-video.mp4'));
  assert.equal(renameDemo(path.join(own, 'launch-video-plan.json'), 'Spring launch'), path.join(own, 'spring-launch.mp4'));
  // The menu offers it on demos with a plan.
  const pkg = require('../package.json');
  assert.ok(pkg.contributes.menus['view/item/context'].some(m => m.command === 'standIn.rename' && /demo planned/.test(m.when)));
});

test('Settings opens the panel for the demo it was chosen on, or for the next demo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-settings-cmd-'));
  const name = 'example.net-2026-11-29-09-41', folder = path.join(dir, 'stand-in', name);
  fs.mkdirSync(folder, {recursive: true});
  const planPath = path.join(folder, `${name}-plan.json`);
  fs.writeFileSync(planPath, JSON.stringify({url: 'https://www.example.net/', steps: []}));
  const opened = [];
  const commands = createCommands({workspace: {workspaceFolders: []}, window: {}, Uri: {file: value => ({fsPath: value})}}, '/ext',
    {videosFolder: () => dir, settingsPanel: () => ({open: target => opened.push(target)})});
  await commands.settings({kind: 'demo', planPath});
  assert.deepEqual(opened[0], {kind: 'demo', plan: planPath, label: 'example.net Demo, Nov 29 9:41'});
  fs.writeFileSync(planPath, JSON.stringify({title: 'product tour', url: 'https://www.example.net/', steps: []}));
  await commands.settings({kind: 'plan', path: planPath});
  assert.equal(opened[1].label, '"product tour" Demo');
  // From the top of the sidebar: the next demo, in the stand-in folder recordings go to.
  await commands.settings();
  assert.deepEqual(opened[2], {kind: 'next', home: path.join(dir, 'stand-in')});
});

test('Plan a Demo starts from zero: a planning conversation with Copilot, or a script to fill in without it', async () => {
  const withCopilot = fixture({});
  await withCopilot.commands.planDemo();
  const asked = withCopilot.commandsRun.find(([command]) => command === 'workbench.action.chat.open');
  assert.deepEqual(asked[1], {query: '/stand-in Help me plan a demo from scratch. The websites to use: ', isPartialQuery: true, mode: 'agent'});
  // Without Copilot, the script is the first file of a new demo, named like any other: the person fills it
  // in, and it stays with the demo (Record on that demo records into it).
  const without = fixture({copilot: false, folders: [], input: 'www.example.com'});
  await without.commands.planDemo();
  assert.equal(without.commandsRun.find(([command]) => command === 'workbench.action.chat.open'), undefined);
  const script = without.documents.at(-1).file;
  const name = path.basename(path.dirname(script));
  assert.match(name, /^example\.com-\d{4}-\d\d-\d\d-\d\d-\d\d$/);
  assert.equal(script, path.join(videos, 'stand-in', name, `${name}-script.md`));
  assert.match(fs.readFileSync(script, 'utf8'), /^# My demo script\n[\s\S]*1\. "Here's ___\."[\s\S]*7\. "Try it at ___\."[\s\S]*Record on this demo/);
  assert.equal(without.memory.get('standIn.lastSite'), 'www.example.com', 'Record starts from the same site');
  // Planned again the same minute: a demo of its own.
  await without.commands.planDemo();
  const second = path.basename(path.dirname(without.documents.at(-1).file));
  assert.ok(second === `${name}-2` || second > name, second);
});

test('Record on a demo being planned records into it, beside its script', async () => {
  const {commands, tasks, inputs} = fixture();
  const demo = {name: 'example.com-2026-12-13-07-30', folder: '/work space/stand-in/example.com-2026-12-13-07-30',
    script: '/work space/stand-in/example.com-2026-12-13-07-30/example.com-2026-12-13-07-30-script.md', plan: null, video: null, site: 'example.com'};
  await commands.record({kind: 'demo', demo});
  assert.deepEqual(tasks[0].execution.args.slice(1), ['https://example.com/', '--demo', demo.name]);
  assert.equal(tasks[0].execution.options.env.STAND_IN_FOLDER, '/work space');
  assert.match(inputs[0].title, /^Record example\.com$/);
  // Once it has a recording, Record starts a new demo as usual.
  await commands.record({kind: 'demo', demo: {...demo, plan: `${demo.folder}/x-plan.json`}});
  assert.deepEqual(tasks[1].execution.args.slice(1), ['https://example.com/']);
});

test('Ask Copilot on a script that doesn\'t match its plan asks to bring them together', async () => {
  const {commands, commandsRun} = fixture({});
  await commands.askCopilot({kind: 'script', path: '/s/d/d-script.md', planPath: '/s/d/d-plan.json', ask: 'script', newer: 'script'});
  const [, options] = commandsRun.find(([command]) => command === 'workbench.action.chat.open');
  assert.match(options.query, /^\/stand-in The script and plan of .*d-plan\.json.* don't match\. I changed the script last/);
  const menu = require('../package.json').contributes.menus['view/item/context']
    .find(m => m.command === 'standIn.askCopilot' && m.when.includes("viewItem == 'script differs'"));
  assert.ok(menu && /standIn\.copilot/.test(menu.when), 'shown only with Copilot');
});

test('Open Script shows a demo\'s script as a page to read, in a tab of its own', async () => {
  const opened = fixture({});
  await opened.commands.openScript({kind: 'script', path: '/s/demo/demo-script.md'});
  const [command, uri, editor, options] = opened.commandsRun.find(([c]) => c === 'vscode.openWith');
  assert.deepEqual([command, uri, editor, options], ['vscode.openWith', {file: '/s/demo/demo-script.md'}, 'vscode.markdown.preview.editor', {preview: false, preserveFocus: true}]);
  // If the preview can't open, the file itself does.
  const plain = fixture({failCommands: ['vscode.openWith', 'markdown.showPreview']});
  await plain.commands.openScript({kind: 'script', path: '/s/demo/demo-script.md'});
  assert.equal(plain.commandsRun.at(-1)[0], 'vscode.open');
});

test('without Copilot, Stand-in offers only what works: Settings, and adding a caption by hand', async () => {
  const {copilotInstalled, addExampleCaption} = require('../extension.cjs');
  assert.equal(copilotInstalled({extensions: {getExtension: id => id === 'GitHub.copilot-chat' ? {} : undefined}}), true);
  assert.equal(copilotInstalled({extensions: {getExtension: () => undefined}}), false);
  // The sidebar's Copilot button and welcome hint only show with Copilot.
  const pkg = require('../package.json');
  assert.ok(pkg.contributes.menus['view/item/context'].filter(m => m.command === 'standIn.askCopilot').every(m => /standIn\.copilot/.test(m.when)));
  const welcome = pkg.contributes.viewsWelcome;
  assert.match(welcome.find(w => w.when === 'standIn.copilot').contents, /Copilot can help you plan it/);
  assert.doesNotMatch(welcome.find(w => w.when === '!standIn.copilot').contents, /Copilot/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stand-in-no-copilot-'));
  const name = 'example.com-2025-12-08-10-00', folder = path.join(dir, 'stand-in', name);
  fs.mkdirSync(folder, {recursive: true});
  const planPath = path.join(folder, `${name}-plan.json`);
  const text = JSON.stringify({url: 'https://example.com/', steps: [{action: 'click', target: {text: 'Go'}}]}, null, 2);
  fs.writeFileSync(planPath, text);
  // An editor for the plan, as VS Code would open it.
  let content = text, selection = null;
  const positionAt = offset => ({offset});
  const editor = {
    document: {getText: () => content, positionAt},
    edit: async change => { change({insert: (at, more) => { content = content.slice(0, at.offset) + more + content.slice(at.offset); }}); return true; },
    set selection(value) { selection = value; }, get selection() { return selection; },
  };
  const messages = [], opened = [];
  const fake = {
    workspace: {workspaceFolders: [], textDocuments: []},
    window: {
      showInformationMessage: async (message, ...items) => { messages.push({message, items}); return items[0]; },
      showTextDocument: async () => editor,
    },
    commands: {executeCommand: async () => {}},
    Uri: {file: value => ({fsPath: value})},
    Selection: class { constructor(a, b) { this.start = a.offset; this.end = b.offset; } },
  };
  const commands = createCommands(fake, '/ext', {videosFolder: () => dir, copilot: () => false,
    settingsPanel: () => ({open: target => opened.push(target)})});
  await commands.addCaptions({planPath});
  assert.equal(messages[0].message, 'This demo has no captions yet. Add caption steps to its plan, save it, then choose Add Captions again.');
  assert.deepEqual(messages[0].items, ['Add a Caption']);
  // "Add a Caption": the plan opens with an example caption first, its text selected to type over.
  const steps = JSON.parse(content).steps;
  assert.deepEqual(steps[0], {action: 'caption', text: 'Say what this step shows'});
  assert.equal(steps.length, 2);
  assert.equal(content.slice(selection.start, selection.end), 'Say what this step shows');
  assert.match(content, /\n {4}\{"action": "caption", "text": "Say what this step shows"\},\n {4}\{/);
  assert.equal(fs.readFileSync(planPath, 'utf8'), text, 'nothing saved until you save');
  // No effects yet: Settings is offered instead of Copilot.
  await commands.reRecord({planPath});
  assert.deepEqual(messages[1].items, ['Open Settings', 'Edit Plan', 'Re-record Anyway']);
  assert.deepEqual(opened, [{kind: 'demo', plan: planPath, label: 'example.com Demo, Dec 8, 2025 10:00'}]);
  // A plan written on one line still gets its example caption.
  content = '{"url": "https://example.com/", "steps": [{"action": "click", "target": {"text": "Go"}}]}';
  await addExampleCaption(fake, planPath);
  assert.deepEqual(JSON.parse(content).steps[0], {action: 'caption', text: 'Say what this step shows'});
});
