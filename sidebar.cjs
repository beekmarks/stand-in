'use strict';

// The Stand-in sidebar: a "Record a website" item, whatever Stand-in is doing right now, and the demos in
// stand-in/, newest first, each with its one video and its plan. Everything here runs the extension's commands;
// nothing is done differently from the Command Palette.

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const HOME = 'stand-in';
const DEMO_NAME = /^(.+?)-(\d{4})-(\d\d)-(\d\d)-(\d\d)-(\d\d)(?:-(\d+))?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Where Stand-in says what it's doing right now, for a task (the recorder writes it; see STAND_IN_STATUS).
const statusFile = id => path.join(os.tmpdir(), `stand-in-status-${id}.json`);
function readStatus(execution) {
  const id = execution?.task?.definition?.run;
  if (!id) return null;
  try { return JSON.parse(fs.readFileSync(statusFile(id), 'utf8')); } catch { return null; }
}
// The top line of the sidebar while Stand-in works: exactly what is happening, and what to do next.
// `name` is the task's name, for the moment before the recorder has said anything.
// Re-recording: Chrome ignores the person's mouse and keyboard, so only the demo is recorded.
const HANDS_OFF = 'Chrome ignores your mouse and keyboard until it’s done, so only the demo is recorded.';
function describeWork(name, status, now = Date.now()) {
  const spin = 'loading~spin';
  switch (status?.state) {
    case 'opening': return {label: 'Opening Chrome…', hint: '', icon: spin};
    case 'loading': return {label: `Opening ${status.site ?? 'the website'}…`, hint: '', icon: spin};
    case 'ready': return {label: 'Ready to record', hint: 'press Shift twice in the page to start', icon: 'circle-large-outline', color: 'charts.green'};
    case 'recording': return {label: `Recording ${clock(now - (status.since ?? now))}`, hint: 'press Shift twice to stop', icon: 'record', color: 'charts.red'};
    case 'saving': return {label: 'Saving the recording…', hint: '', icon: spin};
    case 'finishing': return {label: `Making your video… ${status.percent ?? 0}%`, hint: 'it opens in a separate tab when ready', icon: spin};
    case 'captions': return {label: `Adding captions… ${status.percent ?? 0}%`, hint: 'it opens in a separate tab when ready', icon: spin};
    case 're-recording': return {label: `Re-recording: step ${status.step} of ${status.steps}`, hint: status.what ?? '', icon: 'debug-restart', note: HANDS_OFF};
    case 'rehearsing': return {label: `Rehearsing: step ${status.step} of ${status.steps}`, hint: status.what ?? '', icon: 'debug-restart', note: HANDS_OFF};
    case 'question': return {label: 'Waiting for your answer', hint: 'type it in the terminal below', icon: 'question', color: 'charts.yellow'};
  }
  if (name === 'Add captions') return {label: 'Adding captions…', hint: '', icon: spin};
  return {label: 'Opening Chrome…', hint: '', icon: spin};
}

// "0:48", for a video's length; empty when it isn't known.
const lengthOf = file => { const seconds = videoLength(file); return seconds == null ? '' : clock(seconds * 1000); };
const clock = ms => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

