'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {createSidebar, describeDemo, readDemos, statusFile, HOME} = require('./sidebar.cjs');
const {createSettingsPanel} = require('./settings.cjs');

const NODE_DOWNLOAD = 'https://nodejs.org/en/download';
const MIN_NODE = 22;

// Returns null when a supported Node.js is on the PATH, otherwise a message for the person.
function checkNode() {
  const result = spawnSync('node', ['--version'], {encoding: 'utf8', timeout: 5000, shell: process.platform === 'win32'});
  const match = /v(\d+)\./.exec(result.stdout ?? '');
  if (result.error || !match)
    return `Stand-in needs Node.js ${MIN_NODE} or newer, and VS Code could not find it. Install it, then fully quit and reopen VS Code.`;
  if (Number(match[1]) < MIN_NODE)
    return `Stand-in needs Node.js ${MIN_NODE} or newer, but VS Code found ${result.stdout.trim()}. Install a newer version, then fully quit and reopen VS Code.`;
  return null;
}

// How to run the recorder. VS Code runs on Node itself; when that Node is new enough, use it, so there is
// nothing to install. Otherwise fall back to `node` on the PATH.
function recorderRuntime({versions = process.versions, execPath = process.execPath, nodeCheck = checkNode} = {}) {
  if (Number(String(versions.node).split('.')[0]) >= MIN_NODE)
    return {command: execPath, env: versions.electron ? {ELECTRON_RUN_AS_NODE: '1'} : {}};
  const problem = nodeCheck();
  return problem ? {problem} : {command: 'node', env: {}};
}

// Where videos go when VS Code has no folder open: the usual place for videos, so nothing needs asking.
// With no folder open, demos go in Movies/stand-in (Videos/stand-in on Windows and Linux).
function defaultFolder() {
  return path.join(os.homedir(), process.platform === 'darwin' ? 'Movies' : 'Videos');
}

// A demo's plan open in the editor: a JSON file with a URL and steps.
function isPlan(document) {
  if (document?.uri?.scheme !== 'file' || !document.uri.fsPath.toLowerCase().endsWith('.json')) return false;
  try { const plan = JSON.parse(document.getText()); return typeof plan?.url === 'string' && Array.isArray(plan.steps); }
  catch { return false; }
}

// Plays a video in a VS Code tab, with VS Code's own video player; if that player isn't available, in the
// computer's video player instead.
async function playInEditor(vscode, file) {
  const uri = vscode.Uri.file(file);
  try { await vscode.commands.executeCommand('vscode.openWith', uri, 'vscode.videoPreview', {preview: false, preserveFocus: true}); }
  catch { await vscode.env.openExternal(uri); }
}

const HELP_URL = 'https://github.com/beekmarks/stand-in#how-it-works';

// Whether GitHub Copilot is installed. Without it, Stand-in doesn't offer what only Copilot can do. (A VS
// Code without the extensions API, as in tests, is taken to have it.)
function copilotInstalled(vscode) {
  const find = vscode.extensions?.getExtension?.bind(vscode.extensions);
  return find ? !!(find('GitHub.copilot-chat') ?? find('GitHub.copilot')) : true;
}

// Adding a caption by hand: the plan opens with an example caption before its first step, its text
// selected, ready to type over. Nothing is saved until you save.
const EXAMPLE_CAPTION = 'Say what this step shows';
async function addExampleCaption(vscode, planPath) {
  const editor = await openPlanBeside(vscode, planPath);
  const document = editor?.document;
  const text = document?.getText() ?? '';
  const steps = /"steps"\s*:\s*\[([ \t]*\r?\n([ \t]*))?/.exec(text);
  if (!editor || !steps) return editor;
  const indent = steps[2] ?? '    ';
  const line = `{"action": "caption", "text": "${EXAMPLE_CAPTION}"},`;
  const at = steps.index + steps[0].length;
  const insert = steps[1] ? `${line}\n${indent}` : `\n${indent}${line}`;
  await editor.edit(edit => edit.insert(document.positionAt(at), insert));
  const start = text.length && document.getText().indexOf(EXAMPLE_CAPTION, at);
  if (start > 0 && vscode.Selection) {
    editor.selection = new vscode.Selection(document.positionAt(start), document.positionAt(start + EXAMPLE_CAPTION.length));
    editor.revealRange?.(editor.selection);
  }
  return editor;
}

// Opens a demo's plan for editing beside its video, so you can see what you're changing.
async function openPlanBeside(vscode, planPath) {
  const demo = readDemos(path.dirname(path.dirname(planPath))).find(d => d.folder === path.dirname(planPath));
  const video = demo?.video?.exists ? demo.video : null;
  const [left, right] = [vscode.ViewColumn?.One ?? 1, vscode.ViewColumn?.Two ?? 2];
  if (video) {
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(video.file), 'vscode.videoPreview',
      {viewColumn: left, preview: false, preserveFocus: true}).catch(() => {});
  }
  return vscode.window.showTextDocument(vscode.Uri.file(planPath), {preview: false, ...(video ? {viewColumn: right} : {})});
}

