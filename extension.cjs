'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {createSidebar, describeDemo, HOME} = require('./sidebar.cjs');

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

// A replay plan open in the editor: a JSON file with a URL and steps.
function isPlan(document) {
  if (document?.uri?.scheme !== 'file' || !document.uri.fsPath.toLowerCase().endsWith('.json')) return false;
  try { const plan = JSON.parse(document.getText()); return typeof plan?.url === 'string' && Array.isArray(plan.steps); }
  catch { return false; }
}

// The timeline saved beside a recorded video names its plan.
function timelinePlan(document) {
  if (document?.uri?.scheme !== 'file' || !/[.-]timeline\.json$/i.test(document.uri.fsPath)) return null;
  try {
    const timeline = JSON.parse(document.getText());
    return typeof timeline?.plan === 'string' ? path.resolve(path.dirname(document.uri.fsPath), timeline.plan) : null;
  } catch { return null; }
}

// Plays a video in a VS Code tab, with VS Code's own video player; if that player isn't available, in the
// computer's video player instead.
async function playInEditor(vscode, file) {
  const uri = vscode.Uri.file(file);
  try { await vscode.commands.executeCommand('vscode.openWith', uri, 'vscode.videoPreview', {preview: false, preserveFocus: true}); }
  catch { await vscode.env.openExternal(uri); }
}

const HELP_URL = 'https://github.com/beekmarks/stand-in#how-it-works';