// Whether a video is still being made: Stand-in keeps a "<video>.making" file beside it, with its process
// id, until it's done. One left behind by a Stand-in that has since stopped doesn't count.
function stillMaking(file) {
  let pid;
  try { pid = Number(fs.readFileSync(`${file}.making`, 'utf8')); } catch { return false; }
  if (!pid) return true;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// How long an MP4 lasts, in seconds, from its "mvhd" header; null if it can't be read (still being
// written, say). Only the box headers are read, so it's quick even for a long video.
const lengths = new Map(); // file → {size, mtime, seconds}
function videoLength(file) {
  let fd;
  try {
    const stat = fs.statSync(file);
    const cached = lengths.get(file);
    if (cached && cached.size === stat.size && cached.mtime === stat.mtimeMs) return cached.seconds;
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(16);
    const box = (at, end) => {
      if (at + 8 > end || fs.readSync(fd, head, 0, 16, at) < 8) return null;
      let size = head.readUInt32BE(0), header = 8;
      if (size === 1) { size = Number(head.readBigUInt64BE(8)); header = 16; }
      else if (size === 0) size = end - at;
      return size < header ? null : {type: head.toString('latin1', 4, 8), at, size, header};
    };
    let seconds = null;
    for (let b = box(0, stat.size); b; b = box(b.at + b.size, stat.size)) {
      if (b.type !== 'moov') continue;
      for (let c = box(b.at + b.header, b.at + b.size); c; c = box(c.at + c.size, b.at + b.size)) {
        if (c.type !== 'mvhd') continue;
        const body = Buffer.alloc(32);
        fs.readSync(fd, body, 0, 32, c.at + c.header);
        const [scale, duration] = body[0] === 1 ? [body.readUInt32BE(20), Number(body.readBigUInt64BE(24))]
          : [body.readUInt32BE(12), body.readUInt32BE(16)];
        if (scale) seconds = duration / scale;
        break;
      }
      break;
    }
    lengths.set(file, {size: stat.size, mtime: stat.mtimeMs, seconds});
    return seconds;
  } catch { return null; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

// "today 9:41", "yesterday 14:05", "Nov 22 14:05", "Nov 22, 2025 14:05"
function when(date, now = new Date()) {
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 864e5);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  const year = date.getFullYear() === now.getFullYear() ? '' : `, ${date.getFullYear()}`;
  return `${MONTHS[date.getMonth()]} ${date.getDate()}${year} ${time}`;
}

// The site and time of the demo a plan belongs to, from its name: example.net, "Nov 29 9:41".
function describeDemo(planPath, now = new Date()) {
  const name = path.basename(planPath).replace(/-plan\.json$|\.json$/i, '');
  const parsed = DEMO_NAME.exec(name);
  if (!parsed) return {site: name, when: ''};
  const [, site, y, mo, d, h, mi] = parsed;
  return {site, when: when(new Date(+y, +mo - 1, +d, +h, +mi), now)};
}

// The name given to a demo (its plan's "title"); read again only when the plan changes.
const titles = new Map(); // plan → {mtime, title}
function planTitle(plan) {
  try {
    const mtime = fs.statSync(plan).mtimeMs, cached = titles.get(plan);
    if (cached?.mtime === mtime) return cached.title;
    let title = '';
    try { const data = JSON.parse(fs.readFileSync(plan, 'utf8')); if (typeof data?.title === 'string') title = data.title.trim(); } catch {}
    titles.set(plan, {mtime, title});
    return title;
  } catch { return ''; }
}
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}; } catch { return {}; } };

// The one video of a demo: the file Stand-in last made (in .video.json), or <demo>.mp4. `making`: being
// made or updated right now.
function demoVideo(folder, name, files) {
  const state = readJson(path.join(folder, '.video.json'));
  const named = typeof state.file === 'string' ? path.basename(state.file) : null;
  const file = named && files.includes(named) ? named : files.includes(`${name}.mp4`) ? `${name}.mp4` : null;
  // Stand-in marks the video it's making with "<video>.making", even before the file is there.
  const marker = files.find(f => f.endsWith('.mp4.making') && !f.startsWith('.') && stillMaking(path.join(folder, f.slice(0, -'.making'.length))));
  const making = marker ? marker.slice(0, -'.making'.length) : null;
  if (!file && !making) return null;
  const shown = file ?? making;
  return {file: path.join(folder, shown), exists: !!file, making: !!making, updating: !!making && !!file,
    captions: !!state.captions};
}

// The demos in one stand-in/ folder: stand-in/<demo>/<demo>-plan.json and its video.
function readDemos(home, now = new Date()) {
  let names;
  try { names = fs.readdirSync(home, {withFileTypes: true}); } catch { return []; }
  const demos = [];
  for (const entry of names) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const folder = path.join(home, entry.name);
    let files;
    try { files = fs.readdirSync(folder); } catch { continue; }
    const name = entry.name;
    const plan = files.includes(`${name}-plan.json`) ? path.join(folder, `${name}-plan.json`) : null;
    const video = demoVideo(folder, name, files);
    // A demo being planned has its script first: stand-in/<demo>/<demo>-script.md.
    const script = files.includes(`${name}-script.md`) ? path.join(folder, `${name}-script.md`) : null;
    if (!plan && !video && !script) continue;
    const parsed = DEMO_NAME.exec(name);
    let date;
    if (parsed) {
      const [, , y, mo, d, h, mi] = parsed;
      date = new Date(+y, +mo - 1, +d, +h, +mi);
    } else {
      try { date = fs.statSync(folder).mtime; } catch { date = new Date(0); }
    }
    const title = plan ? planTitle(plan) : '';
    demos.push({
      name, folder, plan, video, script, date, title,
      site: parsed ? parsed[1] : name,
      when: parsed ? when(date, now) + (parsed[7] ? ` (${parsed[7]})` : '') : '',
      captionable: !!plan && files.includes('.timeline.json'),
    });
  }
  return demos;
}