// The terminal with a Stand-in job's technical details. It stays out of the way unless asked for, or
// something goes wrong.
async function showDetails(vscode, name) {
  const terminal = (vscode.window.terminals ?? []).filter(t => String(t.name ?? '').includes(name)).at(-1);
  if (terminal) terminal.show();
  else await vscode.commands.executeCommand('workbench.action.terminal.focus').catch?.(() => {});
}

// What a plan has that Add Captions and Re-record with Effects would use.
const EFFECT_SETTINGS = ['pace', 'pauseAfter', 'cursor', 'cursorColor', 'cursorSize', 'clickEffect', 'accent', 'zoom'];
function planContents(plan) {
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  return {
    captions: steps.some(step => step?.action === 'caption' && step.text),
    // A start or end set for the demo (in the Settings panel, say): Add Captions applies them too.
    timing: plan?.leadInMs !== undefined || plan?.tailMs !== undefined,
    effects: EFFECT_SETTINGS.some(key => plan?.[key] !== undefined) ||
      steps.some(step => step?.action === 'highlight' || step?.pauseAfter !== undefined),
  };
}

// A demo's name in its video's file name, as the recorder makes it: "Product Tour!" → product-tour.
const slug = text => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
const DATED = /^(.+?)-\d{4}-\d\d-\d\d-\d\d-\d\d/;
// Names a demo: the plan's "title", and its video renamed to match (example.net-product-tour.mp4). An empty
// name takes it off.
function renameDemo(planPath, title) {
  const folder = path.dirname(planPath), name = path.basename(folder);
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const next = {};
  for (const [key, value] of Object.entries(plan)) {
    if (key === 'title') continue;
    next[key] = value;
    if (key === '$schema' && title) next.title = title;
  }
  fs.writeFileSync(planPath, JSON.stringify(title && !('title' in next) ? {title, ...next} : next, null, 2) + '\n');
  const stateFile = path.join(folder, '.video.json');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) ?? {}; } catch {}
  const current = path.join(folder, typeof state.file === 'string' ? path.basename(state.file) : `${name}.mp4`);
  const named = slug(title);
  // As the recorder names it: a folder named by hand, with no date, gives just the name.
  const site = DATED.exec(name)?.[1];
  const video = path.join(folder, `${!named ? name : site ? `${site}-${named}` : named}.mp4`);
  if (!fs.existsSync(current)) return null;
  if (current !== video) {
    if (fs.existsSync(video)) throw new Error(`there is already a video called ${path.basename(video)} in this demo`);
    fs.renameSync(current, video);
    try { fs.renameSync(`${current}.making`, `${video}.making`); } catch {}
  }
  fs.writeFileSync(stateFile, JSON.stringify({...state, file: path.basename(video)}) + '\n');
  return video;
}
// What the demo's video has now ({captions: true}), from what Stand-in last made.
function videoState(planPath) {
  try { return JSON.parse(fs.readFileSync(path.join(path.dirname(planPath), '.video.json'), 'utf8')) ?? {}; } catch { return {}; }
}

// People type "wikipedia.org"; add https:// for them. Returns null when it isn't a usable website address.
function websiteAddress(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  try {
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(text);
    const parsed = new URL(hasScheme ? text : `${local ? 'http' : 'https'}://${text}`);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    // Without a scheme, "hello" is more likely a typo than a server name.
    if (!hasScheme && !parsed.hostname.includes('.') && parsed.hostname !== 'localhost') return null;
    return parsed.href;
  } catch { return null; }
}