// What a plan has that Add Captions and Re-record with Effects would use.
const EFFECT_SETTINGS = ['pace', 'pauseAfter', 'cursor', 'cursorColor', 'cursorSize', 'clickEffect', 'accent', 'zoom'];
function planContents(plan) {
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  return {
    captions: steps.some(step => step?.action === 'caption' && step.text),
    effects: EFFECT_SETTINGS.some(key => plan?.[key] !== undefined) ||
      steps.some(step => step?.action === 'highlight' || step?.pauseAfter !== undefined),
  };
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
  videosFolder = defaultFolder, busy = () => false, selected = () => [], refresh = () => {}, reveal = async () => {}} = {}) {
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
  async function announce(resultFile) {
    let result;
    try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')); } catch { return; }
    finally { fs.rm(resultFile, {force: true}, () => {}); }
    const open = async (choice) => {
      if (choice === 'Open in Video Player') await vscode.env.openExternal(vscode.Uri.file(result.video));
      else if (choice === 'Show in Folder') await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(result.video));
      else if (choice === 'Open Plan') await vscode.window.showTextDocument(vscode.Uri.file(result.plan));
    };
    // The new video opens in a VS Code tab, ready to watch, and is selected in the sidebar.
    if (result.video) {
      await playInEditor(vscode, result.video).catch(() => {});
      await reveal(result.video).catch(() => {});
    }
    if (result.ok && result.video) {
      // The full path, so it's clear where the video went.
      const choice = await vscode.window.showInformationMessage(`Your video is ready: ${result.video}`,
        'Show in Folder', ...(result.plan ? ['Open Plan'] : []), 'Open in Video Player');
      return open(choice);
    }
    if (result.video) {
      const choice = await vscode.window.showWarningMessage(
        `The re-recording stopped early; the video so far is saved in ${result.video}. ${String(result.error ?? '').split('\n')[0]}`,
        'Show in Folder', ...(result.plan ? ['Open Plan'] : []));
      return open(choice);
    }
    if (result.error) {
      const fix = result.link ? (/google\.com\/chrome/.test(result.link) ? 'Get Chrome' : 'Open Link') : null;
      const choice = await vscode.window.showErrorMessage(`Stand-in: ${String(result.error).split('\n')[0]}` +
        (fix ? '' : ' See the terminal for details.'), ...(fix ? [fix] : []));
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
        {cwd, env: {...env, STAND_IN_FOLDER: folder, STAND_IN_RESULT: resultFile}}));
    task.presentationOptions = {reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true};
    const listener = vscode.tasks.onDidEndTaskProcess?.(event => {
      if (event.execution?.task?.definition?.run !== id) return;
      listener.dispose();
      announce(resultFile).catch(error => vscode.window.showErrorMessage(`Stand-in: ${error.message}`));
    });
    try { await vscode.tasks.executeTask(task); }
    catch (error) { listener?.dispose(); throw error; }
  }

  // A plan chosen in the sidebar, or the one open in the editor, is used straight away (saved first);
  // otherwise choose one.
  async function withPlan(action, name, openLabel, chosenPlan, ready = async () => true) {
    const open = chosenPlan ? vscode.workspace.textDocuments?.find(d => d.uri?.fsPath === chosenPlan)
      : vscode.window.activeTextEditor?.document;
    let planPath = chosenPlan ?? (isPlan(open) ? open.uri.fsPath : timelinePlan(open));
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
    // Run in the folder that holds the plan's stand-in/ folder (stand-in/<demo>/<demo>-plan.json), or, for a
    // plan from before stand-in/, the one that holds demos/.
    const demoFolder = path.dirname(planPath);
    const inStandIn = path.basename(planPath) === `${path.basename(demoFolder)}-plan.json` &&
      path.basename(path.dirname(demoFolder)).toLowerCase() === 'stand-in';
    const cwd = inStandIn ? path.dirname(path.dirname(demoFolder))
      : path.basename(demoFolder) === 'demos' ? path.dirname(demoFolder) : await outputFolder();
    if (!cwd) return;
    await run([action, planPath], cwd, name, chosen);
  }

  const commands = {
    async record() {
      const last = memory?.get('standIn.lastSite');
      const typed = await vscode.window.showInputBox({
        title: 'Record a website',
        prompt: 'Enter the website address. Chrome opens it; press Shift twice, quickly, in the page to start and stop.',
        placeHolder: 'example.com',
        ...(last ? {value: last} : {}),
        ignoreFocusOut: true,
        validateInput(value) {
          return websiteAddress(value) ? null
            : 'Enter a website address, such as example.com or https://example.com, without a user name or password in it.';
        },
      });
      const url = websiteAddress(typed);
      if (!url) return;
      await remember(memory, 'standIn.lastSite', typed.trim());
      const chosen = await runtimeReady();
      if (!chosen) return;
      const cwd = await outputFolder();
      if (!cwd) return;
      await run([url], cwd, 'Record website', chosen);
    },
    // From the sidebar these get the demo (or its plan) they were chosen on. When the plan has nothing for
    // them to add yet, they say how to add it (with Copilot, or by editing the plan) instead.
    async addCaptions(item) {
      await withPlan('captions', 'Add captions', 'Choose the plan of the demo to add captions to', planOf(item), async plan => {
        const contents = readPlan(plan);
        if (!contents || contents.captions) return true;
        const choice = await vscode.window.showInformationMessage(
          'This demo has no captions yet. Ask Copilot to write them, or add caption steps to the plan yourself, then choose Add Captions again.',
          'Ask Copilot', 'Edit Plan');
        await nextStep(choice, plan, 'captions');
        return false;
      });
    },
    async reRecord(item) {
      await withPlan('effects', 'Re-record with effects', 'Choose the plan of the demo to re-record', planOf(item), async plan => {
        const contents = readPlan(plan);
        if (!contents || contents.effects) return true;
        const choice = await vscode.window.showInformationMessage(
          'This demo has no effects yet, such as highlights, a slower pace or a different cursor. Ask Copilot to add them, or ' +
          'edit the plan yourself. If the website has changed, re-record it as it is.',
          'Ask Copilot', 'Edit Plan', 'Re-record Anyway');
        if (choice === 'Re-record Anyway') return true;
        await nextStep(choice, plan, 'effects');
        return false;
      });
    },
    async askCopilot(item) { await askCopilot(planOf(item), 'change'); },
    async openVideo(item) { if (item?.path) await playInEditor(vscode, item.path); },
    async openInPlayer(item) { if (item?.path) await vscode.env.openExternal(vscode.Uri.file(item.path)); },
    async showInFolder(item) {
      const target = item?.path ?? homes().find(home => fs.existsSync(home));
      if (target) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(target));
      else vscode.window.showInformationMessage('Stand-in: there are no demos yet. Record one first.');
    },
    async stop(item) { item?.execution?.terminate(); },
    // The sidebar's ? button: the short "How it works" in the README.
    async help() { await vscode.env.openExternal(vscode.Uri.parse(HELP_URL)); },
    // Moves videos or whole demos to the Trash (the Recycle Bin on Windows), after asking. From the
    // sidebar's menu it gets the item and everything selected; from the Delete key, nothing, so it uses
    // the selection.
    async trash(item, selection) {
      let items = (selection?.length ? selection : item ? [item] : selected() ?? [])
        .filter(i => (i?.kind === 'video' || i?.kind === 'demo') && i.path);
      // A video goes with its demo when both are chosen.
      const demos = new Set(items.filter(i => i.kind === 'demo').map(i => i.demo.folder));
      items = items.filter(i => i.kind === 'demo' || !demos.has(i.demo?.folder));
      if (!items.length) return;
      const folderOf = i => i.demo?.folder ?? path.dirname(i.path);
      const working = items.filter(i => busy(folderOf(i)));
      if (working.length) {
        await vscode.window.showWarningMessage('Stand-in is still working on this demo. Wait for it to finish, or stop it, then try again.');
        return;
      }
      const describe = i => i.kind === 'demo'
        ? `the ${i.demo.site} demo${i.demo.when ? ` from ${i.demo.when}` : ''}` : `"${i.name ?? i.label}"`;
      const contents = i => {
        const n = i.demo.videos.length;
        return `${n === 1 ? 'its video' : `its ${n} videos`}${i.demo.plan ? ' and its plan' : ''}`;
      };
      const originals = items.filter(i => i.kind === 'video' && i.original);
      const bin = process.platform === 'win32' ? 'Recycle Bin' : 'Trash';
      const message = items.length === 1 ? `Move ${describe(items[0])} to the ${bin}?` : `Move these ${items.length} items to the ${bin}?`;
      const detail = [
        items.length === 1 && items[0].kind === 'demo' ? `This includes ${contents(items[0])}.` : '',
        items.length > 1 ? items.map(i => `• ${i.kind === 'demo' ? `The ${i.demo.site} demo${i.demo.when ? ` from ${i.demo.when}` : ''}, with ${contents(i)}`
          : `${i.name ?? i.label}, from the ${i.demo.site} demo`}`).join('\n') : '',
        originals.length ? `Without the original video, you won't be able to add captions to ${originals.length > 1 ? 'those demos' : 'this demo'}. Re-recording with effects still works.` : '',
        `You can put it back from the ${bin}.`,
      ].filter(Boolean).join('\n\n');
      const choice = await vscode.window.showWarningMessage(message, {modal: true, detail}, `Move to ${bin}`);
      if (choice !== `Move to ${bin}`) return;
      const failed = [];
      for (const i of items) {
        const target = i.kind === 'demo' ? i.demo.folder : i.path;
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
    else if (choice === 'Edit Plan') await vscode.window.showTextDocument(vscode.Uri.file(planPath));
  }
  // Opens Copilot Chat with a request about this demo typed in, ready to change and send.
  async function askCopilot(planPath, kind) {
    const query = copilotRequest(planPath, kind, file => {
      const local = (vscode.workspace.workspaceFolders ?? []).find(f => file.startsWith(f.uri.fsPath + path.sep));
      return local ? path.relative(local.uri.fsPath, file).split(path.sep).join('/') : file;
    });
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
function copilotRequest(planPath, kind, shown = file => file) {
  const demo = planPath ? describeDemo(planPath) : null;
  const which = demo ? `my ${demo.site} demo${demo.when ? ` from ${demo.when}` : ''}` : 'my latest demo';
  const plan = planPath ? ` (plan: ${shown(planPath)})` : '';
  if (kind === 'captions') return `/stand-in Add captions to ${which}${plan}. Put a short caption before each main step, saying what it shows.`;
  if (kind === 'effects') return `/stand-in Re-record ${which}${plan} with effects: highlight the most important button, and use a slightly slower pace.`;
  return `/stand-in Change ${which}${plan}: `;
}

// A sidebar item's plan: a demo's, or the plan item itself.
const planOf = item => (typeof item?.planPath === 'string' ? item.planPath
  : item?.kind === 'plan' && typeof item.path === 'string' ? item.path
  : item?.kind === 'video' && typeof item.demo?.plan === 'string' ? item.demo.plan : undefined);

function activate(context) {
  const vscode = require('vscode');
  let sidebar, view;
  const {homes, ...commands} = createCommands(vscode, context.extensionPath,
    {memory: context.globalState, workspaceMemory: context.workspaceState,
      busy: folder => sidebar?.busy(folder), selected: () => view?.selection, refresh: () => sidebar?.refresh(),
      // A video Stand-in just made: shown and selected in the sidebar, under its demo.
      reveal: async file => { const video = sidebar?.videoItem(file); if (video) await view?.reveal(video, {select: true, focus: false, expand: true}); }});
  // A video made outside Stand-in's own commands (by Copilot, or on the command line): show it in the
  // sidebar and say where it is.
  const announceNew = async video => {
    await playInEditor(vscode, video.path).catch(() => {});
    try { await view?.reveal(video, {select: true, focus: false, expand: true}); } catch {}
    const choice = await vscode.window.showInformationMessage(
      `New video in your ${video.demo.site} demo: ${video.name}. It's open in VS Code, listed in the Stand-in sidebar, and saved in ${video.path}`,
      'Show in Folder', 'Open in Video Player');
    if (choice === 'Open in Video Player') await vscode.env.openExternal(vscode.Uri.file(video.path));
    else if (choice === 'Show in Folder') await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(video.path));
  };
  sidebar = createSidebar(vscode, {homes, onNewVideo: video => { announceNew(video).catch(() => {}); }});
  commands.refresh = async () => sidebar.refresh();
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
  let watchers = [];
  const watch = () => {
    for (const watcher of watchers) watcher.dispose();
    watchers = homes().map(home => {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(path.dirname(home)), `${HOME}/**`));
      watcher.onDidCreate(sidebar.refresh); watcher.onDidDelete(sidebar.refresh); watcher.onDidChange(sidebar.refresh);
      return watcher;
    });
    sidebar.refresh();
  };
  watch();
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(watch), {dispose: () => watchers.forEach(w => w.dispose())});
}

module.exports = {activate, createCommands, checkNode, copilotRequest, defaultFolder, planContents, recorderRuntime, websiteAddress};