// `onNewVideo(item)`: a video appeared that Stand-in's own commands didn't announce, such as one Copilot
// or the command line made. It's told once the file has stopped growing.
// `onQuestion(execution)`: the recorder is asking something in its terminal, which must then be shown.
function createSidebar(vscode, {homes, onRefresh = () => {}, onNewVideo = () => {}, onQuestion = () => {}, pollMs = 3000, settleMs = 2500} = {}) {
  const changed = new vscode.EventEmitter();
  const running = new Map(); // task execution → {name, started}
  let ticker = null;

  const item = (label, props) => Object.assign(new vscode.TreeItem(label, props.collapsible ?? vscode.TreeItemCollapsibleState.None), props);
  const icon = id => new vscode.ThemeIcon(id);

  // A demo's one video. While it's being made it can't be played yet: it says so, with a spinner, and
  // does nothing; while it's being updated, the version before plays.
  const videoItems = demo => {
    const video = demo.video;
    if (!video) return [];
    if (video.making && !video.exists) return [item('Video', {
      kind: 'making', path: video.file, contextValue: 'making', demo, name: 'Video', id: `video:${demo.folder}`,
      description: 'being made…', tooltip: `${video.file}\nStill being made; it opens in a separate tab when ready.`,
      iconPath: icon('loading~spin'),
    })];
    return [item('Video', {
      kind: 'video', path: video.file, contextValue: 'video', demo, id: `video:${demo.folder}`, name: 'Video',
      description: video.updating ? 'updating…'
        : [lengthOf(video.file), video.captions && 'with captions'].filter(Boolean).join(' · '),
      tooltip: `${video.file}${video.updating ? '\nBeing updated; it opens in a separate tab when ready.' : ''}`,
      iconPath: icon(video.updating ? 'loading~spin' : 'play-circle'),
      command: {command: 'standIn.openVideo', title: 'Play Video', arguments: [{path: video.file}]},
    })];
  };
  // A demo being planned: its script, and nothing recorded yet.
  const scripted = demo => !!demo.script && !demo.plan && !demo.video;
  const demoItem = (demo, first) => item(demo.title || demo.site, {
    kind: 'demo', demo, path: demo.plan ?? demo.video?.file, planPath: demo.plan,
    description: demo.title ? [demo.site, demo.when].filter(Boolean).join(' · ') : demo.when,
    tooltip: `${demo.folder}${scripted(demo) ? '\nBeing planned: when its script is ready, choose Record to record it here.'
      : demo.title ? '' : '\nRename it to give it a name of your own.'}`, iconPath: icon('device-camera-video'),
    contextValue: demo.captionable ? 'demo planned captionable' : demo.plan ? 'demo planned' : scripted(demo) ? 'demo scripted' : 'demo',
    collapsible: first ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed,
    id: `demo:${demo.folder}`,
  });
  // Every demo in every stand-in/ folder, newest first.
  function allDemos() {
    const seen = new Set(), demos = [];
    for (const home of homes()) {
      let key;
      try { key = fs.realpathSync(home).toLowerCase(); } catch { continue; }
      if (seen.has(key)) continue;
      seen.add(key);
      demos.push(...readDemos(home));
    }
    return demos.sort((a, b) => b.date - a.date || b.name.localeCompare(a.name));
  }

  // A question the recorder asks in its terminal: say so, once, whether or not the sidebar is in view.
  function checkQuestion(execution, entry) {
    const reported = readStatus(execution);
    if (reported?.state === 'question' && !entry.asked) { entry.asked = true; onQuestion(execution); }
    if (reported?.state !== 'question') entry.asked = false;
    return reported;
  }

  function children(element) {
    if (element?.demo && element.kind === 'demo') {
      const {demo} = element;
      const items = videoItems(demo);
      if (demo.script) {
        // A script that no longer matches the plan says so: the plan is what gets recorded.
        const check = demo.plan ? scriptCheck(demo.script, demo.plan) : null;
        const differs = check && !check.matches;
        items.push(item('Script', {
          kind: 'script', path: demo.script, id: `script:${demo.script}`, contextValue: differs ? 'script differs' : 'script',
          planPath: demo.plan ?? undefined, ...(differs ? {ask: 'script', newer: check.newer} : {}),
          description: differs ? "doesn't match the plan" : 'the story its captions tell', iconPath: icon(differs ? 'warning' : 'book'),
          tooltip: `${demo.script}\n` + (!differs ? "The demo's script: its captions, and the page that shows each one."
            : `${check.detail} The plan is what gets recorded. ` + (check.newer === 'script'
              ? "The script was changed last: make the plan's captions match it, then choose Add Captions."
              : 'The plan was changed last: make the script match it.')),
          command: {command: 'standIn.openScript', title: 'Open Script', arguments: [{kind: 'script', path: demo.script}]},
        }));
      }
      if (demo.plan) items.push(item('Plan', {
        kind: 'plan', path: demo.plan, id: `plan:${demo.plan}`, contextValue: demo.captionable ? 'plan captionable' : 'plan',
        description: 'edit it, or ask Copilot', iconPath: icon('edit'),
        tooltip: `${demo.plan}\nCaptions and effects go here. Edit it yourself, or ask Copilot to.`,
        command: {command: 'standIn.openPlan', title: 'Open Plan', arguments: [{kind: 'plan', path: demo.plan}]},
      }));
      return items;
    }
    if (element) return [];
    const top = [];
    for (const [execution, entry] of running) {
      const {name} = entry;
      const reported = checkQuestion(execution, entry);
      const work = describeWork(name, reported);
      top.push(item(work.label, {
        kind: 'running', execution, contextValue: 'running', id: `running:${execution.task?.definition?.run ?? name}`,
        iconPath: work.color ? new vscode.ThemeIcon(work.icon, new vscode.ThemeColor(work.color)) : icon(work.icon),
        description: work.hint, tooltip: `${work.label}${work.hint ? `: ${work.hint}` : ''}.${work.note ? ` ${work.note}` : ''} Stop ends it: a recording keeps what was recorded so far; otherwise your video stays as it was.`,
      }));
    }
    const demos = allDemos();
    // No demos yet: nothing here, so VS Code shows the welcome message (in package.json) instead.
    if (!demos.length && !top.length) return [];
    top.push(item('Record a website…', {
      kind: 'record', iconPath: icon('device-camera-video'), tooltip: 'Open a website in Chrome and record what you do',
      command: {command: 'standIn.record', title: 'Record a Website'},
    }));
    demos.forEach((demo, i) => top.push(demoItem(demo, i === 0)));
    return top;
  }

  // The sidebar item for a video file, so it can be shown and selected; null if it isn't in a demo here.
  function videoItem(file) {
    for (const demo of allDemos()) {
      const found = videoItems(demo).find(v => v.path === file);
      if (found) return found;
    }
    return null;
  }

  // A video's demo, so the sidebar can show (reveal) a video that just appeared.
  const getParent = element => (element?.kind === 'video' || element?.kind === 'plan') && element.demo
    ? demoItem(element.demo, false) : undefined;
  const provider = {onDidChangeTreeData: changed.event, getTreeItem: element => element, getChildren: children, getParent};

  // Watching for new videos. File watchers miss some changes (a folder outside the workspace, say), so the
  // folders are also looked at every few seconds; the list is redrawn only when something changed.
  let known = null, lastSeen = '';
  const growing = new Map(); // video file → size when first seen
  const stamp = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
  function poll(now = Date.now()) {
    const demos = allDemos();
    const videos = demos.flatMap(demo => videoItems(demo));
    const seen = demos.map(d => `${d.folder}:${d.plan ? 1 : 0}:${d.title}:${d.video ? d.video.file + (d.video.making ? '*' : '') + stamp(d.video.file) : ''}`).join('|');
    if (seen !== lastSeen) { lastSeen = seen; changed.fire(); }
    if (!known) { known = new Map(videos.filter(v => v.kind === 'video').map(v => [v.path, stamp(v.path)])); return; }
    const present = new Set(videos.map(v => v.path));
    for (const file of known.keys()) if (!present.has(file)) known.delete(file);
    for (const video of videos) {
      if (video.kind !== 'video' || video.demo.video.making) continue;
      let stat;
      try { stat = fs.statSync(video.path); } catch { continue; }
      if (known.get(video.path) === stat.mtimeMs) continue;
      // Stand-in's own commands say when their video is ready.
      if (busy(video.demo.folder)) { known.set(video.path, stat.mtimeMs); continue; }
      if (growing.get(video.path) !== stat.size || now - stat.mtimeMs < settleMs) { growing.set(video.path, stat.size); continue; }
      growing.delete(video.path);
      const updated = known.has(video.path) || [...known.keys()].some(f => path.dirname(f) === video.demo.folder);
      known.set(video.path, stat.mtimeMs);
      onNewVideo(video, {updated});
    }
  }
  const poller = pollMs ? setInterval(() => { try { poll(); } catch {} }, pollMs) : null;
  poller?.unref?.();
  if (pollMs) try { poll(); } catch {}
  // What's there now is known: used when one of Stand-in's own commands finishes, since it says so itself.
  const settle = () => {
    if (!known) return;
    for (const demo of allDemos()) if (demo.video?.exists) {
      for (const f of known.keys()) if (path.dirname(f) === demo.folder) known.delete(f);
      known.set(demo.video.file, stamp(demo.video.file));
    }
  };

  let pending = null;
  const refresh = () => {
    clearTimeout(pending);
    pending = setTimeout(() => { pending = null; changed.fire(); onRefresh(); }, 250);
  };

  // A timer on the "Recording 0:12" line while Stand-in runs.
  const tick = () => {
    if (running.size && !ticker) {
      ticker = setInterval(() => { for (const [execution, entry] of running) checkQuestion(execution, entry); changed.fire(); }, 1000);
      ticker.unref?.();
    }
    if (!running.size && ticker) { clearInterval(ticker); ticker = null; }
  };
  const isOurs = execution => execution?.task?.definition?.type === 'stand-in';
  function started(execution) {
    if (!isOurs(execution)) return;
    running.set(execution, {name: execution.task.name, started: Date.now()});
    tick();
    changed.fire();
  }
  function ended(execution) {
    if (!isOurs(execution)) return;
    const id = execution.task?.definition?.run;
    if (id) try { fs.rmSync(statusFile(id), {force: true}); } catch {}
    settle();
    running.delete(execution);
    tick();
    changed.fire();
    refresh();
  }

  // Whether Stand-in is working on this demo folder right now: captions or a re-recording from its plan,
  // or a recording that made the folder.
  function busy(folder) {
    for (const [execution, {started}] of running) {
      const args = execution.task?.execution?.args ?? [];
      if (args.some(arg => typeof arg === 'string' && /\.json$/i.test(arg) && path.dirname(arg) === folder)) return true;
      if (execution.task?.name === 'Record website') {
        try { if (fs.statSync(folder).birthtimeMs >= started - 2000) return true; } catch {}
      }
    }
    return false;
  }

  return {provider, refresh, started, ended, running, readDemos, busy, poll, videoItem,
    dispose() { clearInterval(ticker); clearInterval(poller); clearTimeout(pending); changed.dispose?.(); }};
}

