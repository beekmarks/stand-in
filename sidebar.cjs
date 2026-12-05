'use strict';

// The Stand-in sidebar: a "Record a website" item, whatever Stand-in is doing right now, and the demos in
// stand-in/, newest first, each with its videos and plan. Everything here runs the extension's commands;
// nothing is done differently from the Command Palette.

const path = require('node:path');
const fs = require('node:fs');

const HOME = 'stand-in';
const DEMO_NAME = /^(.+?)-(\d{4})-(\d\d)-(\d\d)-(\d\d)-(\d\d)(?:-(\d+))?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TASK_WORDS = {
  'Record website': {label: 'Recording', hint: 'press Shift twice in Chrome to stop', icon: 'record'},
  'Add captions': {label: 'Adding captions', hint: '', icon: 'comment'},
  'Re-record with effects': {label: 'Re-recording', hint: 'Chrome is doing your demo again', icon: 'debug-restart'},
};

// "0:48", for a video's length; empty when it isn't known.
const lengthOf = file => { const seconds = videoLength(file); return seconds == null ? '' : clock(seconds * 1000); };
const clock = ms => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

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

// What a video in a demo's folder is, from the end of its name: -original, -captions-2, -effects-incomplete.
// (-recording, -polished and -replay are what they were called before.)
const KINDS = {original: 0, recording: 0, captions: 1, polished: 1, effects: 2, replay: 2};
const LABELS = ['Original video', 'With captions', 'With effects'];
function videoKind(demo, file) {
  const rest = file.slice(demo.length + 1).replace(/\.mp4$/i, '');
  const match = /^(original|captions|effects|recording|polished|replay)(?:-(\d+))?(-incomplete)?$/.exec(rest);
  if (!match) return null;
  const [, kind, n, incomplete] = match;
  const order = KINDS[kind] * 1000 + (n ? +n : 1) + (incomplete ? 0.5 : 0);
  return {label: LABELS[KINDS[kind]] + (n ? ` ${n}` : ''), order, incomplete: !!incomplete};
}

// The site and time of the demo a plan belongs to, from its name: fidelity.com, "Nov 29 9:41".
function describeDemo(planPath, now = new Date()) {
  const name = path.basename(planPath).replace(/-plan\.json$|\.json$/i, '');
  const parsed = DEMO_NAME.exec(name);
  if (!parsed) return {site: name, when: ''};
  const [, site, y, mo, d, h, mi] = parsed;
  return {site, when: when(new Date(+y, +mo - 1, +d, +h, +mi), now)};
}

// The demos in one stand-in/ folder: stand-in/<demo>/<demo>-plan.json and its videos.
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
    const videos = files.filter(f => f.startsWith(`${name}-`) && /\.mp4$/i.test(f))
      .map(f => ({file: path.join(folder, f), ...videoKind(name, f)})).filter(v => v.label)
      .sort((a, b) => a.order - b.order);
    // The newest of a demo's videos stands out, once there is more than one.
    if (videos.length > 1) {
      for (const v of videos) { try { v.made = fs.statSync(v.file).mtimeMs; } catch { v.made = 0; } }
      videos.reduce((a, b) => (b.made > a.made ? b : a)).newest = true;
    }
    if (!plan && !videos.length) continue;
    const parsed = DEMO_NAME.exec(name);
    let date;
    if (parsed) {
      const [, , y, mo, d, h, mi] = parsed;
      date = new Date(+y, +mo - 1, +d, +h, +mi);
    } else {
      try { date = fs.statSync(folder).mtime; } catch { date = new Date(0); }
    }
    demos.push({
      name, folder, plan, videos, date,
      site: parsed ? parsed[1] : name,
      when: parsed ? when(date, now) + (parsed[7] ? ` (${parsed[7]})` : '') : '',
      captionable: !!plan && files.includes(`${name}-timeline.json`),
    });
  }
  return demos;
}