// The commands, and `homes`: the stand-in/ folders the sidebar lists.
// `busy(folder)`: whether Stand-in is working on that demo now; `selected()`: what's selected in the sidebar.
function createCommands(vscode, extensionPath, {runtime = () => recorderRuntime(), memory, workspaceMemory,
  videosFolder = defaultFolder, busy = () => false, selected = () => [], refresh = () => {}, reveal = async () => {},
  settingsPanel = null, copilot = () => copilotInstalled(vscode)} = {}) {
  const recorder = path.join(extensionPath, 'tools', 'recorder', 'record.mjs');
  const remember = (store, key, value) => store?.update(key, value);

  // Where recordings go, without asking when it's clear: the open folder, or the usual videos folder.
  // With several folders open, ask once per workspace and remember.
  async function outputFolder() {
    const local = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file');
    if (local.length === 1) return local[0].uri.fsPath;
    if (local.length > 1) {
      const chosen = workspaceMemory?.get('standIn.folder');
      if (local.some(folder => folder.uri.fsPath === chosen)) return chosen;
      const selected = await vscode.window.showQuickPick(local.map(folder => ({
        label: folder.name, description: folder.uri.fsPath, folder,
      })), {placeHolder: 'Choose where to save your recordings (Stand-in remembers this)'});
      if (selected) await remember(workspaceMemory, 'standIn.folder', selected.folder.uri.fsPath);
      return selected?.folder.uri.fsPath;
    }
    const folder = videosFolder();
    fs.mkdirSync(folder, {recursive: true});
    return folder;
  }

  async function runtimeReady() {
    const chosen = runtime();
    if (!chosen.problem) return chosen;
    const choice = await vscode.window.showErrorMessage(chosen.problem, 'Download Node.js');
    if (choice === 'Download Node.js') await vscode.env.openExternal(vscode.Uri.parse(NODE_DOWNLOAD));
    return null;
  }

  // When the recorder finishes, it writes what it saved to a small file; offer to open the video from there.
  async function announce(resultFile, {name, exitCode} = {}) {
    let result;
    try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')); } catch {
      // It ended without saying how: unless it was stopped (Stop, or Ctrl+C), something went wrong, so
      // show what it printed.
      if (exitCode && exitCode !== 130 && exitCode !== 143) {
        await showDetails(vscode, name);
        await vscode.window.showErrorMessage('Stand-in stopped before it finished. The details are in the terminal.');
      }
      return;
    }
    finally { fs.rm(resultFile, {force: true}, () => {}); }
    const open = async (choice) => {
      if (choice === 'Open in Video Player') await vscode.env.openExternal(vscode.Uri.file(result.video));
      else if (choice === 'Show in Folder') await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(result.video));
      else if (choice === 'Open Plan') await openPlanBeside(vscode, result.plan);
      else if (choice === 'Show Details') await showDetails(vscode, name);
      else if (choice === 'Improve with Copilot') await askCopilot(result.plan, 'notes', notes.map(note => note.text));
      else if (choice === 'Keep As Is') {
        // The person has the final say: these notes aren't given again for this demo.
        try {
          keepAsIs(result.plan, notes.map(note => note.id));
          await vscode.window.showInformationMessage(notes.length === 1 ? "Got it. Stand-in won't mention that again for this demo."
            : "Got it. Stand-in won't mention those again for this demo.");
        } catch (error) {
          await vscode.window.showErrorMessage(`Couldn't save that to the plan: ${error.message}`);
        }
      }
    };
    // Editor's notes: what might make the video better (the recorder writes them; all of them are in the
    // terminal). The first shows in the message; the person decides what to do with them.
    const notes = (Array.isArray(result.notes) ? result.notes : [])
      .filter(note => typeof note?.text === 'string' && typeof note?.id === 'string');
    // The new (or updated) video opens in a VS Code tab, ready to watch, and is selected in the sidebar.
    if (result.video && result.ok) {
      await playInEditor(vscode, result.video).catch(() => {});
      await reveal(result.video).catch(() => {});
    }
    if (result.ok && result.video) {
      // The full path, so it's clear where the video is.
      const done = `${name === 'Record website' ? 'Your video is ready' : 'Your video is updated'}: ${result.video}`;
      const choice = notes.length
        ? await vscode.window.showInformationMessage(`${done}. Editor's note: ${notes[0].text}` +
          (notes.length > 1 ? ` (${notes.length - 1} more in the details.)` : ''),
          ...(copilot() && result.plan ? ['Improve with Copilot'] : []), ...(result.plan ? ['Keep As Is'] : []),
          ...(notes.length > 1 ? ['Show Details'] : []), ...(result.plan ? ['Open Plan'] : []))
        : await vscode.window.showInformationMessage(done, 'Show in Folder', ...(result.plan ? ['Open Plan'] : []), 'Open in Video Player');
      return open(choice);
    }
    if (result.video) {
      // A re-recording that didn't finish leaves the demo's video as it was.
      await showDetails(vscode, name);
      // Something that didn't appear in time: most often the connection.
      const slow = /within \d+ seconds|loaded more slowly/.test(String(result.error ?? ''));
      const choice = await vscode.window.showErrorMessage(
        `The re-recording didn't finish, so your video wasn't changed. ${String(result.error ?? '').split('\n')[0]}` +
        (slow ? ' If your connection is slow or your Wi-Fi weak, try again on a faster one.' : ''),
        ...(result.plan ? ['Open Plan'] : []), 'Show Details');
      return open(choice);
    }
    if (result.error) {
      // Something went wrong: the terminal opens by itself, so the reason is never hidden.
      const fix = result.link ? (/google\.com\/chrome/.test(result.link) ? 'Get Chrome' : 'Open Link') : null;
      if (!fix) await showDetails(vscode, name);
      const choice = await vscode.window.showErrorMessage(`Stand-in: ${String(result.error).split('\n')[0]}` +
        (fix ? '' : ' The details are in the terminal.'), ...(fix ? [fix] : []));
      if (choice && result.link) await vscode.env.openExternal(vscode.Uri.parse(result.link));
    }
  }

  // `folder` is where the video and plan are saved. With no folder open in VS Code, a task must start in the
  // home folder (VS Code refuses any other), so the recorder is told the folder separately and moves there.
  async function run(args, folder, name, {command, env}) {
    const id = crypto.randomUUID();
    const definition = {type: 'stand-in', action: name, run: id};
    const resultFile = path.join(os.tmpdir(), `stand-in-result-${id}.json`);
    const cwd = vscode.workspace.workspaceFolders?.length ? folder : os.homedir();
    const task = new vscode.Task(definition, vscode.TaskScope.Global, name, 'Stand-in',
      new vscode.ProcessExecution(command, [recorder, ...args],
        {cwd, env: {...env, STAND_IN_FOLDER: folder, STAND_IN_RESULT: resultFile, STAND_IN_STATUS: statusFile(id)}}));
    // The terminal stays hidden: the Stand-in sidebar shows what's happening. It opens if something goes
    // wrong, or with Show Details.
    task.presentationOptions = {reveal: vscode.TaskRevealKind.Never, focus: false, panel: vscode.TaskPanelKind.Dedicated,
      clear: true, showReuseMessage: false};
    const listener = vscode.tasks.onDidEndTaskProcess?.(event => {
      if (event.execution?.task?.definition?.run !== id) return;
      listener.dispose();
      announce(resultFile, {name, exitCode: event.exitCode}).catch(error => vscode.window.showErrorMessage(`Stand-in: ${error.message}`));
    });
    // The Stand-in sidebar comes into view, so its status line can be seen.
    await vscode.commands.executeCommand('workbench.view.extension.standIn').catch?.(() => {});
    try { await vscode.tasks.executeTask(task); }
    catch (error) { listener?.dispose(); throw error; }
  }

  // A plan chosen in the sidebar, or the one open in the editor, is used straight away (saved first);
  // otherwise choose one.
  async function withPlan(action, name, openLabel, chosenPlan, ready = async () => true) {
    const open = chosenPlan ? vscode.workspace.textDocuments?.find(d => d.uri?.fsPath === chosenPlan)
      : vscode.window.activeTextEditor?.document;
    let planPath = chosenPlan ?? (isPlan(open) ? open.uri.fsPath : null);
    if (!planPath) {
      const selected = await vscode.window.showOpenDialog({
        canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
        filters: {'Demo plans': ['json']}, openLabel,
        ...(open?.uri?.scheme === 'file' && open.uri.fsPath.endsWith('.json') ? {defaultUri: open.uri} : {}),
      });
      planPath = selected?.[0]?.fsPath;
    }
    if (!planPath) return;
    if (open && isPlan(open) && open.isDirty) await open.save();
    if (!(await ready(planPath))) return;
    const chosen = await runtimeReady();
    if (!chosen) return;
    // Run in the folder that holds the plan's stand-in/ folder (stand-in/<demo>/<demo>-plan.json); a plan
    // from anywhere else (the example, say) is re-recorded into the usual stand-in/ folder.
    const demoFolder = path.dirname(planPath);
    const inStandIn = path.basename(planPath) === `${path.basename(demoFolder)}-plan.json` &&
      path.basename(path.dirname(demoFolder)).toLowerCase() === 'stand-in';
    const cwd = inStandIn ? path.dirname(path.dirname(demoFolder)) : await outputFolder();
    if (!cwd) return;
    await run([action, planPath], cwd, name, chosen);
  }

  // The website to record or plan, starting from the last one used.
  async function askAddress(title, prompt) {
    const last = memory?.get('standIn.lastSite');
    const typed = await vscode.window.showInputBox({
      title, prompt, placeHolder: 'example.com', ...(last ? {value: last} : {}), ignoreFocusOut: true,
      validateInput(value) {
        return websiteAddress(value) ? null
          : 'Enter a website address, such as example.com or https://example.com, without a user name or password in it.';
      },
    });
    const url = websiteAddress(typed);
    if (url) await remember(memory, 'standIn.lastSite', typed.trim());
    return url;
  }

  const commands = {
    // On a demo being planned (it has a script, nothing recorded yet), Record records into that demo, so its
    // story and its video stay together. Otherwise it starts a new demo.
    async record(item) {
      const planned = item?.kind === 'demo' && item.demo?.script && !item.demo.plan && !item.demo.video ? item.demo : null;
      const url = await askAddress(planned ? `Record ${planned.title || planned.site}` : 'Record a website',
        `Enter the website address${planned ? ' the script starts on' : ''}. Chrome opens it; press Shift twice, quickly, in the page to start and stop.`);
      if (!url) return;
      const chosen = await runtimeReady();
      if (!chosen) return;
      const cwd = planned ? path.dirname(path.dirname(planned.folder)) : await outputFolder();
      if (!cwd) return;
      await run(planned ? [url, '--demo', planned.name] : [url], cwd, 'Record website', chosen);
    },
    // From the sidebar these get the demo (or its plan) they were chosen on. When the plan has nothing for
    // them to add yet, they say how to add it (with Copilot, or by editing the plan) instead.
    async addCaptions(item) {
      await withPlan('captions', 'Add captions', 'Choose the plan of the demo to add captions to', planOf(item), async plan => {
        const contents = readPlan(plan);
        // No captions in the plan but some on the video: they were taken out, so Add Captions takes them off.
        if (!contents || contents.captions || contents.timing || videoState(plan).captions) return true;
        const choice = copilot() ? await vscode.window.showInformationMessage(
          'This demo has no captions yet. Ask Copilot to write them, or add caption steps to the plan yourself, then choose Add Captions again.',
          'Ask Copilot', 'Edit Plan')
          : await vscode.window.showInformationMessage(
            'This demo has no captions yet. Add caption steps to its plan, save it, then choose Add Captions again.', 'Add a Caption');
        await nextStep(choice, plan, 'captions');
        return false;
      });
    },
    async reRecord(item) {
      await withPlan('effects', 'Re-record with effects', 'Choose the plan of the demo to re-record', planOf(item), async plan => {
        const contents = readPlan(plan);
        // From the Settings panel, the change is what's being re-recorded.
        if (item?.fromSettings || !contents || contents.effects) return true;
        const choice = copilot() ? await vscode.window.showInformationMessage(
          'This demo has no effects yet, such as highlights, a slower pace or a different cursor. Ask Copilot to add them, or ' +
          'edit the plan yourself. If the website has changed, re-record it as it is.',
          'Ask Copilot', 'Edit Plan', 'Re-record Anyway')
          : await vscode.window.showInformationMessage(
            'This demo has no effects yet, such as a slower pace or a different cursor. Choose them in Settings, or add highlights ' +
            'to the plan. If the website has changed, re-record it as it is.',
            'Open Settings', 'Edit Plan', 'Re-record Anyway');
        if (choice === 'Re-record Anyway') return true;
        await nextStep(choice, plan, 'effects');
        return false;
      });
    },
    async askCopilot(item) {
      if (item?.ask === 'script') return askCopilot(planOf(item), 'script', [item.newer === 'script' ? 'script' : 'plan']);
      await askCopilot(planOf(item), item?.ask === 'captions' ? 'captions' : 'change');
    },
    // Starting from zero: with Copilot, a conversation from idea to video; without it, a script to fill in.
    async planDemo() {
      if (copilot()) {
        const query = '/stand-in Help me plan a demo from scratch. The websites to use: ';
        try { return await vscode.commands.executeCommand('workbench.action.chat.open', {query, isPartialQuery: true, mode: 'agent'}); }
        catch {}
      }
      // Without Copilot, the script to fill in is the first file of a new demo, listed in the sidebar; Record
      // on that demo then records into it.
      const url = await askAddress('Plan a demo', 'Enter the website the demo starts on. Stand-in starts its script for you to fill in.');
      if (!url) return;
      const cwd = await outputFolder();
      if (!cwd) return;
      const home = path.join(cwd, HOME);
      const base = `${new URL(url).hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]+/gi, '-') || 'website'}-${stamp()}`;
      let name = base;
      for (let n = 2; fs.existsSync(path.join(home, name)); n++) name = `${base}-${n}`;
      const script = path.join(home, name, `${name}-script.md`);
      fs.mkdirSync(path.dirname(script), {recursive: true});
      fs.writeFileSync(script, DEMO_SCRIPT);
      refresh();
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(script)), {preview: false});
    },
    // The Settings panel: for the demo it was chosen on, or (from the top of the sidebar) the next demo.
    async settings(item) {
      const panel = settingsPanel?.();
      if (!panel) return;
      const plan = planOf(item);
      if (plan) {
        const {site, when} = describeDemo(plan);
        let title = '';
        try { title = String(JSON.parse(fs.readFileSync(plan, 'utf8')).title ?? '').trim(); } catch {}
        return panel.open({kind: 'demo', plan, label: title ? `"${title}" Demo` : `${site} Demo${when ? `, ${when}` : ''}`});
      }
      const folder = await outputFolder();
      if (!folder) return;
      panel.open({kind: 'next', home: path.join(folder, HOME)});
    },
    // Gives a demo a name of your own, shown in the sidebar and used for its video's file name.
    async rename(item) {
      const plan = planOf(item);
      if (!plan) return;
      if (busy(path.dirname(plan)) || item?.demo?.video?.making) {
        await vscode.window.showWarningMessage('Stand-in is still working on this demo. Wait for it to finish, then rename it.');
        return;
      }
      const {site, when} = describeDemo(plan);
      const open = vscode.workspace.textDocuments?.find(d => d.uri?.fsPath === plan);
      if (open?.isDirty) await open.save();
      let current = '';
      try { current = JSON.parse(fs.readFileSync(plan, 'utf8')).title ?? ''; } catch {}
      const typed = await vscode.window.showInputBox({
        title: `Name the ${site} demo${when ? ` from ${when}` : ''}`,
        prompt: `Shown in the sidebar; the video is named after it too (${site}-<name>.mp4). Leave it empty to take the name off.`,
        placeHolder: 'product tour', value: current, ignoreFocusOut: true,
        validateInput: value => !value.trim() || slug(value) ? null : 'Use letters or numbers in the name.',
      });
      if (typed === undefined) return;
      const video = renameDemo(plan, typed.trim());
      refresh();
      if (video) await reveal(video).catch(() => {});
    },
    async openVideo(item) { if (item?.path) await playInEditor(vscode, item.path); },
    async openInPlayer(item) { if (item?.path) await vscode.env.openExternal(vscode.Uri.file(item.path)); },
    async showInFolder(item) {
      const target = item?.path ?? homes().find(home => fs.existsSync(home));
      if (target) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(target));
      else vscode.window.showInformationMessage('Stand-in: there are no demos yet. Record one first.');
    },
    async stop(item) { item?.execution?.terminate(); },
    async showDetails(item) { await showDetails(vscode, item?.execution?.task?.name ?? ''); },
    async openPlan(item) { const plan = planOf(item); if (plan) await openPlanBeside(vscode, plan); },
    async openScript(item) { if (item?.path) await showScript(vscode, item.path); },
    // The sidebar's ? button: the short "How it works" in the README.
    async help() { await vscode.env.openExternal(vscode.Uri.parse(HELP_URL)); },
    // Moves demos to the Trash (the Recycle Bin on Windows), after asking. From the
    // sidebar's menu it gets the item and everything selected; from the Delete key, nothing, so it uses
    // the selection.
    async trash(item, selection) {
      let items = (selection?.length ? selection : item ? [item] : selected() ?? [])
        .filter(i => i?.kind === 'demo' && i.demo);
      if (!items.length) return;
      const working = items.filter(i => busy(i.demo.folder) || i.demo.video?.making);
      if (working.length) {
        await vscode.window.showWarningMessage('Stand-in is still working on this demo. Wait for it to finish, or stop it, then try again.');
        return;
      }
      const describe = i => `the ${i.demo.title ? `"${i.demo.title}" (${i.demo.site})` : i.demo.site} demo${i.demo.when ? ` from ${i.demo.when}` : ''}`;
      const contents = i => [i.demo.video?.exists && 'its video', i.demo.plan && 'its plan'].filter(Boolean).join(' and ') || 'its folder';
      const bin = process.platform === 'win32' ? 'Recycle Bin' : 'Trash';
      const message = items.length === 1 ? `Move ${describe(items[0])} to the ${bin}?` : `Move these ${items.length} items to the ${bin}?`;
      const detail = [
        items.length === 1 ? `This includes ${contents(items[0])}.` : '',
        items.length > 1 ? items.map(i => `• ${describe(i).replace(/^the/, 'The')}, with ${contents(i)}`).join('\n') : '',
        `You can put it back from the ${bin}.`,
      ].filter(Boolean).join('\n\n');
      const choice = await vscode.window.showWarningMessage(message, {modal: true, detail}, `Move to ${bin}`);
      if (choice !== `Move to ${bin}`) return;
      const failed = [];
      for (const i of items) {
        const target = i.demo.folder;
        try { await vscode.workspace.fs.delete(vscode.Uri.file(target), {recursive: true, useTrash: true}); }
        catch (error) { failed.push(`${path.basename(target)}: ${error.message}`); }
      }
      refresh();
      if (failed.length) await vscode.window.showErrorMessage(`Stand-in couldn't move ${failed.length === 1 ? 'this' : 'these'} to the ${bin}, so ${failed.length === 1 ? 'it was' : 'they were'} not deleted: ${failed.join('; ')}`);
    },
  };
  return Object.assign(commands, {homes});

  // The plan as saved, or as open (and maybe unsaved) in the editor; null when it can't be read.
  function readPlan(planPath) {
    const open = vscode.workspace.textDocuments?.find(d => d.uri?.fsPath === planPath);
    try { return planContents(JSON.parse(open ? open.getText() : fs.readFileSync(planPath, 'utf8'))); } catch { return null; }
  }
  async function nextStep(choice, planPath, kind) {
    if (choice === 'Ask Copilot') await askCopilot(planPath, kind);
    else if (choice === 'Edit Plan') await openPlanBeside(vscode, planPath);
    else if (choice === 'Add a Caption') await addExampleCaption(vscode, planPath);
    else if (choice === 'Open Settings') await commands.settings({planPath});
  }
  // Opens Copilot Chat with a request about this demo typed in, ready to change and send.
  async function askCopilot(planPath, kind, notes) {
    const query = copilotRequest(planPath, kind, file => {
      const local = (vscode.workspace.workspaceFolders ?? []).find(f => file.startsWith(f.uri.fsPath + path.sep));
      return local ? path.relative(local.uri.fsPath, file).split(path.sep).join('/') : file;
    }, notes);
    // Agent mode, so Copilot can edit the plan and run Stand-in; typed in but not sent, to finish first.
    try { await vscode.commands.executeCommand('workbench.action.chat.open', {query, isPartialQuery: true, mode: 'agent'}); }
    catch {
      await vscode.env.clipboard?.writeText(query);
      await vscode.window.showInformationMessage(`Copilot Chat isn't available. This request is copied, ready to paste: ${query}`);
    }
  }

  // The stand-in/ folders the sidebar shows: in each folder open in VS Code, and in Movies (Videos).
  function homes() {
    const local = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file');
    return [...local.map(folder => path.join(folder.uri.fsPath, HOME)), path.join(videosFolder(), HOME)];
  }
}