// Whether a demo's script and plan tell the same story: the captions on the script's numbered lines
// (`1. "Compare plans side by side" *page: action*`) against the plan's caption steps, in order. The plan
// is what gets recorded, so a script that has drifted from it is worth knowing about. Null when the script
// has no captions to compare yet. `newer`: which of the two was changed last.
function scriptCheck(scriptPath, planPath) {
  let script, plan;
  try { script = fs.readFileSync(scriptPath, 'utf8'); plan = JSON.parse(fs.readFileSync(planPath, 'utf8')); } catch { return null; }
  const same = text => String(text).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const told = [];
  for (const line of script.split(/\r?\n/)) {
    const caption = /^\s*\d+[.)]\s*["\u201c]([^"\u201d]+)["\u201d]/.exec(line)?.[1];
    if (caption && !caption.includes('___')) told.push(caption.trim());   // ___: a blank still to fill in
  }
  if (!told.length) return null;
  const shown = (Array.isArray(plan.steps) ? plan.steps : [])
    .filter(step => step?.action === 'caption' && typeof step.text === 'string' && step.text.trim()).map(step => step.text.trim());
  let newer = 'plan';
  try { if (fs.statSync(scriptPath).mtimeMs > fs.statSync(planPath).mtimeMs) newer = 'script'; } catch {}
  const i = told.findIndex((text, n) => n >= shown.length || same(text) !== same(shown[n]));
  if (i < 0 && shown.length === told.length) return {matches: true, newer};
  const detail = !shown.length ? `The plan has none of the script's ${told.length} captions yet.`
    : i < 0 ? `The plan has a caption the script doesn't: “${shown[told.length]}”.`
    : i >= shown.length ? `The script's caption ${i + 1}, “${told[i]}”, isn't in the plan.`
    : `Caption ${i + 1}: the script says “${told[i]}”; the plan says “${shown[i]}”.`;
  return {matches: false, newer, detail};
}

module.exports = {createSidebar, describeDemo, describeWork, scriptCheck, statusFile, readDemos, videoLength, when, HOME};