// `onNewVideo(item)`: a video appeared that Stand-in's own commands didn't announce, such as one Copilot
// or the command line made. It's told once the file has stopped growing.
function createSidebar(vscode, {homes, onRefresh = () => {}, onNewVideo = () => {}, pollMs = 3000, settleMs = 2500} = {}) {
  const changed = new vscode.EventEmitter();
  const running = new Map(); // task execution → {name, started}
  let ticker = null;

  const item = (label, props) => Object.assign(new vscode.TreeItem(label, props.collapsible ?? vscode.TreeItemCollapsibleState.None), props);
  const icon = id => new vscode.ThemeIcon(id);

  // The newest video is in bold, in the theme's highlight color, with an icon to match and "newest".
  const videoItems = demo => demo.videos.map(video => item(
    video.newest ? {label: video.label, highlights: [[0, video.label.length]]} : video.label, {
      kind: 'video', path: video.file, contextValue: 'video', demo, original: video.order < 1000, id: `video:${video.file}`,
      name: video.label, newest: !!video.newest,
      description: [lengthOf(video.file), video.newest && 'newest', video.incomplete && 'stopped early'].filter(Boolean).join(' · '),
      tooltip: `${video.newest ? 'The newest video in this demo\n' : ''}${video.file}`,
      iconPath: video.newest
        ? new vscode.ThemeIcon(video.incomplete ? 'warning' : 'play-circle', new vscode.ThemeColor('list.highlightForeground'))
        : icon(video.incomplete ? 'warning' : 'play'),
      command: {command: 'standIn.openVideo', title: 'Play Video', arguments: [{path: video.file}]},
    }));
  const demoItem = (demo, first) => item(demo.site, {
    kind: 'demo', demo, path: demo.plan ?? demo.videos[0]?.file, planPath: demo.plan,
    description: demo.when, tooltip: demo.folder, iconPath: icon('device-camera-video'),
    contextValue: demo.captionable ? 'demo captionable' : demo.plan ? 'demo planned' : 'demo',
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

  function children(element) {
    if (element?.demo && element.kind === 'demo') {
      const {demo} = element;
      const items = videoItems(demo);
      if (demo.plan) items.push(item('Plan', {
        kind: 'plan', path: demo.plan, id: `plan:${demo.plan}`, contextValue: demo.captionable ? 'plan captionable' : 'plan',
        description: 'edit it, or ask Copilot', iconPath: icon('edit'),
        tooltip: `${demo.plan}\nCaptions and effects go here. Edit it yourself, or ask Copilot to.`,
        command: {command: 'vscode.open', title: 'Open Plan', arguments: [vscode.Uri.file(demo.plan)]},
      }));
      return items;
    }
    if (element) return [];
    const top = [];
    for (const [execution, {name, started}] of running) {
      const words = TASK_WORDS[name] ?? {label: name, hint: '', icon: 'loading~spin'};
      top.push(item(`${words.label} ${clock(Date.now() - started)}`, {
        kind: 'running', execution, contextValue: 'running', iconPath: icon(words.icon),
        description: words.hint, tooltip: `${words.label}. Stop saves what has been made so far.`,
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
  function poll(now = Date.now()) {
    const demos = allDemos();
    const videos = demos.flatMap(demo => videoItems(demo));
    const seen = demos.map(d => `${d.folder}:${d.plan ? 1 : 0}:${d.videos.map(v => v.file).join(',')}`).join('|');
    if (seen !== lastSeen) { lastSeen = seen; changed.fire(); }
    if (!known) { known = new Set(videos.map(v => v.path)); return; }
    const present = new Set(videos.map(v => v.path));
    for (const file of known) if (!present.has(file)) known.delete(file);
    for (const video of videos) {
      if (known.has(video.path)) continue;
      // Stand-in's own commands say when their video is ready.
      if (busy(video.demo.folder)) { known.add(video.path); continue; }
      let stat;
      try { stat = fs.statSync(video.path); } catch { continue; }
      if (growing.get(video.path) !== stat.size || now - stat.mtimeMs < settleMs) { growing.set(video.path, stat.size); continue; }
      growing.delete(video.path);
      known.add(video.path);
      onNewVideo(video);
    }
  }
  const poller = pollMs ? setInterval(() => { try { poll(); } catch {} }, pollMs) : null;
  poller?.unref?.();
  if (pollMs) try { poll(); } catch {}
  // What's there now is known: used when one of Stand-in's own commands finishes, since it says so itself.
  const settle = () => { if (known) for (const demo of allDemos()) for (const v of demo.videos) known.add(v.file); };

  let pending = null;
  const refresh = () => {
    clearTimeout(pending);
    pending = setTimeout(() => { pending = null; changed.fire(); onRefresh(); }, 250);
  };

  // A timer on the "Recording 0:12" line while Stand-in runs.
  const tick = () => {
    if (running.size && !ticker) ticker = setInterval(() => changed.fire(), 1000);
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

module.exports = {createSidebar, describeDemo, readDemos, videoKind, videoLength, when, HOME};