// The request typed into Copilot Chat for a demo. It starts with /stand-in, so Copilot uses the Stand-in
// skill, and names the demo's plan, so it works on the right demo; then what to do, with an example to
// change.
// A demo's script, <demo>-script.md, shown as a page to read, in a tab of its own.
const SCRIPT = /[\\/]([^\\/]+)[\\/]\1-script\.md$/;
async function showScript(vscode, file) {
  const uri = vscode.Uri.file(file);
  try { await vscode.commands.executeCommand('vscode.openWith', uri, 'vscode.markdown.preview.editor', {preview: false, preserveFocus: true}); }
  catch {
    try { await vscode.commands.executeCommand('markdown.showPreview', uri); }
    catch { await vscode.commands.executeCommand('vscode.open', uri, {preview: false, preserveFocus: true}); }
  }
}

// The local time, as demo folders are named: 2026-12-13-07-30.
function stamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}`;
}

// The script Plan a Demo opens without Copilot: the Stand-in Cut, to fill in before recording.
const DEMO_SCRIPT = `# My demo script

Fill this in before you record. It follows the Stand-in Cut: here's the payoff, here's how, here's what's next.

**Who it's for:**
**What they should do after watching:**
**Websites, in order:**

## Captions

One short line each, in quotes, about 42 characters, saying why it matters. Stand-in checks these
against the plan's captions and says in the sidebar when they don't match.

1. "Here's ___." (Open on the payoff: the result, the answer, the new screen.)
2. "Until now, ___." (The problem, in one caption. Delete this line if it's obvious.)
3. "Now you just ___."
4. "Then ___."
5. "Then ___."
6. "And look: ___." (The moment that convinces.)
7. "Try it at ___." (What to do next.)

## Then

- Save this file. It's this demo's script: it stays with the demo, under Script in the Stand-in sidebar.
- Record a short demo of any site that's new to you first, to see how it behaves.
- Then choose Record on this demo in the sidebar, and record it following the captions. Aim for under a minute. To move on to another site, type its address in Chrome's address bar.
- Open the demo's plan and put each caption before the step that shows it, such as {"action": "caption", "text": "Here's ..."}. Then choose Add Captions.
`;

// Keeps a demo as it is: the editor's notes named here aren't given again for it. Saved in the plan, the
// person's own file, where Copilot sees it too.
function keepAsIs(planPath, ids) {
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const kept = [...new Set([...(Array.isArray(plan.keepAsIs) ? plan.keepAsIs : []), ...ids])];
  const next = {};
  for (const [key, value] of Object.entries(plan)) {
    if (key === 'keepAsIs') continue;
    if (key === 'steps') next.keepAsIs = kept;
    next[key] = value;
  }
  if (!('keepAsIs' in next)) next.keepAsIs = kept;
  fs.writeFileSync(planPath, JSON.stringify(next, null, 2) + '\n');
}

function copilotRequest(planPath, kind, shown = file => file, notes = []) {
  const demo = planPath ? describeDemo(planPath) : null;
  let title = '';
  try { title = planPath ? String(JSON.parse(fs.readFileSync(planPath, 'utf8')).title ?? '').trim() : ''; } catch {}
  const which = !demo ? 'my latest demo' : title ? `my "${title}" demo (${demo.site}${demo.when ? `, ${demo.when}` : ''})`
    : `my ${demo.site} demo${demo.when ? ` from ${demo.when}` : ''}`;
  const plan = planPath ? ` (plan: ${shown(planPath)})` : '';
  if (kind === 'captions') return `/stand-in Add captions to ${which}${plan}. Put a short caption before each main step, saying what it shows.`;
  if (kind === 'effects') return `/stand-in Re-record ${which}${plan} with effects: highlight what each caption is about.`;
  // The script and plan tell different stories: the one changed last is most likely what the person meant.
  if (kind === 'script') return `/stand-in The script and plan of ${which}${plan} don't match. ` + (notes[0] === 'script'
    ? "I changed the script last: make the plan's captions match it, then update the video."
    : 'I changed the plan last: make the script match it.');
  if (kind === 'notes') return `/stand-in Improve ${which}${plan}, then update its video. Stand-in's editor's notes on it: ${notes.join(' ')}`;
  return `/stand-in Change ${which}${plan}: `;
}

// A sidebar item's plan: a demo's, or the plan item itself.
const planOf = item => (typeof item?.planPath === 'string' ? item.planPath
  : item?.kind === 'plan' && typeof item.path === 'string' ? item.path
  : item?.kind === 'video' && typeof item.demo?.plan === 'string' ? item.demo.plan : undefined);

function activate(context) {
  const vscode = require('vscode');
  let sidebar, view;
  let settingsPanel;
  const {homes, ...commands} = createCommands(vscode, context.extensionPath,
    {memory: context.globalState, workspaceMemory: context.workspaceState, settingsPanel: () => settingsPanel,
      busy: folder => sidebar?.busy(folder), selected: () => view?.selection, refresh: () => sidebar?.refresh(),
      // A video Stand-in just made: shown and selected in the sidebar, under its demo.
      reveal: async file => { const video = sidebar?.videoItem(file); if (video) await view?.reveal(video, {select: true, focus: false, expand: true}); }});
  // A video made outside Stand-in's own commands (by Copilot, or on the command line): show it in the
  // sidebar and say where it is.
  const announceNew = async (video, {updated} = {}) => {
    await playInEditor(vscode, video.path).catch(() => {});
    try { await view?.reveal(video, {select: true, focus: false, expand: true}); } catch {}
    const demo = video.demo.title ? `"${video.demo.title}"` : video.demo.site;
    const choice = await vscode.window.showInformationMessage(
      `${updated ? `Your ${demo} demo's video was updated` : `New video: your ${demo} demo`}. It's open in VS Code, listed in the Stand-in sidebar, and saved in ${video.path}`,
      'Show in Folder', 'Open in Video Player');
    if (choice === 'Open in Video Player') await vscode.env.openExternal(vscode.Uri.file(video.path));
    else if (choice === 'Show in Folder') await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(video.path));
  };
  sidebar = createSidebar(vscode, {homes, onNewVideo: (video, how) => { announceNew(video, how).catch(() => {}); },
    // A question only the terminal can take: show it.
    onQuestion: execution => { showDetails(vscode, execution?.task?.name ?? '').catch(() => {}); }});
  commands.refresh = async () => sidebar.refresh();
  // The panel's buttons do what the sidebar's do, for the demo the panel shows.
  settingsPanel = createSettingsPanel(vscode, {run: async (action, target) => {
    if (action === 'record') return commands.record();
    if (action === 'captions') return commands.addCaptions({planPath: target.plan, fromSettings: true});
    if (action === 'effects') return commands.reRecord({planPath: target.plan, fromSettings: true});
    if (action === 'askCaptions') return commands.askCopilot({planPath: target.plan, ask: 'captions'});
    if (action === 'addCaption') return addExampleCaption(vscode, target.plan);
  }, copilot: () => copilotInstalled(vscode)});
  // Copilot's buttons and hints show only when it's installed (and appear once it is).
  const showCopilot = () => vscode.commands.executeCommand('setContext', 'standIn.copilot', copilotInstalled(vscode));
  showCopilot();
  if (vscode.extensions?.onDidChange) context.subscriptions.push(vscode.extensions.onDidChange(showCopilot));
  context.subscriptions.push(settingsPanel);
  for (const [name, handler] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(`standIn.${name}`, async (...args) => {
      try { await handler(...args); }
      catch (error) { vscode.window.showErrorMessage(`Stand-in: ${error.message}`); }
    }));
  }
  view = vscode.window.createTreeView('standIn.demos', {treeDataProvider: sidebar.provider, canSelectMany: true});
  context.subscriptions.push(view, sidebar,
    vscode.tasks.onDidStartTask(event => sidebar.started(event.execution)),
    vscode.tasks.onDidEndTask(event => sidebar.ended(event.execution)));
  // Keep the list up to date as demos are made, renamed or deleted, in Finder too.
  const scriptTimers = new Map();
  const scriptWritten = uri => {
    if (!SCRIPT.test(uri?.fsPath ?? '')) return;
    clearTimeout(scriptTimers.get(uri.fsPath));
    scriptTimers.set(uri.fsPath, setTimeout(() => {
      scriptTimers.delete(uri.fsPath);
      // A script the person is writing themselves, open in an editor, already shows what changed.
      if ((vscode.window.visibleTextEditors ?? []).some(editor => editor.document?.uri?.fsPath === uri.fsPath)) return;
      showScript(vscode, uri.fsPath).catch(() => {});
    }, 700));
  };
  let watchers = [];
  const watch = () => {
    for (const watcher of watchers) watcher.dispose();
    watchers = homes().map(home => {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(path.dirname(home)), `${HOME}/**`));
      watcher.onDidCreate(sidebar.refresh); watcher.onDidDelete(sidebar.refresh); watcher.onDidChange(sidebar.refresh);
      // A script Copilot writes (or revises) opens for the person to read, so there's always something
      // in front of them to approve. Any way a demo gets a story, it's this one file.
      watcher.onDidCreate(scriptWritten); watcher.onDidChange(scriptWritten);
      return watcher;
    });
    sidebar.refresh();
  };
  watch();
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(watch), {dispose: () => watchers.forEach(w => w.dispose())});
}

module.exports = {activate, addExampleCaption, createCommands, checkNode, copilotInstalled, copilotRequest, defaultFolder, keepAsIs, planContents,
  recorderRuntime, renameDemo, slug, websiteAddress};
