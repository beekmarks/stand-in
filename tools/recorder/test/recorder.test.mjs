import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {once} from 'node:events';
import {mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {findChrome, keepInOneTab, liveCapture, liveRecording, nextDemoSettings, oneTabInit, requireSupportedNode, StepBuilder} from '../record.mjs';

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
let browser, dir;
before(async () => {
  await mkdir(join(root, '.runs'), {recursive: true});
  dir = await mkdtemp(join(root, '.runs', 'recorder-test-'));
  browser = await chromium.launch({executablePath: await findChrome(process.env.CHROME_PATH), headless: true});
});
after(async () => {
  await browser?.close();
  if (dir) await rm(dir, {recursive: true, force: true});
});

async function waitForLiveState(page, expected) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await page.evaluate(() => window.__standInLiveState()) === expected) return;
    await page.waitForTimeout(20);
  }
  assert.fail(`Live recording did not reach state ${expected}`);
}


// The start/stop shortcut: Shift pressed twice, quickly.
async function doubleShift(page) {
  await page.keyboard.press('Shift');
  await page.keyboard.press('Shift');
}

// Stands in for Chrome's recorder: writes a placeholder file where the video would go.
async function fakeRecorder(_page, {file}) {
  await writeFile(file, 'video', {flag: 'wx'});
  return {file, stop: async () => ({file, size: 5, complete: true})};
}

test('unsupported Node versions produce actionable guidance', () => {
  assert.throws(() => requireSupportedNode('20.18.0'), /needs Node\.js 22 or newer \(found 20\.18\.0\).*nodejs\.org/);
  assert.doesNotThrow(() => requireSupportedNode('22.0.0'));
  assert.doesNotThrow(() => requireSupportedNode('24.11.0'));
});

test('live recording saves the actual tab across navigation', async () => {
  const ctx = await browser.newContext({viewport: {width: 640, height: 480}});
  const page = await ctx.newPage();
  const first = join(dir, 'live-first.html'), second = join(dir, 'live-second.html');
  const videoPath = join(dir, 'live.mp4');
  try {
    await writeFile(first, '<body style="background:red"></body>');
    await writeFile(second, '<body style="background:blue"></body>');
    const {done} = await liveRecording({ctx, page, videoPath,
      plan: {fps: 30, viewport: {width: 640, height: 480}}});
    await page.goto(pathToFileURL(first).href);
    const help = page.locator('stand-in-live-help');
    await help.waitFor();
    assert.match(await help.locator('div').innerText(), /press Shift twice, quickly, to start[\s\S]*again to stop/);
    await help.getByRole('button', {name: 'Dismiss'}).click();
    assert.equal(await help.count(), 0);
    await page.reload();
    await help.waitFor();
    const otherPage = await ctx.newPage();
    await otherPage.goto('about:blank');
    assert.equal(await otherPage.evaluate(() => window.__standInLiveState()), 'unavailable');
    assert.equal(await otherPage.locator('stand-in-live-help').count(), 0);
    await otherPage.close();
    await page.bringToFront();
    const screenshot = await page.screenshot();
    const helpPixel = await page.evaluate(async data => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return [...context.getImageData(Math.floor(canvas.width * 0.2), Math.floor(canvas.height * 0.94), 1, 1).data];
    }, screenshot.toString('base64'));
    assert.ok(helpPixel[0] < 60 && helpPixel[1] < 60 && helpPixel[2] < 60, JSON.stringify(helpPixel));
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    assert.equal(await help.count(), 0);
    await page.waitForTimeout(1200);
    await page.goto(pathToFileURL(second).href);
    await page.waitForTimeout(1200);
    assert.equal(await help.count(), 0);
    await doubleShift(page);
    await done;
    const video = await readFile(videoPath);
    assert.ok(video.length > 1000);
    const pixels = await page.evaluate(async data => {
      const video = document.createElement('video');
      video.src = `data:video/mp4;base64,${data}`;
      await new Promise((resolve, reject) => {
        video.onloadedmetadata = resolve;
        video.onerror = () => reject(new Error('Recorded MP4 could not be decoded'));
      });
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      const context = canvas.getContext('2d');
      const sample = async time => {
        video.currentTime = time;
        await new Promise(resolve => { video.onseeked = resolve; });
        context.drawImage(video, 0, 0);
        return [
          context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data,
          context.getImageData(Math.floor(canvas.width * 0.2), Math.floor(canvas.height * 0.94), 1, 1).data,
        ].map(v => [...v]);
      };
      return [await sample(0.05), await sample(0.3), await sample(video.duration - 0.3)];
    }, video.toString('base64'));
    for (const pixel of pixels[0]) assert.ok(pixel[0] > 200 && pixel[2] < 40, JSON.stringify(pixels));
    for (const pixel of pixels[1]) assert.ok(pixel[0] > 200 && pixel[2] < 40, JSON.stringify(pixels));
    for (const pixel of pixels[2]) assert.ok(pixel[2] > 200 && pixel[0] < 40, JSON.stringify(pixels));
  } finally { await ctx.close(); }
});
test('live instructions return if recording fails to start', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  let signalFailure;
  const failed = new Promise(resolve => { signalFailure = resolve; });
  let attempts = 0;
  try {
    const {done} = await liveRecording({ctx, page, videoPath: join(dir, 'retry.mp4'),
      startRecording: async (...args) => {
        if (++attempts === 1) { signalFailure(); throw new Error('test start failure'); }
        return fakeRecorder(...args);
      },
      plan: {fps: 30, viewport: {width: 640, height: 480}}});
    await page.goto('about:blank');
    const help = page.locator('stand-in-live-help');
    await help.waitFor();
    await doubleShift(page);
    await failed;
    await help.waitFor();
    assert.match(await help.locator('div').innerText(), /press Shift twice/);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await doubleShift(page);
    await done;
  } finally { await ctx.close(); }
});

test('recording can be started and stopped without the page shortcut', async () => {
  const ctx = await browser.newContext({viewport: {width: 640, height: 480}});
  const page = await ctx.newPage();
  const file = join(dir, 'live-terminal.html'), videoPath = join(dir, 'live-terminal.mp4');
  try {
    await writeFile(file, '<body style="background:green"><p>Terminal control</p></body>');
    const {done, toggle, state} = await liveRecording({ctx, page, videoPath,
      plan: {fps: 30, viewport: {width: 640, height: 480}}});
    await page.goto(pathToFileURL(file).href);
    await page.locator('stand-in-live-help').waitFor();
    assert.equal(await toggle(), 'recording');
    assert.equal(state(), 'recording');
    assert.equal(await page.locator('stand-in-live-help').count(), 0);
    await page.waitForTimeout(1000);
    assert.equal(await toggle(), 'saved');
    await done;
    assert.ok((await readFile(videoPath)).length > 1000);
  } finally {
    await ctx.close();
  }
});

test('closing the tab while recording saves the video so far instead of losing it', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const videoPath = join(dir, 'closed.mp4');
  try {
    const {done} = await liveRecording({ctx, page, videoPath,
      plan: {fps: 30, viewport: {width: 640, height: 480}}});
    const busy = join(dir, 'busy.html');
    await writeFile(busy, '<p id=t></p><script>setInterval(() => t.textContent = performance.now(), 30)</script>');
    await page.goto(pathToFileURL(busy).href);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.waitForTimeout(5000); // Chrome hands over the video in pieces every few seconds
    await page.close();
    const result = await done;
    assert.match(result.cutShort, /tab was closed/);
    const video = await readFile(videoPath);
    assert.ok(video.length > 1000 && video.includes('moof') && video.includes('mdat'));
    // The file ends with a whole piece, so players can open it.
    const verify = await browser.newPage();
    try {
      await verify.goto(pathToFileURL(videoPath).href);
      const seconds = await verify.evaluate(async () => {
        const v = document.querySelector('video');
        if (v.readyState < 1) await new Promise(r => v.addEventListener('loadedmetadata', r, {once: true}));
        return v.duration;
      });
      assert.ok(seconds > 1, `only ${seconds} s saved`);
    } finally { await verify.close(); }
  } finally { await ctx.close(); }
});

test('a tab that crashes while recording still saves the video and plan, without hanging', {timeout: 60000}, async () => {
  const ctx = await browser.newContext({viewport: {width: 640, height: 480}});
  const page = await ctx.newPage();
  const videoPath = join(dir, 'crashed.mp4'), planPath = join(dir, 'crashed.json');
  try {
    const plan = {fps: 30, viewport: {width: 640, height: 480}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath, capture});
    const busy = join(dir, 'busy-crash.html');
    await writeFile(busy, '<button>Go</button><p id=t></p><script>setInterval(() => t.textContent = performance.now(), 30)</script>');
    await page.goto(pathToFileURL(busy).href);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Go'}).click();
    await page.waitForTimeout(4000);
    page.goto('chrome://crash').catch(() => {});
    const started = Date.now();
    const result = await done;
    assert.ok(Date.now() - started < 30000, `saving took ${(Date.now() - started) / 1000} s`);
    assert.match(result.cutShort, /crashed/);
    assert.ok((await readFile(videoPath)).length > 1000);
    assert.ok(JSON.parse(await readFile(planPath, 'utf8')).steps.some(s => s.action === 'click'));
  } finally { await ctx.close().catch(() => {}); }
});

test('closing the tab before recording starts saves nothing and says so', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const videoPath = join(dir, 'never.mp4');
  try {
    const {done} = await liveRecording({ctx, page, videoPath, plan: {fps: 30, viewport: {width: 640, height: 480}}});
    await page.goto('about:blank');
    await page.close();
    await assert.rejects(done, /closed before recording started/);
    assert.equal(existsSync(videoPath), false);
  } finally { await ctx.close(); }
});

test('live shortcut works in focused iframes across navigation', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const first = join(dir, 'live-frame-first.html'), second = join(dir, 'live-frame-second.html');
  try {
    const html = '<iframe srcdoc="<input>"></iframe>';
    await writeFile(first, html);
    await writeFile(second, html);
    const {done} = await liveRecording({ctx, page, videoPath: join(dir, 'frame.mp4'),
      startRecording: fakeRecorder,
      plan: {fps: 30, viewport: {width: 640, height: 480}}});
    await page.goto(pathToFileURL(first).href);
    const field = page.frameLocator('iframe').locator('input');
    await field.focus();
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    assert.equal(await field.inputValue(), '');
    await page.goto(pathToFileURL(second).href);
    await page.frameLocator('iframe').locator('input').focus();
    await doubleShift(page);
    await done;
  } finally { await ctx.close(); }
});

test('text a bot check puts in its own frame is not recorded as typing', async () => {
  // As DataDome's check does: a script in a frame the person never touched types into a box there.
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const file = join(dir, 'bot-typing.html'), probe = join(dir, 'bot-probe.html');
  const planPath = join(dir, 'bot-typing.json');
  try {
    await writeFile(probe, `<div contenteditable></div><script>
      setTimeout(() => { const d = document.querySelector('div'); d.focus(); document.execCommand('insertText', false, 'abc  ghi'); }, 1500);
      </script>`);
    await writeFile(file, `<input aria-label="Name"><iframe title="Verification system" src="bot-probe.html"></iframe>`);
    const plan = {fps: 30, viewport: {width: 640, height: 480}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'bot-typing.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(pathToFileURL(file).href);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByLabel('Name').pressSequentially('Ann', {delay: 40});
    await page.waitForTimeout(2500);
    await page.mainFrame().evaluate(() => document.querySelector('input').focus());
    await doubleShift(page);
    await done;
    const typed = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action === 'type');
    assert.deepEqual(typed.map(s => s.text), ['Ann'], JSON.stringify(typed));
  } finally { await ctx.close(); }
});

test('the shortcut works in a frame the site writes itself, as bot checks do', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const file = join(dir, 'live-written-frame.html');
  try {
    await writeFile(file, `<iframe id=b></iframe><script>
      const d = document.getElementById('b').contentDocument; d.open(); d.write('<input id=j>'); d.close();</script>`);
    const {done} = await liveRecording({ctx, page, videoPath: join(dir, 'written-frame.mp4'), startRecording: fakeRecorder,
      plan: {fps: 30, viewport: {width: 640, height: 480}}});
    await page.goto(pathToFileURL(file).href);
    await page.frameLocator('#b').locator('input').click();
    await page.waitForTimeout(700);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await doubleShift(page);
    await done;
  } finally { await ctx.close(); }
});

test('links, forms and scripts that open a new tab stay in the recorded tab', async () => {
  const servers = [];
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    const pages = {'/one-tab-target.html': '<h1>Arrived</h1>', '/one-tab.html': `
      <a href="one-tab-target.html?link" target="_blank">Blank link</a>
      <a href="one-tab-target.html?named" target="somewhere">Named link</a>
      <form action="one-tab-target.html" target="_blank"><input name="form" value="1"><button>Send</button></form>
      <button onclick="window.open('one-tab-target.html?open', '_blank', 'noopener')">Open</button>
      <button onclick="const w = window.open(); w.location = location.origin + '/one-tab-target.html?later'">Open later</button>
      <a href="one-tab-target.html?middle">Middle</a>
      <button onclick="window.open('one-tab-target.html?popup', 'signin', 'width=400,height=400')">Sign in</button>`};
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end(pages[new URL(req.url, 'http://x').pathname] ?? '');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const start = `http://127.0.0.1:${server.address().port}/one-tab.html`;
    await ctx.addInitScript(oneTabInit);
    let recording = true;
    keepInOneTab(ctx, page, {active: () => recording});
    const onlyOneTab = async what => {
      for (let i = 0; i < 50 && ctx.pages().length > 1; i++) await page.waitForTimeout(100);
      assert.equal(ctx.pages().length, 1, `${what} left another tab open`);
    };
    const tries = [
      ['link', 'Blank link', 'link', {}], ['link', 'Named link', 'named', {}], ['button', 'Send', 'form=1', {}],
      ['button', 'Open', 'open', {}], ['button', 'Open later', 'later', {}], ['link', 'Middle', 'middle', {button: 'middle'}],
    ];
    for (const [role, name, query, options] of tries) {
      await page.goto(start);
      await page.getByRole(role, {name, exact: true}).click(options);
      await page.waitForURL(u => u.search.includes(query), {timeout: 10000}).catch(error => { throw new Error(`${name}: ${error.message.split('\n')[0]} (at ${page.url()}, ${ctx.pages().length} tabs)`); });
      assert.equal(await page.locator('h1').innerText(), 'Arrived', name);
      await onlyOneTab(name);
    }
    // A sized pop-up window, such as a sign-in window, is left open: closing it would break the site.
    await page.goto(start);
    const [popup] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', {name: 'Sign in'}).click()]);
    await page.waitForTimeout(1500);
    assert.ok(!popup.isClosed(), 'the pop-up window stays open');
    assert.equal(page.url(), start);
    await popup.close();
    // Before recording starts (signing in, say), a new tab is left as it is.
    recording = false;
    await page.getByRole('link', {name: 'Middle'}).click({button: 'middle'});
    await page.waitForTimeout(1500);
    assert.equal(ctx.pages().length, 2);
    assert.equal(page.url(), start);
  } finally {
    await ctx.close();
    for (const server of servers) server.close();
  }
});

test('only a quick double Shift starts recording, not typing or Shift-clicking', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    const {done} = await liveRecording({ctx, page, videoPath: join(dir, 'double-shift.mp4'),
      startRecording: fakeRecorder,
      plan: {fps: 30, viewport: {width: 640, height: 480}}});
    const file = join(dir, 'double-shift.html');
    await writeFile(file, '<input><button>Go</button>');
    await page.goto(pathToFileURL(file).href);
    const field = page.locator('input');
    await field.click();
    // Capitals: Shift, a letter, Shift, a letter.
    await page.keyboard.type('Hello World ABC');
    await page.keyboard.press('Shift+A');
    await page.keyboard.press('Shift+B');
    // Shift-clicking twice.
    await page.keyboard.down('Shift');
    await page.getByRole('button', {name: 'Go'}).click();
    await page.keyboard.up('Shift');
    await page.keyboard.down('Shift');
    await page.getByRole('button', {name: 'Go'}).click();
    await page.keyboard.up('Shift');
    // Two Shift presses far apart.
    await page.keyboard.press('Shift');
    await page.waitForTimeout(700);
    await page.keyboard.press('Shift');
    // Holding Shift down (the key repeats).
    await page.waitForTimeout(500);
    await page.keyboard.down('Shift');
    await page.keyboard.down('Shift');
    await page.keyboard.up('Shift');
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__standInLiveState()), 'ready');
    assert.equal(await field.inputValue(), 'Hello World ABCAB');
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await doubleShift(page);
    await done;
  } finally { await ctx.close(); }
});

// Runs the CLI against a page from `html`, in headless Chrome it can reach, until it is ready to record.
// With `elsewhere`, the CLI starts in another folder and is told where to save, the way the VS Code extension
// starts it when no folder is open.
// The demo a recording made: stand-in/<name>/ and the files in it.
async function demoIn(cwd) {
  const [name] = (await readdir(join(cwd, 'stand-in'))).filter(n => !n.startsWith('.'));
  const folder = join(cwd, 'stand-in', name);
  return {name, folder, plan: join(folder, `${name}-plan.json`), video: join(folder, `${name}.mp4`),
    footage: join(folder, '.footage.mp4'), timeline: join(folder, '.timeline.json')};
}

async function liveCli(name, html, extraArgs = [], {elsewhere = false, status, nextDemo, before} = {}) {
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const portServer = createServer();
  await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
  const port = portServer.address().port;
  await new Promise((resolve, reject) => portServer.close(error => error ? reject(error) : resolve()));
  const cwd = join(dir, name), wrapper = join(dir, `${name}-chrome`);
  await mkdir(cwd);
  if (nextDemo) { await mkdir(join(cwd, 'stand-in'), {recursive: true}); await writeFile(join(cwd, 'stand-in', '.next-demo.json'), JSON.stringify(nextDemo)); }
  await before?.(cwd);
  const chrome = await findChrome(process.env.CHROME_PATH);
  const quoted = `'${chrome.replaceAll("'", "'\\''")}'`;
  await writeFile(wrapper, `#!/bin/sh\nexec ${quoted} --headless=new --remote-debugging-port=${port} "$@"\n`, {mode: 0o755});
  const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), url, '--chrome', wrapper, ...extraArgs],
    {cwd: elsewhere ? await mkdtemp(join(dir, 'start-')) : cwd, stdio: ['ignore', 'pipe', 'pipe'],
      env: {...process.env, ...(elsewhere ? {STAND_IN_FOLDER: cwd} : {}), ...(status ? {STAND_IN_STATUS: status} : {})}});
  const run = {child, url, cwd, output: '', connected: null, exited: once(child, 'close'),
    async close() {
      if (child.exitCode === null) child.kill('SIGKILL');
      await run.connected?.close().catch(() => {});
      await new Promise(resolve => server.close(() => resolve()));
    }};
  let timer;
  const ready = new Promise(resolve => {
    const read = data => { run.output += data; if (/Press Shift twice, quickly, in the page to start/i.test(run.output)) resolve(); };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
  });
  try {
    await Promise.race([ready,
      run.exited.then(([code]) => { throw new Error(`CLI exited before opening the site (${code}): ${run.output}`); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`CLI did not become ready: ${run.output}`)), 20000); })]);
  } catch (error) { await run.close(); throw error; } finally { clearTimeout(timer); }
  run.connected = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  run.page = run.connected.contexts()[0].pages().find(p => p.url() === url);
  assert.ok(run.page, 'The recorded page was not opened');
  return run;
}

test('the one-command CLI saves both files', {skip: process.platform === 'win32', timeout: 60000}, async () => {
  const run = await liveCli('cli', '<button onclick="this.textContent=\'Clicked\'">Click me</button>');
  const {page, cwd, url} = run;
  try {
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Click me'}).click();
    await page.waitForTimeout(1000);
    await doubleShift(page);
    const [code] = await run.exited;
    const output = run.output;
    assert.equal(code, 0, output);
    // Everything in stand-in/, in a folder for the demo named after the site and the local time: one video
    // and its plan, and Stand-in's hidden working files (the footage captions are added to, and its timeline).
    const demo = await demoIn(cwd);
    assert.match(demo.name, /^127\.0\.0\.1-\d{4}-\d\d-\d\d-\d\d-\d\d$/);
    assert.deepEqual((await readdir(demo.folder)).sort(),
      ['.footage.mp4', '.timeline.json', '.video.json', `${demo.name}-plan.json`, `${demo.name}.mp4`]);
    assert.deepEqual(JSON.parse(await readFile(join(demo.folder, '.video.json'), 'utf8')), {file: `${demo.name}.mp4`, captions: false});
    assert.deepEqual((await readdir(join(cwd, 'stand-in'))).sort(), ['.sessions', demo.name]);
    const videoBytes = await readFile(demo.video);
    assert.ok(videoBytes.length > 1000);
    // Converted to H.264 so QuickTime on Intel Macs and other older players can open it.
    assert.ok(videoBytes.includes('avcC') && !videoBytes.includes('av1C'), 'The video was not converted to H.264');
    // The H.264 level must allow 60 fps at this size (level 3.1 here), or strict players refuse or stutter.
    assert.ok(videoBytes[videoBytes.indexOf('avcC') + 7] >= 31, 'H.264 level too low for 60 fps');
    // Where everything went, in full, so it can be found from anywhere.
    const real = await realpath(cwd);
    const there = join(real, 'stand-in', demo.name);
    assert.ok(output.includes(`The video will be saved in ${there}`), output);
    assert.ok(output.includes(`Your video is ready: ${join(there, `${demo.name}.mp4`)}`), output);
    assert.ok(output.includes(`Plan: ${join(there, `${demo.name}-plan.json`)}`), output);
    const plan = JSON.parse(await readFile(demo.plan, 'utf8'));
    assert.equal(plan.profileDir, '../.sessions/stand-in');
    assert.equal(plan.url, url);
    assert.ok(plan.steps.some(s => s.action === 'click' && s.target?.name === 'Click me'));
  } finally { await run.close(); }
});

test('a demo being planned is recorded into its own folder, beside its script', {skip: process.platform === 'win32', timeout: 60000}, async () => {
  const name = 'example.net-2026-12-13-07-30', script = '# Script: Spring launch\n\n1. "Here\'s the report." *the report*\n';
  const run = await liveCli('planned', '<button>Report</button>', ['--demo', name], {before: async cwd => {
    await mkdir(join(cwd, 'stand-in', name), {recursive: true});
    await writeFile(join(cwd, 'stand-in', name, `${name}-script.md`), script);
  }});
  const {page, cwd} = run;
  try {
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Report'}).click();
    await page.waitForTimeout(800);
    await doubleShift(page);
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    const folder = join(cwd, 'stand-in', name);
    assert.deepEqual((await readdir(join(cwd, 'stand-in'))).filter(f => !f.startsWith('.')), [name], 'no second demo folder');
    const files = await readdir(folder);
    for (const file of [`${name}-script.md`, `${name}-plan.json`, `${name}.mp4`]) assert.ok(files.includes(file), files.join(', '));
    assert.equal(await readFile(join(folder, `${name}-script.md`), 'utf8'), script, 'the script is left as it was');
    // Recorded once, it's no longer being planned: another recording starts a demo of its own.
    const again = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), run.url, '--demo', name], {cwd, encoding: 'utf8'});
    assert.match(again.stderr, /already has a recording\. Record without --demo to start a new demo\./);
  } finally { await run.close(); }
});

test('a link that opens a new tab is recorded and re-recorded in the same tab', {skip: process.platform === 'win32', timeout: 90000}, async () => {
  const run = await liveCli('new-tab', `<script>document.write(location.search.includes('next')
    ? '<h1>Second page</h1><input aria-label="Notes">'
    : '<a href="/?next" target="_blank">Read more</a>')</script>`);
  const {page, cwd} = run;
  try {
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('link', {name: 'Read more'}).click();
    await page.waitForURL(u => u.search.includes('next'));
    assert.equal(page.context().pages().length, 1, 'the link opened in the recorded tab');
    await page.getByRole('textbox', {name: 'Notes'}).fill('');
    await page.getByRole('textbox', {name: 'Notes'}).pressSequentially('hello', {delay: 40});
    await page.waitForTimeout(1000);
    await doubleShift(page);
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    const {plan: planPath} = await demoIn(cwd);
    const plan = JSON.parse(await readFile(planPath, 'utf8'));
    assert.ok(plan.steps.some(s => s.action === 'click' && s.target?.name === 'Read more'));
    assert.ok(plan.steps.some(s => s.action === 'type' && s.text === 'hello'));
    // Re-recording follows the link in the same tab too, so the typing step finds its box.
    const rerecorded = join(cwd, 'rerecorded.mp4');
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless',
      '--output', rerecorded], {cwd, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const [rerecordCode] = await once(child, 'close');
    assert.equal(rerecordCode, 0, output);
    assert.match(output, /Your video is ready/);
  } finally { await run.close(); }
});

test('links in menus that open on hover or click are recorded and re-recorded', {skip: process.platform === 'win32', timeout: 120000}, async () => {
  // Three common menus: CSS hover, a script on mouseenter, and a click toggle. Each item leads to a page
  // that says which link was followed.
  const html = `<style>
      nav > div { display: inline-block; position: relative; margin-right: 40px; }
      .menu { display: none; position: absolute; top: 100%; left: 0; background: #eee; padding: 8px; }
      .css:hover .menu, .open .menu { display: block; }
    </style>
    <script>
      if (location.search) document.write('<h1>Arrived at ' + location.search.slice(1) + '</h1>');
    </script>
    <nav>
      <div class="css"><a href="/?products">Products</a><div class="menu"><a href="/?laptops">Laptops</a></div></div>
      <div class="js"><a href="/?planning">Planning</a><div class="menu"><a href="/?stores">Find a Store</a></div></div>
      <div class="toggle"><button aria-expanded="false" aria-controls="more">More</button><div id="more" class="menu"><a href="/?help">Help center</a></div></div>
    </nav>
    <script>
      const js = document.querySelector('.js');
      js.addEventListener('mouseenter', () => setTimeout(() => js.classList.add('open'), 150));
      js.addEventListener('mouseleave', () => js.classList.remove('open'));
      const toggle = document.querySelector('.toggle');
      toggle.querySelector('button').addEventListener('click', e => {
        toggle.classList.toggle('open');
        e.currentTarget.setAttribute('aria-expanded', toggle.classList.contains('open'));
      });
    </script>`;
  const run = await liveCli('menus', html);
  const {page, cwd, url} = run;
  try {
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    // Point at "Planning", wait for its menu, then click inside it.
    await page.getByRole('link', {name: 'Planning'}).hover();
    await page.getByRole('link', {name: 'Find a Store'}).click();
    await page.waitForURL(u => u.search === '?stores');
    await page.waitForTimeout(800);
    await doubleShift(page);
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    const {plan: planPath} = await demoIn(cwd);
    const plan = JSON.parse(await readFile(planPath, 'utf8'));
    const kinds = plan.steps.filter(s => s.action !== 'wait').map(s => `${s.action} ${s.target?.name}`);
    assert.deepEqual(kinds, ['hover Planning', 'click Find a Store']);

    const rehearse = async steps => {
      await writeFile(planPath, JSON.stringify({...plan, url, steps}));
      const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless',
        '--rehearse', '--confirm-signed-in'], {cwd, stdio: ['ignore', 'pipe', 'pipe']});
      let output = '';
      child.stdout.on('data', data => { output += data; });
      child.stderr.on('data', data => { output += data; });
      const [rerecordCode] = await once(child, 'close');
      return {code: rerecordCode, output};
    };
    const check = arrived => ({action: 'waitFor', target: {role: 'heading', name: `Arrived at ${arrived}`}, timeout: 5000});
    // As recorded.
    let result = await rehearse([...plan.steps, check('stores')]);
    assert.equal(result.code, 0, result.output);
    // Plans without the "point at" step (recorded before this fix) find the menu themselves: hover menus
    // by pointing at their nav item, and a click toggle by clicking it.
    for (const [name, arrived] of [['Find a Store', 'stores'], ['Laptops', 'laptops'], ['Help center', 'help']]) {
      result = await rehearse([{action: 'click', target: {role: 'link', name}}, check(arrived)]);
      assert.equal(result.code, 0, `${name}: ${result.output}`);
      assert.match(result.output, /opening the menu/);
    }
  } finally { await run.close(); }
});

test('a step that only looks is run again when the page moves on partway through it', {timeout: 90000}, async () => {
  // As on AccuWeather: a search loads its results page a moment late, in the middle of the next step.
  const tall = '<div style="height:3000px"></div><p id="end">End</p>';
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url.startsWith('/results') ? `<h1>Results</h1>${tall}`
      : `<button onclick="setTimeout(() => location.href = '/results', 1500)">Search</button>${tall}`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cwd = join(dir, 'late-nav');
  try {
    await mkdir(cwd, {recursive: true});
    const planPath = join(cwd, 'late.json');
    await writeFile(planPath, JSON.stringify({url: `http://127.0.0.1:${server.address().port}/`, viewport: {width: 640, height: 480},
      steps: [{action: 'click', target: {role: 'button', name: 'Search'}, pauseAfter: 0},
        {action: 'scroll', to: {css: '#end'}, duration: 2500},
        {action: 'waitFor', target: {role: 'heading', name: 'Results'}, timeout: 5000}]}));
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless', '--rehearse'],
      {cwd, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0, output);
  } finally { server.close(); }
});

test('scrolling reaches the element, on a site with smooth scrolling, whether the plan says "to" or "target"', {timeout: 90000}, async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<style>html { scroll-behavior: smooth; }</style><h1>Top</h1><div style="height:4000px"></div><p id="end">End</p>' +
      '<div style="height:2000px"></div>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cwd = join(dir, 'smooth-scroll');
  const reached = "if (Math.abs(document.getElementById('end').getBoundingClientRect().top - innerHeight / 2) > innerHeight / 2) throw new Error('not scrolled to End: ' + scrollY)";
  try {
    await mkdir(cwd, {recursive: true});
    const planPath = join(cwd, 'smooth.json');
    await writeFile(planPath, JSON.stringify({url: `http://127.0.0.1:${server.address().port}/`, viewport: {width: 640, height: 480},
      steps: [{action: 'scroll', target: {css: '#end'}, duration: 600}, {action: 'evaluate', js: reached},
        {action: 'scroll', to: {role: 'heading', name: 'Top'}, duration: 600},
        {action: 'evaluate', js: "if (scrollY > 50) throw new Error('not back at the top: ' + scrollY)"},
        {action: 'scroll', to: {css: '#end'}, duration: 600}, {action: 'evaluate', js: reached}]}));
    // Not spawnSync: it would stop this test's own server from answering.
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless', '--rehearse'],
      {cwd, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0, output);
  } finally { server.close(); }
});

test('recording works on a page that removes every listener while loading', {skip: process.platform === 'win32', timeout: 90000}, async () => {
  // document.open() removes all of the window's listeners, Stand-in's included; Stand-in puts them back.
  const run = await liveCli('relisten', `<script>
      addEventListener('load', () => setTimeout(() => {
        document.open();
        document.write('<button onclick="this.textContent = \\'Clicked\\'">Click me</button>');
        document.close();
      }, 300));
    </script>`);
  const {page, cwd} = run;
  try {
    await page.getByRole('button', {name: 'Click me'}).waitFor();
    await page.waitForTimeout(1500);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Click me'}).click();
    await page.waitForTimeout(800);
    await doubleShift(page);
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    const plan = JSON.parse(await readFile((await demoIn(cwd)).plan, 'utf8'));
    assert.ok(plan.steps.some(s => s.action === 'click' && s.target?.name === 'Click me'), JSON.stringify(plan.steps));
  } finally { await run.close(); }
});

test('recording and re-recording work on a site that switches off eval', {skip: process.platform === 'win32', timeout: 90000}, async () => {
  // Like americanexpress.com, which replaces eval with one that throws.
  const run = await liveCli('no-eval', `<script>window.eval = function monkeypatchedEval() { throw new Error('eval is disabled'); };</script>
    <button onclick="this.textContent = 'Clicked'">Click me</button>`);
  const {page, cwd} = run;
  try {
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Click me'}).click();
    await page.waitForTimeout(800);
    await doubleShift(page);
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    assert.doesNotMatch(run.output, /eval is disabled/);
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', (await demoIn(cwd)).plan,
      '--headless', '--rehearse'], {cwd, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    child.stderr.on('data', data => { output += data; });
    const [rerecordCode] = await once(child, 'close');
    assert.equal(rerecordCode, 0, output);
  } finally { await run.close(); }
});

test('Ctrl+C while recording saves the video and plan instead of losing them', {skip: process.platform === 'win32', timeout: 60000}, async () => {
  const run = await liveCli('ctrl-c', '<button onclick="this.textContent=\'Clicked\'">Click me</button>', [],
    {elsewhere: true});
  try {
    await doubleShift(run.page);
    await waitForLiveState(run.page, 'recording');
    await run.page.getByRole('button', {name: 'Click me'}).click();
    await run.page.waitForTimeout(4000);
    run.child.kill('SIGINT');
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    assert.match(run.output, /Stopped with Ctrl\+C\. Saving what was recorded/);
    assert.match(run.output, /Your video is ready/);
    const demo = await demoIn(run.cwd);
    assert.ok((await readFile(demo.video)).includes('avcC'));
    const plan = JSON.parse(await readFile(demo.plan, 'utf8'));
    assert.ok(plan.steps.some(s => s.target?.name === 'Click me'));
  } finally { await run.close(); }
});

test('quitting Chrome while recording keeps the video', {skip: process.platform === 'win32', timeout: 60000}, async () => {
  const run = await liveCli('quit-chrome', '<p id=t></p><script>setInterval(() => t.textContent = Date.now(), 30)</script>');
  try {
    await doubleShift(run.page);
    await waitForLiveState(run.page, 'recording');
    await run.page.waitForTimeout(5000); // Chrome hands over the video in pieces every few seconds
    const cdp = await run.connected.newBrowserCDPSession();
    await cdp.send('Browser.close').catch(() => {});
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    assert.match(run.output, /(tab|Chrome) was closed\. Saving what was recorded/);
    assert.match(run.output, /Your video is ready/);
    assert.ok((await readFile((await demoIn(run.cwd)).video)).includes('avcC'));
  } finally { await run.close(); }
});

test('one capture saves a video and a plan that can be re-recorded after signed-in preparation', {timeout: 90000}, async () => {
  let actionCount = 0;
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; require-trusted-types-for 'script'");
    if (req.url === '/acted') { actionCount++; res.end('ok'); return; }
    if (req.url === '/frame') {
      res.end('<label>Message <input></label><button onclick="fetch(\'/acted\')">Send</button>');
      return;
    }
    if (req.url === '/next') {
      res.end('<iframe id="demo-frame" src="/frame"></iframe>');
      return;
    }
    res.end(req.headers.cookie?.includes('session=test')
      ? '<p>Signed in</p><input placeholder="Preparation"><a href="/next">Next</a>'
      : '<p>Sign in</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const profileDir = join(dir, 'combined-session');
  try {
    const ctx = await chromium.launchPersistentContext(profileDir, {
      executablePath: await findChrome(process.env.CHROME_PATH), headless: true,
      viewport: {width: 640, height: 480},
    });
    const page = ctx.pages()[0];
    const planPath = join(dir, 'combined.json'), videoPath = join(dir, 'combined.mp4');
    let saved;
    try {
      const plan = {fps: 30, viewport: {width: 640, height: 480}};
      const capture = await liveCapture({ctx, page, plan, planPath, profileDir});
      const {done} = await liveRecording({ctx, page, plan, videoPath, capture});
      await page.goto(`${url}/sign-in`);
      await ctx.addCookies([{name: 'session', value: 'test', url, expires: Date.now() / 1000 + 300}]);
      await page.goto(`${url}/start`);
      await page.getByPlaceholder('Preparation').fill('exclude me');
      await doubleShift(page);
      await waitForLiveState(page, 'recording');
      await page.getByRole('link', {name: 'Next'}).click();
      const frame = page.frameLocator('#demo-frame');
      await frame.getByLabel('Message').click();
      await frame.getByLabel('Message').fill('hello');
      await frame.getByRole('button', {name: 'Send'}).click();
      await page.waitForTimeout(1000);
      await doubleShift(page);
      await done;
      assert.ok((await readFile(videoPath)).length > 1000);
      saved = JSON.parse(await readFile(planPath, 'utf8'));
      assert.equal(saved.url, `${url}/start`);
      assert.equal(saved.profileDir, 'combined-session');
      assert.ok(saved.steps.some(s => s.action === 'click' && s.target?.name === 'Next'));
      assert.ok(saved.steps.some(s => s.action === 'type' && s.target?.frame === '#demo-frame' && s.text === 'hello' && s.clear));
      assert.ok(saved.steps.some(s => s.action === 'click' && s.target?.frame === '#demo-frame' && s.target?.name === 'Send'));
      assert.doesNotMatch(JSON.stringify(saved.steps), /exclude me|"Shift"/);
      saved.steps.unshift(
        {action: 'caption', text: 'A re-recorded caption'},
        {action: 'highlight', target: {role: 'link', name: 'Next'}, ms: 1000},
      );
    } finally { await ctx.close(); }
    const script = join(root, 'tools/recorder/record.mjs');
    // A plan you recorded is re-recorded without being asked to confirm it, edited or not; one from elsewhere is
    // asked about.
    // (Not spawnSync: this process is also the web server the re-recording needs.)
    const rehearse = async () => {
      const child = spawn(process.execPath, [script, 'effects', planPath, '--headless', '--rehearse'], {stdio: ['ignore', 'pipe', 'pipe']});
      let output = '';
      child.stderr.on('data', data => { output += data; });
      const [code] = await once(child, 'close');
      return {code, output};
    };
    const asRecorded = await rehearse();
    assert.equal(asRecorded.code, 0, asRecorded.output);
    await writeFile(planPath, JSON.stringify(saved));
    const edited = await rehearse();
    assert.equal(edited.code, 0, edited.output);
    const fromElsewhere = join(dir, 'from-a-colleague.json');
    await writeFile(fromElsewhere, JSON.stringify(saved));
    const refused = spawnSync(process.execPath, [script, 'effects', fromElsewhere, '--headless', '--rehearse'], {encoding: 'utf8'});
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /didn't record this plan here.*\n.*explicit approval/);
    const rerecordVideo = join(dir, 'rerecorded.mp4');
    const child = spawn(process.execPath, [script, 'effects', planPath, '--headless', '--confirm-signed-in', '--output', rerecordVideo],
      {stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0, output);
    const video = await readFile(rerecordVideo);
    assert.ok(video.length > 1000);
    const check = await browser.newPage();
    try {
      const darkPixels = await check.evaluate(async data => {
        const video = document.createElement('video');
        video.src = `data:video/mp4;base64,${data}`;
        await new Promise((resolve, reject) => {
          video.onloadedmetadata = resolve;
          video.onerror = () => reject(new Error('Re-recorded MP4 could not be decoded'));
        });
        video.currentTime = 4; // after the three-second hold on the first page
        await new Promise(resolve => { video.onseeked = resolve; });
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        const context = canvas.getContext('2d');
        context.drawImage(video, 0, 0);
        const pixels = context.getImageData(canvas.width * 0.3, canvas.height * 0.85,
          canvas.width * 0.4, canvas.height * 0.1).data;
        let dark = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 80 && pixels[i + 1] < 80 && pixels[i + 2] < 80) dark++;
        return dark;
      }, video.toString('base64'));
      assert.ok(darkPixels > 200, `Re-recorded caption was not visible (${darkPixels} dark pixels)`);
    } finally { await check.close(); }
    // Still not asked about after another re-recording.
    const again = await rehearse();
    assert.equal(again.code, 0, again.output);
    assert.equal(actionCount, 5); // recording, the rehearsals of the recorded and edited plan, the re-recording, the last rehearsal
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('a plan save failure leaves the video intact and reports failure', async () => {
  const ctx = await browser.newContext({viewport: {width: 640, height: 480}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'existing-plan.json'), videoPath = join(dir, 'plan-failure.mp4');
  await writeFile(planPath, 'keep');
  try {
    const plan = {fps: 30, viewport: {width: 640, height: 480}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath, capture,
      startRecording: fakeRecorder});
    await page.goto('about:blank');
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await doubleShift(page);
    await assert.rejects(done, /EEXIST/);
    assert.equal(await readFile(videoPath, 'utf8'), 'video');
    assert.equal(await readFile(planPath, 'utf8'), 'keep');
  } finally { await ctx.close(); }
});

test('the CLI refuses to overwrite an existing video', async () => {
  const output = join(dir, 'existing.mp4');
  await writeFile(output, 'keep');
  const result = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'),
    'https://example.com', '--output', output], {encoding: 'utf8', cwd: dir});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /already exists/);
  assert.equal(await readFile(output, 'utf8'), 'keep');
});

test('the installed symlink runs the CLI', async () => {
  const link = join(dir, 'stand-in');
  await symlink(join(root, 'tools/recorder/record.mjs'), link);
  const result = spawnSync(process.execPath, [link, '--help'], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /stand-in <website>/);
});

test('obsolete plans are rejected without changing their files', async () => {
  const planPath = join(dir, 'old-plan.json');
  const original = JSON.stringify({extends: 'old-site.json', steps: []});
  await writeFile(planPath, original);
  const result = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath], {encoding: 'utf8'});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must contain a URL|Unsupported plan fields/);
  assert.equal(await readFile(planPath, 'utf8'), original);
});

test('captured passwords are replaced by placeholders', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const planPath = join(dir, 'password-plan.json');
  try {
    const pagePath = join(dir, 'password.html');
    await writeFile(pagePath, '<label>Password <input type="password"></label>');
    const plan = {fps: 30, viewport: {width: 640, height: 480}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'password-video.mp4'), capture,
      startRecording: fakeRecorder});
    await page.goto(pathToFileURL(pagePath).href);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByLabel('Password').fill('secret-password');
    await doubleShift(page);
    await done;
    const contents = await readFile(planPath, 'utf8');
    assert.doesNotMatch(contents, /secret-password/);
    assert.match(contents, /SET-ME: password/);
    const result = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath], {encoding: 'utf8'});
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /uncaptured password/);
  } finally { await ctx.close(); }
});

test('pauses after a submitted question become waits for the answer', () => {
  const box = {placeholder: 'Ask a question'}, link = {role: 'link', name: 'Next'};
  const build = (events, endGap = 1000) => {
    const b = new StepBuilder();
    let t = 1000;
    for (const [dt, ev] of events) {
      t += dt;
      b.add({...ev, t}, null);
    }
    return b.finish(t + endGap);
  };
  const ask = [[0, {kind: 'input', target: box, value: 'How do I open an account?'}], [300, {kind: 'enter', target: box}],
    [5, {kind: 'input', target: box, value: 'How do I open an account?\n'}]];
  // Enter, then a 9 s pause, then a click: the pause follows the answer.
  let steps = build([...ask, [9000, {kind: 'click', target: link}]]);
  assert.deepEqual(steps.map(s => s.action), ['type', 'waitForStable', 'click']);
  assert.deepEqual(steps[1].around, box);
  assert.equal(steps[1].minMs, 3000);
  assert.equal(steps.filter(s => s.action === 'type').length, 1);
  // A Send button after typing works the same way.
  steps = build([[0, {kind: 'input', target: box, value: 'Hi'}], [400, {kind: 'click', target: {role: 'button', name: 'Send'}}],
    [6000, {kind: 'click', target: link}]]);
  assert.deepEqual(steps.map(s => s.action), ['type', 'click', 'waitForStable', 'click']);
  // If the page navigated after submitting (a search, a form), keep a fixed wait.
  const b = new StepBuilder();
  b.add({kind: 'input', target: box, value: 'shoes', t: 1000}, null);
  b.add({kind: 'enter', target: box, t: 1300}, null);
  b.noteNavigation(1800);
  b.add({kind: 'click', target: link, t: 7300}, null);
  assert.deepEqual(b.finish(8000).map(s => s.action), ['type', 'wait', 'click']);
  // Signing in is not a question.
  steps = build([[0, {kind: 'input', target: {label: 'Password'}, value: '', secret: true}],
    [300, {kind: 'enter', target: {label: 'Password'}}], [6000, {kind: 'click', target: link}]]);
  assert.deepEqual(steps.map(s => s.action), ['type', 'wait', 'click']);
  // A pause at the end of the recording after a question also waits for the answer.
  steps = build(ask, 8000);
  assert.equal(steps.at(-1).action, 'waitForStable');
});

// A page with the things real sites throw at the recorder: a cookie banner, repeated links and test ids,
// web components (shadow DOM) with slotted labels, a code editor inside a component, a date-like <select>,
// an ad frame that doesn't scroll, a submit button, and a <body> class that sounds like a pop-up (as on Wikipedia).
const TRICKY_PAGE = `<!doctype html><meta charset="utf-8"><body class="overlay-banner-open">
<style>body{margin:0;font:16px sans-serif} .card{height:120px;border:1px solid #ccc;margin:8px}
  .cookie-banner{position:fixed;bottom:0;left:0;right:0;background:#eee;padding:12px}</style>
<div class="cookie-banner" id="cookies">We use cookies. <button onclick="cookies.remove()">Accept all</button></div>
<div id="cards">${[1, 2, 3].map(n => `<div class="card"><h3>Story ${n}</h3>
  <a href="#story-${n}" data-testid="card-link" onclick="document.body.dataset.story=${n}">Read more</a></div>`).join('')}</div>
<fancy-button id="launch">Launch</fancy-button>
<code-box></code-box>
<label>Period <select id="period"><option value="0">3pm Fri, Nov 20</option><option value="12">5pm Sat, Nov 21</option></select></label>
<form onsubmit="event.preventDefault(); document.body.dataset.saved = 1"><input type="submit" value="Save"></form>
<a href="#issues" onclick="document.body.dataset.issues = 1"><span aria-hidden="true">5k+</span> Issues <span>(5k+)</span></a>
<iframe id="ad" title="3rd party ad content" src="/ad" style="width:600px;height:200px;border:0"></iframe>
<iframe title="3rd party ad content" srcdoc="Another ad" style="width:100px;height:50px;border:0"></iframe>
<div style="height:3000px"></div>
<script>
customElements.define('fancy-button', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML =
    '<button aria-labelledby="l"><span id="l"><slot></slot></span></button>';
    this.shadowRoot.querySelector('button').onclick = () => { document.body.dataset.launched = (+document.body.dataset.launched || 0) + 1; }; }
});
customElements.define('code-box', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML =
    '<div class="editor"><div class="content" contenteditable="true" style="min-height:40px;border:1px solid #999"></div></div>'; }
});
</script>`;

test('going back in the browser, and typing in a box the site renames, are recorded as you did them', {timeout: 60000}, async () => {
  // As on some big sites: the search box's label changes once suggestions appear, and the browser's Back button
  // is used between pages.
  const ctx = await browser.newContext({viewport: {width: 800, height: 600}});
  const page = await ctx.newPage();
  const a = join(dir, 'history-a.html'), b = join(dir, 'history-b.html'), planPath = join(dir, 'history.json');
  try {
    await writeFile(a, `<input aria-label="Search the site" id="q"><p><a href="history-b.html">Open an account</a></p>
      <p><a href="#returns">Returns</a></p>
      <script>q.addEventListener('input', () => { if (q.value.length >= 2) { q.removeAttribute('aria-label'); q.placeholder = 'How can we help?'; } });</script>`);
    await writeFile(b, '<h1>Open your account</h1>');
    const plan = {fps: 30, viewport: {width: 800, height: 600}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'history.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(pathToFileURL(a).href);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByLabel('Search the site').click();
    await page.keyboard.type('How do returns work', {delay: 40});
    await page.getByRole('link', {name: 'Open an account'}).click();
    await page.waitForURL(/history-b/);
    await page.goBack();
    await page.waitForURL(/history-a/);
    await page.getByRole('link', {name: 'Returns'}).click();
    await page.waitForTimeout(300);
    // Back within the same page (the address changed, the page didn't).
    await page.goBack();
    await page.waitForTimeout(300);
    await doubleShift(page);
    await done;
    const steps = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action !== 'wait');
    assert.deepEqual(steps.map(s => [s.action, s.text ?? s.target?.name ?? s.url?.replace(/.*\//, '')]),
      [['type', 'How do returns work'], ['click', 'Open an account'], ['goto', 'history-a.html'], ['click', 'Returns'],
        ['goto', 'history-a.html']], JSON.stringify(steps));
    assert.deepEqual(steps[0].target, {role: 'textbox', name: 'Search the site'});
  } finally { await ctx.close(); }
});

test('typing another site\'s address mid-recording is recorded as going there, so a story can span sites', {timeout: 60000}, async () => {
  const site = name => createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<h1>${name}</h1><p><a href="/more">More from ${name}</a></p>`);
  });
  const first = site('First site'), second = site('Second site');
  await Promise.all([first, second].map(server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve))));
  const url = server => `http://127.0.0.1:${server.address().port}`;
  const ctx = await browser.newContext({viewport: {width: 800, height: 600}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'two-sites.json');
  try {
    const plan = {fps: 30, viewport: {width: 800, height: 600}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'two-sites.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(url(first) + '/');
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('link', {name: 'More from First site'}).click();
    await page.waitForURL(/more/);
    // As if typed in Chrome's address bar.
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Page.navigate', {url: url(second) + '/', transitionType: 'typed'});
    await page.getByRole('heading', {name: 'Second site'}).waitFor();
    await page.getByRole('link', {name: 'More from Second site'}).click();
    await page.waitForURL(/more/);
    // Back is recorded once, as before; the page it returns to isn't mistaken for a typed one.
    await page.goBack();
    await page.waitForTimeout(500);
    await doubleShift(page);
    await done;
    const steps = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action !== 'wait');
    assert.deepEqual(steps.map(s => [s.action, s.target?.name ?? s.url]),
      [['click', 'More from First site'], ['goto', url(second) + '/'], ['click', 'More from Second site'], ['goto', url(second) + '/']],
      JSON.stringify(steps));
    assert.equal(steps[1].note, 'captured: you typed this address');
  } finally { await ctx.close(); first.close(); second.close(); }
});

test('pointing that shows a tip or a menu is recorded even without a click', {timeout: 60000}, async () => {
  const html = `<p><a href="#plain">Just a link</a></p>
    <p><button aria-describedby="tip" id="info">Fees</button><span role="tooltip" id="tip" hidden>No fees on returns</span></p>
    <nav><ul style="list-style:none;padding:0"><li id="item"><a href="#plans">Plans</a>
      <ul id="menu" style="display:none;list-style:none"><li><a href="/basic">Basic</a></li><li><a href="/plus">Plus</a></li></ul></li></ul></nav>
    <p id="rest" style="margin-top:200px">Somewhere else</p>
    <script>
      info.addEventListener('pointerenter', () => tip.hidden = false);
      info.addEventListener('pointerleave', () => tip.hidden = true);
      item.addEventListener('pointerenter', () => menu.style.display = 'block');
      item.addEventListener('pointerleave', () => menu.style.display = 'none');
    </script>`;
  const ctx = await browser.newContext({viewport: {width: 800, height: 600}});
  const page = await ctx.newPage();
  const file = join(dir, 'pointing-shows.html'), planPath = join(dir, 'pointing-shows.json');
  try {
    await writeFile(file, html);
    const plan = {fps: 30, viewport: {width: 800, height: 600}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'pointing-shows.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(pathToFileURL(file).href);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    // Passing over a plain link, resting on it, shows nothing new: not a step.
    await page.getByRole('link', {name: 'Just a link'}).hover();
    await page.waitForTimeout(1200);
    await page.getByRole('button', {name: 'Fees'}).hover();
    await page.waitForTimeout(1200);
    await page.getByRole('link', {name: 'Plans'}).hover();
    await page.waitForTimeout(1200);
    await page.getByText('Somewhere else').hover();
    await page.waitForTimeout(500);
    await doubleShift(page);
    await done;
    const steps = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action !== 'wait');
    assert.deepEqual(steps, [{action: 'hover', target: {role: 'button', name: 'Fees'}, ms: 1000},
      {action: 'hover', target: {role: 'link', name: 'Plans'}, ms: 1000}], JSON.stringify(steps));
  } finally { await ctx.close(); }
});

test('pointing that opens a menu kept above the page until then is recorded', {timeout: 60000}, async () => {
  // As on some big sites: the menu is always there, parked above the top of the page, and moves into place when
  // the pointer arrives (on pointerenter, before mouseover).
  const html = `<ul style="list-style:none;margin:0;padding:10px"><li id="item" style="position:relative">
      <a href="#accounts" data-testid="AccountsTrade">Accounts &amp; Trade</a>
      <div id="menu" style="position:absolute;top:-1000px;left:0;background:#eee;padding:10px">
        <a href="/projects">Projects</a></div></li></ul>
    <script>
      const item = document.getElementById('item'), menu = document.getElementById('menu');
      item.addEventListener('pointerenter', () => { menu.style.top = '100%'; });
      item.addEventListener('pointerleave', () => { menu.style.top = '-1000px'; });
    </script>`;
  const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(req.url === '/' ? html : '<h1>Projects</h1>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'parked-menu.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'parked-menu.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByText('Accounts & Trade').hover();
    await page.waitForTimeout(400);
    await page.getByRole('link', {name: 'Projects'}).click();
    await page.waitForURL(/projects/);
    await page.waitForTimeout(300);
    await doubleShift(page);
    await done;
    const steps = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action !== 'wait');
    assert.deepEqual(steps.map(s => [s.action, s.target]), [['hover', {testId: 'AccountsTrade'}],
      ['click', {role: 'link', name: 'Projects', href: '/projects'}]], JSON.stringify(steps));
    // Pointing only to reach the click: re-recording carries on without it, since the click opens the menu itself.
    assert.equal(steps[0].optional, true, JSON.stringify(steps));
    // Re-recording opens the menu before clicking, even without the pointing step: a link parked off the page
    // can't be clicked where it is.
    const {Actor} = await import('../record.mjs');
    for (const run of [steps, steps.slice(1)]) {
      const rerecordPage = await ctx.newPage();
      await rerecordPage.goto(`http://127.0.0.1:${server.address().port}/`);
      const actor = new Actor(rerecordPage, {viewport: {width: 1000, height: 700}, pace: 'brisk'});
      for (const step of run) await actor.run(step, 5000);
      await rerecordPage.waitForURL(/projects/, {timeout: 3000});
      await rerecordPage.close();
    }
  } finally {
    await ctx.close();
    server.close();
  }
});

test('pointing that opens a big menu is recorded, past the items between it and the link', {timeout: 60000}, async () => {
  // As on Atlassian: the menu is drawn elsewhere, hidden until "Products" is pointed at, and the way to its
  // last link passes over many other items.
  const links = Array.from({length: 12}, (_, i) => `<a href="/app${i}" style="display:block;padding:6px">App ${i}</a>`).join('');
  const html = `<nav><a role="menuitem" href="#" id="products" style="display:inline-block;padding:10px">Products</a></nav>
    <div id="menu" style="visibility:hidden;position:absolute;top:50px;left:0;width:300px;background:#eee">${links}
      <a href="/software" style="display:block;padding:6px">See all apps</a></div>
    <script>document.getElementById('products').addEventListener('pointerenter', () => { menu.style.visibility = 'visible'; });</script>`;
  const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(req.url === '/' ? html : '<h1>Software</h1>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'big-menu.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'big-menu.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('menuitem', {name: 'Products'}).hover();
    await page.waitForTimeout(300);
    for (let i = 0; i < 12; i++) { await page.getByRole('link', {name: `App ${i}`, exact: true}).hover(); await page.waitForTimeout(30); }
    await page.getByRole('link', {name: 'See all apps'}).click();
    await page.waitForURL(/software/);
    await page.waitForTimeout(300);
    await doubleShift(page);
    await done;
    const steps = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action !== 'wait');
    assert.deepEqual(steps.map(s => [s.action, s.target]), [['hover', {role: 'menuitem', name: 'Products'}],
      ['click', {role: 'link', name: 'See all apps', href: '/software'}]], JSON.stringify(steps));
  } finally {
    await ctx.close();
    server.close();
  }
});

test('pointing that reveals a menu drawn elsewhere on the page is recorded, typing suggestions are not', {timeout: 60000}, async () => {
  // "Locations" draws its menu at the end of the page when pointed at, with nothing linking the two; the
  // search box shows suggestions as you type.
  const html = `<nav style="padding:10px"><button id="loc">Locations</button></nav>
    <input aria-label="Find" style="margin:10px"><div id="suggest"></div>
    <script>
      document.querySelector('#loc').addEventListener('mouseenter', () => {
        if (document.querySelector('.portal')) return;
        const menu = document.createElement('div');
        menu.className = 'portal';
        menu.style = 'position:absolute;top:40px;left:10px;background:#eee;padding:10px';
        menu.innerHTML = '<a href="#dallas" onclick="document.body.dataset.went = 1">Dallas</a>';
        document.body.append(menu);
      });
      document.querySelector('input').addEventListener('input', e => {
        document.querySelector('#suggest').innerHTML = '<a href="#s">' + e.target.value + ' help</a>';
      });
    </script>`;
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'portal-menu.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'portal-menu.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Locations'}).hover();
    await page.waitForTimeout(400);
    await page.getByRole('link', {name: 'Dallas'}).click();
    await page.waitForTimeout(300);
    await page.getByLabel('Find').click();
    await page.keyboard.type('get', {delay: 30});
    await page.waitForTimeout(400);
    await page.getByRole('link', {name: 'get help'}).click();
    await page.waitForTimeout(300);
    await doubleShift(page);
    await done;
    const steps = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action !== 'wait');
    assert.deepEqual(steps.map(s => `${s.action} ${s.target?.name ?? s.target?.label ?? ''}`.trim()),
      ['hover Locations', 'click Dallas', 'type Find', 'click get help'], JSON.stringify(steps));
  } finally {
    await ctx.close();
    server.close();
  }
});

test('links are found by where they go when names repeat or change', {timeout: 60000}, async () => {
  const pages = {
    '/': `<header><a href="/promo">Warnings</a></header>
      <main><a href="/warnings">Warnings</a> <a href="/dallas">Downtown Dallas Sunny 61°</a>
      <a role="presentation" href="/shop">Start Shopping</a>
      <a href="/start?_ga=2.1.2.3">Get started</a> <a href="/start/now?utm_source=nav&amp;id=5&amp;_ga=9.8.7">Get started</a>
      <p><a id="card-list-items_1-0" href="/small-gardens">Growing in Small Gardens: Key Benefits and Drawbacks for Long-Term Growers</a></p>
      <p>Call <a href="tel:18006982411">800-698-2411</a></p>
      <a href="/claims" style="display:block"><span aria-hidden="true" style="display:block">01</span><span style="display:block">Claims and appeals</span>
        <span style="display:block">Check your claim, decision review, or appeal status and much more besides</span></a>
      <a href="/ap/forgotpassword?openid.return_to=${'x'.repeat(400)}&amp;pageId=zappos">Password assistance</a></main>`,
  };
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    const path = new URL(req.url, 'http://x').pathname;
    res.end(pages[path] ?? `<h1>Arrived at ${path}</h1>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'links-by-address.json');
  try {
    // Recording keeps each link's address.
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'links-by-address.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(url);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('link', {name: 'Start Shopping'}).click();
    await page.waitForURL(/shop/);
    await page.goBack();
    await page.getByRole('link', {name: 'Get started'}).nth(1).click();
    await page.waitForURL(/start\/now/);
    await page.goBack();
    await page.getByRole('link', {name: /Small Gardens/}).click();
    await page.waitForURL(/small-gardens/);
    await page.goBack();
    await page.getByRole('link', {name: /Claims and appeals/}).click();
    await page.waitForURL(/claims/);
    await page.goBack();
    await page.getByRole('link', {name: 'Password assistance'}).click();
    await page.waitForURL(/forgotpassword/);
    await page.goBack();
    await page.locator('main').getByRole('link', {name: 'Warnings'}).click();
    await page.waitForURL(/warnings/);
    await page.waitForTimeout(300);
    await doubleShift(page);
    await done;
    const [shop, start, headline, claims, forgot, click] = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action === 'click');
    // role="presentation" on a link is ignored, as browsers do: it's still a link.
    assert.deepEqual(shop.target, {role: 'link', name: 'Start Shopping', href: '/shop'}, JSON.stringify(shop));
    // Tracking codes are left out of the address; other parts of it stay.
    assert.equal(start.target.href, '/start/now?id=5', JSON.stringify(start));
    // A long headline is saved by its start and where it goes, not by its place in a list.
    assert.deepEqual(headline.target, {role: 'link', name: 'Growing in Small Gardens: Key Benefits and Drawbacks for', href: '/small-gardens'});
    assert.equal(click.target.href, '/warnings', JSON.stringify(click));
    // A long name is saved by its first line that is part of the name, not a number hidden from screen readers.
    assert.deepEqual(claims.target, {role: 'link', name: 'Claims and appeals', href: '/claims'}, JSON.stringify(claims));
    // A very long address keeps just the page it goes to.
    assert.equal(forgot.target.href, '/ap/forgotpassword', JSON.stringify(forgot));

    // Re-recording picks the "Warnings" link that goes to the same place, not the first one on the page.
    const {Actor} = await import('../record.mjs');
    const rerecordPage = await ctx.newPage();
    const actor = new Actor(rerecordPage, {viewport: {width: 1000, height: 700}, pace: 'brisk'});
    await rerecordPage.goto(url);
    await actor.run({action: 'click', target: {role: 'link', name: 'Warnings', href: '/warnings'}}, 5000);
    await rerecordPage.waitForURL(/\/warnings$/);
    // A link whose address now carries different tracking codes is still the one picked.
    await rerecordPage.goto(url);
    await rerecordPage.evaluate(() => { document.querySelectorAll('a')[5].setAttribute('href', '/start/now?utm_source=new&id=5&_ga=1.1'); });
    await actor.run({action: 'click', target: {role: 'link', name: 'Get started', href: '/start/now?id=5'}}, 5000);
    await rerecordPage.waitForURL(/\/start\/now/);
    // A link to just the site's address isn't confused with every other link on the site.
    await rerecordPage.goto(url);
    await rerecordPage.evaluate(href => { document.body.insertAdjacentHTML('beforeend', `<a href="${href}other">Other page</a>`); }, url);
    await assert.rejects(actor.run({action: 'click', target: {role: 'link', name: 'Home page', href: url.replace(/\/$/, '')}}, 2500));
    assert.equal(rerecordPage.url(), url);
    // And finds a link whose name has changed since, by where it goes.
    await rerecordPage.goto(url);
    await actor.run({action: 'click', target: {role: 'link', name: 'Downtown Dallas Cloudy 53°', href: '/dallas'}}, 4000);
    await rerecordPage.waitForURL(/\/dallas$/);
    // A name that also matches something going elsewhere ("01" matches any number) still finds the link
    // that goes to the recorded address.
    await rerecordPage.goto(url);
    await actor.run({action: 'click', target: {role: 'link', name: '01', href: '/claims'}}, 4000);
    await rerecordPage.waitForURL(/\/claims$/);
  } finally {
    await ctx.close();
    server.close();
  }
});

test('a button the site redraws as it is pressed is still the one recorded', {timeout: 60000}, async () => {
  // Like zappos.com's "Sign In": pressing replaces the button, so the browser reports the click on the page.
  const html = `<div id="bar" style="padding:20px"><button id="signin">Sign In</button></div><div id="menu"></div>
    <script>
      document.addEventListener('mousedown', e => {
        if (e.target.id !== 'signin') return;
        document.querySelector('#bar').innerHTML = '<button id="signin">Sign In</button>';
        document.querySelector('#menu').textContent = 'Menu open';
      });
    </script>`;
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'redrawn.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'redrawn.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Sign In'}).click();
    await page.getByText('Menu open').waitFor();
    await page.waitForTimeout(300);
    await doubleShift(page);
    await done;
    const [click] = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action === 'click');
    assert.deepEqual(click.target, {role: 'button', name: 'Sign In'}, JSON.stringify(click));
    assert.ok(!click.optional);
  } finally {
    await ctx.close();
    server.close();
  }
});

test('a link in a pop-up that goes to another page is a required step', {timeout: 60000}, async () => {
  const pages = {
    '/': `<div role="dialog" style="position:fixed;top:20px;left:20px;background:#eee;padding:20px">
        <button onclick="this.textContent = 'Closed'">Close</button> <a href="/signin">Continue</a></div>`,
    '/signin': '<h1>Sign in</h1>',
  };
  const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(pages[new URL(req.url, 'http://x').pathname] ?? ''); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'popup-link.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'popup-link.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Close'}).click();
    await page.getByRole('link', {name: 'Continue'}).click();
    await page.waitForURL(/signin/);
    await page.waitForTimeout(300);
    await doubleShift(page);
    await done;
    const [close, next] = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action === 'click');
    assert.equal(close.optional, true, JSON.stringify(close));
    assert.ok(!next.optional, JSON.stringify(next));
  } finally {
    await ctx.close();
    server.close();
  }
});

test('cookie buttons and search boxes are recognised in other languages', {timeout: 60000}, async () => {
  const html = `<div><button onclick="this.parentNode.remove()">Alle akzeptieren</button></div>
    <form onsubmit="event.preventDefault()"><input placeholder="Suchen"></form>`;
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'languages.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'languages.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Alle akzeptieren'}).click();
    await page.getByPlaceholder('Suchen').click();
    await page.keyboard.type('Hilfe', {delay: 30});
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3000);
    await doubleShift(page);
    await done;
    const steps = JSON.parse(await readFile(planPath, 'utf8')).steps;
    const accept = steps.find(s => s.action === 'click');
    // "Accept all" closes a cookie notice, which may not appear again when re-recording.
    assert.equal(accept.optional, true, JSON.stringify(accept));
    // A pause after a search is an ordinary wait, in German too.
    assert.ok(!steps.some(s => s.action === 'waitForStable'), JSON.stringify(steps));
  } finally {
    await ctx.close();
    server.close();
  }
});

test('pressing Enter in a form records no extra click on its button', {timeout: 60000}, async () => {
  const html = `<form onsubmit="event.preventDefault(); document.body.dataset.sent = (+(document.body.dataset.sent || 0) + 1)">
      <input aria-label="Search" name="q"><button>Search</button></form>
    <button onclick="document.body.dataset.other = 1">Other</button>`;
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'enter-submit.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'enter-submit.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByLabel('Search').click();
    await page.keyboard.type('help', {delay: 30});
    await page.keyboard.press('Enter');
    // A pause after searching is an ordinary wait: search results aren't a chat answer next to the box.
    await page.waitForTimeout(3000);
    // Space on a focused button isn't a step of its own, so its click is kept.
    await page.getByRole('button', {name: 'Other'}).focus();
    await page.keyboard.press(' ');
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.body.dataset.sent), '1');
    await doubleShift(page);
    await done;
    const all = JSON.parse(await readFile(planPath, 'utf8')).steps;
    assert.ok(!all.some(s => s.action === 'waitForStable'), JSON.stringify(all));
    const steps = all.filter(s => s.action !== 'wait');
    assert.deepEqual(steps.map(s => s.action), ['type', 'click'], JSON.stringify(steps));
    assert.equal(steps[0].text, 'help');
    assert.equal(steps[0].submit, true);
    assert.deepEqual(steps[1].target, {role: 'button', name: 'Other'});
  } finally {
    await ctx.close();
    server.close();
  }
});

test('capture avoids generated ids and treats clicks in pop-up frames as optional', {timeout: 60000}, async () => {
  const pages = {
    '/': `<div id="_R_5l7d_" style="padding:30px;background:#eee;cursor:pointer" onclick="document.body.dataset.panel = 1">Panel</div>
      <p style="margin:20px">Just some text to read.</p>
      <div class="TitleContent-bmXhJu"><h3 style="margin:20px">Database Leaks Expose 3.5 Billion Usernames, Passwords and Documents Online</h3></div>
      <iframe id="offer-0-WBVvC" src="/offer" style="position:fixed;bottom:0;left:0;width:320px;height:160px;border:0"></iframe>`,
    '/offer': '<div style="width:300px;height:140px;background:#c33" onclick="this.dataset.clicked = 1"></div>',
  };
  const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(pages[new URL(req.url, 'http://x').pathname] ?? ''); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'generated-ids.json');
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'generated-ids.mp4'), capture, startRecording: fakeRecorder});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.mouse.click(500, 30);
    await page.getByText('Just some text to read.').click();
    await page.getByRole('heading', {name: /Database Leaks/}).click();
    await page.mouse.click(150, 620);
    await page.waitForTimeout(600);
    await doubleShift(page);
    await done;
    const clicks = JSON.parse(await readFile(planPath, 'utf8')).steps.filter(s => s.action === 'click');
    assert.equal(clicks.length, 4, JSON.stringify(clicks));
    // A long headline is found by its first words, not a path with made-up style names.
    const headline = clicks.splice(2, 1)[0];
    assert.deepEqual(headline.target, {text: 'Database Leaks Expose 3.5 Billion Usernames, Passwords and'}, JSON.stringify(headline));
    // React's ids ("_R_5l7d_") and random tokens ("WBVvC") change on every visit, so they're not used.
    assert.doesNotMatch(JSON.stringify(clicks), /_R_5l7d_|WBVvC/);
    assert.ok(!clicks[0].optional);
    // A click on plain text is incidental: skipped when re-recording if the text isn't there.
    assert.equal(clicks[1].optional, true, JSON.stringify(clicks[1]));
    // The frame floats over the page like a paywall or offer, which may not appear when re-recording.
    assert.equal(clicks[2].optional, true, JSON.stringify(clicks[2]));
    assert.equal(clicks[2].target.frame, 'iframe[src^="/offer"]');
  } finally {
    await ctx.close();
    server.close();
  }
});

test('capture copes with banners, repeated links, web components, frames and selects', {timeout: 60000}, async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/ad' ? `<html style="overflow:hidden"><body style="margin:0;background:#fd0;height:900px">Ad, taller than it shows</body></html>` : TRICKY_PAGE);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const ctx = await browser.newContext({viewport: {width: 1000, height: 700}});
  const page = await ctx.newPage();
  const planPath = join(dir, 'tricky.json');
  const click = async locator => {
    const box = await locator.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(120);
  };
  try {
    const plan = {fps: 30, viewport: {width: 1000, height: 700}};
    const capture = await liveCapture({ctx, page, plan, planPath, profileDir: dir});
    const {done} = await liveRecording({ctx, page, plan, videoPath: join(dir, 'tricky.mp4'), capture,
      startRecording: fakeRecorder});
    await page.goto(url);
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await click(page.getByRole('button', {name: 'Accept all'}));
    await click(page.getByRole('link', {name: 'Read more'}).nth(1));
    await click(page.getByRole('button', {name: 'Launch'}));
    await click(page.locator('code-box .content'));
    await page.keyboard.type('let x = 1;', {delay: 20});
    await page.locator('#period').focus();
    await page.keyboard.press('ArrowDown'); // a person's change, unlike selectOption()
    await click(page.getByRole('button', {name: 'Save'}));
    await click(page.getByRole('link', {name: 'Issues'}));
    const ad = await page.locator('#ad').boundingBox();
    await page.mouse.move(ad.x + 100, ad.y + 100);
    for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(40); }
    await page.waitForTimeout(800);
    await doubleShift(page);
    await done;
    const {steps} = JSON.parse(await readFile(planPath, 'utf8'));
    const find = action => steps.filter(s => s.action === action);
    const clicks = find('click');
    assert.deepEqual(clicks[0], {action: 'click', target: {role: 'button', name: 'Accept all'}, optional: true, timeout: 3000});
    assert.deepEqual(clicks[1].target, {role: 'link', name: 'Read more', nth: 1});
    assert.deepEqual(clicks[2].target, {role: 'button', name: 'Launch'});
    assert.ok(!clicks.slice(1).some(s => s.optional), JSON.stringify(clicks));
    const typed = find('type')[0];
    assert.equal(typed.text, 'let x = 1;');
    assert.match(typed.target.css, /code-box div\.editor > div\.content$/);
    assert.deepEqual(find('select')[0], {action: 'select', target: {label: 'Period'}, label: '5pm Sat, Nov 21', value: '12'});
    assert.deepEqual(clicks.at(-2).target, {role: 'button', name: 'Save'});
    // Named as screen readers (and Playwright) read it, without the text hidden from them.
    assert.deepEqual(clicks.at(-1).target, {role: 'link', name: 'Issues (5k+)'});
    const scroll = find('scroll')[0];
    assert.ok(scroll && !scroll.target && scroll.by > 300, JSON.stringify(steps));

    // The plan finds the same elements again, even when the select's label has changed.
    const rerecordPage = await ctx.newPage();
    await rerecordPage.goto(url);
    await rerecordPage.evaluate(() => { document.querySelector('#period option[value="12"]').textContent = '5pm Sun, Nov 22'; });
    const {Actor} = await import('../record.mjs');
    const actor = new Actor(rerecordPage, {viewport: {width: 1000, height: 700}, pace: 'brisk'});
    for (const step of steps) {
      try { await actor.run(step, step.timeout ?? 5000); } catch (error) { if (!step.optional) throw error; }
    }
    const state = await rerecordPage.evaluate(() => ({...document.body.dataset, period: document.querySelector('#period').value,
      code: document.querySelector('code-box').shadowRoot.querySelector('.content').innerText, cookies: !!document.querySelector('#cookies'),
      scrolled: scrollY}));
    assert.deepEqual({...state, scrolled: state.scrolled > 300},
      {story: '2', launched: '1', saved: '1', issues: '1', period: '12', code: 'let x = 1;', cookies: false, scrolled: true});
  } finally {
    await ctx.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('a pop-up that is already gone when re-recording is skipped quickly', {timeout: 30000}, async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setContent('<button onclick="document.body.dataset.ok = 1">Continue</button> <a href="https://example.com/free">Free Movies</a>');
    const {Actor} = await import('../record.mjs');
    const actor = new Actor(page, {viewport: {width: 800, height: 600}, pace: 'brisk'});
    const started = Date.now();
    await assert.rejects(actor.run({action: 'click', target: {role: 'button', name: 'Accept all'}}, 3000), /Timeout 3000ms/);
    assert.ok(Date.now() - started < 5000);
    await actor.run({action: 'click', target: {role: 'button', name: 'Continue'}}, 3000);
    assert.equal(await page.evaluate(() => document.body.dataset.ok), '1');
    // A click on some text that didn't matter when recorded isn't made if that text is now a link elsewhere.
    await assert.rejects(actor.run({action: 'click', target: {text: 'Free Movies'}, optional: true, timeout: 3000}, 3000), /link to another page/);
    assert.equal(page.url(), 'about:blank');
  } finally { await ctx.close(); }
});

test('re-recording clicks only whole-word names, and copes with menus that close and clicks a page ignores', {timeout: 60000}, async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/next') return res.end('<h1>Next page</h1>');
    res.end(`<style>#menu { display: none; position: absolute; top: 40px; left: 0 } li:hover #menu, #menu.open { display: block }</style>
      <button onclick="document.body.dataset.settings = 1" style="position:fixed; right:10px; bottom:10px">Cookies Settings</button>
      <ul style="list-style:none"><li style="height:30px"><a href="/news">News</a>
        <div id="menu"><a href="/next" style="display:block; padding:10px">Today's "probable" pitchers</a></div></li></ul>
      <script>
        // The menu closes by itself the first time (the page redrawing as it loads), and the first click on
        // its link does nothing (the page not ready for it yet).
        let closedOnce = false, ignoredOnce = false;
        const menu = document.getElementById('menu');
        document.querySelector('li').addEventListener('mouseenter', () => {
          if (closedOnce) return;
          closedOnce = true;
          setTimeout(() => { menu.style.display = 'none'; setTimeout(() => menu.style.display = '', 1500); }, 400);
        });
        menu.querySelector('a').addEventListener('click', e => { if (!ignoredOnce) { ignoredOnce = true; e.preventDefault(); } });
      </script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const {Actor} = await import('../record.mjs');
    const actor = new Actor(page, {viewport: {width: 800, height: 600}, pace: 'brisk'});
    // A cookie banner's "OK" that isn't there must not find "Cookies Settings".
    await assert.rejects(actor.run({action: 'click', target: {role: 'button', name: 'OK'}}, 2000), /Timeout/);
    assert.equal(await page.evaluate(() => document.body.dataset.settings), undefined);
    await actor.run({action: 'hover', target: {role: 'link', name: 'News', href: '/news'}}, 3000);
    // (A name with quotes in it, too.)
    await actor.run({action: 'click', target: {role: 'link', name: 'Today\'s "probable" pitchers', href: '/next'}}, 10000);
    await page.waitForURL('**/next', {timeout: 5000});
  } finally { await ctx.close(); await new Promise(resolve => server.close(resolve)); }
});

test('a failed re-recording explains the step in plain words, makes no video, and keeps what it got through', {timeout: 90000}, async () => {
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<button>Start</button>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cwd = join(dir, 'failing-rerecord');
  await mkdir(join(cwd, 'plans'), {recursive: true});
  const planPath = join(cwd, 'plans', 'checkout.json');
  await writeFile(planPath, JSON.stringify({url: `http://127.0.0.1:${server.address().port}/`, viewport: {width: 640, height: 480},
    steps: [{action: 'click', target: {role: 'button', name: 'Start'}}, {action: 'click', target: {role: 'button', name: 'Pay now'}, timeout: 1500}]}));
  try {
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless'],
      {cwd, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const [code] = await once(child, 'close');
    assert.notEqual(code, 0);
    assert.match(output, /2\/2 {2}click the button “Pay now”/);
    assert.match(output, /Step 2 of 2 failed: click the button “Pay now”\n {2}Couldn't find the button “Pay now” on the page within 2 seconds\./);
    // Running out of time is most often the connection: it says so.
    assert.match(output, /loaded more slowly than when you recorded it\. A slow internet\n {2}connection or weak Wi-Fi makes things appear later: try again on a fast, steady connection\./);
    assert.match(output, /edit step 2 in plans\/checkout\.json/);
    assert.doesNotMatch(output, /\n\s+at .*\.m?js:\d+/, 'No stack trace for a problem the person can fix');
    // A plan outside stand-in/ is re-recorded into stand-in/<its name>/.
    assert.match(output, /No video was made\. What the re-recording got through: \S*\/stand-in\/checkout\/\.last-attempt\.mp4/);
    assert.ok((await readFile(join(cwd, 'stand-in', 'checkout', '.last-attempt.mp4'))).length > 1000);
    assert.equal(existsSync(join(cwd, 'stand-in', 'checkout', 'checkout.mp4')), false);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('command-line mistakes get one plain sentence, not a stack trace', () => {
  const script = join(root, 'tools/recorder/record.mjs');
  const missing = spawnSync(process.execPath, [script, 'effects', join(dir, 'nope.json')], {encoding: 'utf8'});
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /There is no plan at .*nope\.json/);
  assert.doesNotMatch(missing.stderr, /\n\s+at /);
  const ftp = spawnSync(process.execPath, [script, 'ftp://example.com'], {encoding: 'utf8'});
  assert.match(ftp.stderr, /http or https website address/);
  const word = spawnSync(process.execPath, [script, 'hn'], {encoding: 'utf8'});
  assert.match(word.stderr, /"hn" isn't a complete website address/);
  const unplanned = spawnSync(process.execPath, [script, 'example.com', '--demo', 'nothing-here'], {encoding: 'utf8', cwd: dir});
  assert.match(unplanned.stderr, /There is no demo being planned in stand-in\/nothing-here \(it would have nothing-here-script\.md\)\./);
  const outside = spawnSync(process.execPath, [script, 'example.com', '--demo', '../elsewhere'], {encoding: 'utf8', cwd: dir});
  assert.match(outside.stderr, /There is no demo being planned/);
  assert.doesNotMatch(ftp.stderr, /\n\s+at /);
});

test('a plan can set the cursor, click effects, caption size and the pause after each step', {timeout: 90000}, async () => {
  const {normalisePlan, overlayInit} = await import('../record.mjs');
  const plan = normalisePlan({url: 'x', steps: [], cursorColor: '#ff0000', cursorSize: 48, clickEffect: false, captionSize: 50});
  assert.equal(plan.overlay.captionSize, 50);
  const ctx = await browser.newContext({viewport: {width: 640, height: 480}});
  const page = await ctx.newPage();
  try {
    await page.addInitScript(overlayInit, plan.overlay);
    await page.goto('data:text/html,<button style="margin:100px">Go</button>');
    await page.mouse.move(120, 120);
    await page.mouse.click(120, 120);
    await page.waitForTimeout(100);
    const look = await page.evaluate(() => {
      const root = document.querySelector('demo-overlay').shadowRoot, cur = root.querySelector('.cur');
      return {width: cur.getBoundingClientRect().width, fill: cur.querySelector('path').getAttribute('fill'), rings: root.querySelectorAll('.rip').length};
    });
    assert.deepEqual(look, {width: 48, fill: '#ff0000', rings: 0});
  } finally { await ctx.close(); }
  // pauseAfter applies to every step that doesn't set its own.
  const timed = async extra => {
    const planPath = join(dir, `paced-${Object.keys(extra).length}.json`);
    await writeFile(planPath, JSON.stringify({url: 'data:text/html,<p>Hi</p>', viewport: {width: 640, height: 480}, leadInMs: 0, ...extra,
      steps: [{action: 'move', x: 10, y: 10}, {action: 'move', x: 50, y: 50}, {action: 'move', x: 90, y: 90}]}));
    const started = Date.now();
    const result = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless', '--rehearse'], {encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    return Date.now() - started;
  };
  const quick = await timed({}), slow = await timed({pauseAfter: 1500});
  assert.ok(slow - quick > 3500, `pauseAfter 1500 on 3 steps added only ${slow - quick} ms`);
});

test('a new page is not held still by a font that never finishes loading', {timeout: 120000}, async () => {
  // Some sites ask for a font that never arrives. Re-recording mustn't wait 3 seconds for it on every new page.
  const server = createServer((req, res) => {
    if (req.url.startsWith('/font')) return; // never answers
    res.setHeader('Content-Type', 'text/html');
    const n = +(req.url.match(/p(\d)/)?.[1] ?? 1), font = req.url.includes('font=1');
    // (Asked for once the page has loaded, as some sites do, so only the font is left waiting.)
    res.end(`${font ? `<script>addEventListener('load', () => document.head.insertAdjacentHTML('beforeend',
      '<style>@font-face{font-family:Slow;src:url(/font.woff2)} body{font-family:Slow,sans-serif}</style>'))</script>` : ''}
      <h1>Page ${n}</h1><a href="/p${n + 1}${font ? '?font=1' : ''}">Next</a>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const timed = async font => {
    const planPath = join(dir, `font-${font}.json`);
    await writeFile(planPath, JSON.stringify({url: `http://127.0.0.1:${server.address().port}/p1${font ? '?font=1' : ''}`,
      viewport: {width: 640, height: 480}, steps: [1, 2, 3].map(() => ({action: 'click', target: {role: 'link', name: 'Next'}}))}));
    const started = Date.now();
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless', '--rehearse'], {stdio: 'ignore'});
      child.on('close', resolve);
    });
    assert.equal(result, 0);
    return Date.now() - started;
  };
  try {
    const plain = await timed(false), stuck = await timed(true);
    // (It used to add about 3 seconds a page, 12 in all.)
    assert.ok(stuck - plain < 6000, `three new pages took ${stuck - plain} ms longer with a font that never loads`);
  } finally { server.closeAllConnections(); server.close(); }
});

test('a caption stays on screen across pages until the next one', async () => {
  const {Actor, normalisePlan, overlayInit} = await import('../record.mjs');
  const plan = normalisePlan({url: 'x', steps: []});
  const ctx = await browser.newContext({viewport: {width: 640, height: 480}});
  const page = await ctx.newPage();
  try {
    await writeFile(join(dir, 'caption-a.html'), '<a href="caption-b.html">Next</a>');
    await writeFile(join(dir, 'caption-b.html'), '<p>Second page</p>');
    await page.addInitScript(overlayInit, plan.overlay);
    await page.goto(pathToFileURL(join(dir, 'caption-a.html')).href);
    const actor = new Actor(page, {viewport: {width: 640, height: 480}, pace: 'brisk'});
    await actor.run({action: 'caption', text: 'Open the next page'}, 3000);
    const began = Date.now();
    await actor.run({action: 'click', target: {role: 'link', name: 'Next'}}, 3000);
    await actor.settle(began); // as re-recording does after each step
    await page.waitForURL(/caption-b/);
    const shown = await page.evaluate(() => {
      const cap = document.querySelector('demo-overlay')?.shadowRoot.querySelector('.cap');
      return cap?.classList.contains('on') && cap.textContent;
    });
    assert.equal(shown, 'Open the next page');
  } finally { await ctx.close(); }
});

test('hesitations are shortened in the plan, but waits for answers are not', () => {
  const b = new StepBuilder();
  const link = {role: 'link', name: 'Next'}, other = {role: 'link', name: 'Back'};
  b.add({kind: 'click', target: link, t: 1000}, null);
  b.add({kind: 'click', target: other, t: 12200}, null); // 11.2 s of hesitation
  b.add({kind: 'click', target: link, t: 14700}, null); // 2.5 s: kept as it was
  const steps = b.finish(15000);
  const waits = steps.filter(s => s.action === 'wait');
  assert.equal(waits[0].ms, 1000, 'a second of it is kept, so the re-recording moves briskly');
  assert.match(waits[0].note, /paused 11\.2s.*shortened/);
  assert.equal(waits.length, 1, 'short pauses need no wait step');
});

test('pauses in a live video are shortened; motion is kept', {timeout: 90000}, async () => {
  const {makePlayable, recordToFile} = await import('../record.mjs');
  const ctx = await browser.newContext({viewport: {width: 640, height: 360}});
  const page = await ctx.newPage();
  const page1 = join(dir, 'pauses.html');
  // Still for 4 s, then a moving box for 2 s, then still for 6 s, then a change, then still until the end.
  await writeFile(page1, `<body style="margin:0;background:#fff"><div id=box style="position:absolute;width:80px;height:80px;background:#e33;left:0;top:100px"></div>
    <script>const start = performance.now();
    requestAnimationFrame(function move(now) { const t = (now - start) / 1000;
      if (t > 4 && t < 6) box.style.left = ((t - 4) * 250) + 'px';
      if (t > 12) document.body.style.background = '#cfc';
      requestAnimationFrame(move); });</script></body>`);
  const file = join(dir, 'pauses.mp4');
  try {
    await page.goto(pathToFileURL(page1).href);
    const rec = await recordToFile(page, {file, frameRate: 30, maxWidth: 640, maxHeight: 360});
    await page.waitForTimeout(16000);
    const raw = await rec.stop();
    assert.ok(raw.complete && raw.size > 1000);
    const chrome = await findChrome(process.env.CHROME_PATH);
    const result = await makePlayable({chromium, chromePath: chrome, file, trim: true});
    assert.ok(result.ok, result.reason);
    // About 16 s in; out: ≤0.5 s lead + 2 s of motion + 3 s pause + ≤1.5 s ending (plus timing slack).
    const after = result.duration - result.removed;
    assert.ok(result.duration > 14, `recorded only ${result.duration} s`);
    assert.ok(after > 5 && after < 9, `${result.duration} s became ${after} s`);
    // The motion is all there: the box ends up far to the right in the shortened video too.
    // (Served over HTTP: a canvas can't read pixels from a file:// video.)
    const video = await readFile(file);
    const server = createServer((req, res) => {
      if (req.url === '/v.mp4') { res.setHeader('Content-Type', 'video/mp4'); res.end(video); }
      else { res.setHeader('Content-Type', 'text/html'); res.end('<video muted></video>'); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const check = await browser.newPage();
    try {
      await check.goto(`http://127.0.0.1:${server.address().port}/`);
      const pixel = await check.evaluate(async seconds => {
        // (As a blob, so it can be seeked without a server that handles ranges.)
        const v = document.querySelector('video');
        v.src = URL.createObjectURL(await (await fetch('/v.mp4')).blob());
        await new Promise(r => v.addEventListener('loadeddata', r, {once: true}));
        v.currentTime = v.duration - seconds;
        await new Promise(r => v.addEventListener('seeked', r, {once: true}));
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
        const g = c.getContext('2d'); g.drawImage(v, 0, 0);
        return [...g.getImageData(Math.round(530 * v.videoWidth / 640), Math.round(140 * v.videoHeight / 360), 1, 1).data];
      }, 0.3);
      assert.ok(pixel[0] > 180 && pixel[1] < 120, `expected the red box at the end, got ${pixel}`);
    } finally { await check.close(); await new Promise(resolve => server.close(resolve)); }
  } finally { await ctx.close(); }
});

test('Ctrl+C during a re-recording keeps what it got through, and makes no video', {skip: process.platform === 'win32', timeout: 90000}, async () => {
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<button>Start</button>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cwd = join(dir, 'rerecord-ctrl-c');
  await mkdir(cwd, {recursive: true});
  const planPath = join(cwd, 'long.json');
  await writeFile(planPath, JSON.stringify({url: `http://127.0.0.1:${server.address().port}/`, viewport: {width: 640, height: 480},
    steps: [{action: 'click', target: {role: 'button', name: 'Start'}}, {action: 'wait', ms: 60000}]}));
  try {
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', planPath, '--headless'],
      {cwd, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    const waiting = new Promise(resolve => {
      const read = data => { output += data; if (/2\/2 {2}wait/.test(output)) resolve(); };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
    });
    const exited = once(child, 'close');
    await waiting;
    await new Promise(resolve => setTimeout(resolve, 5000));
    child.kill('SIGINT');
    await exited;
    assert.match(output, /Stopped with Ctrl\+C/);
    assert.match(output, /What the re-recording got through: \S*\/stand-in\/long\/\.last-attempt\.mp4/);
    assert.ok((await readFile(join(cwd, 'stand-in', 'long', '.last-attempt.mp4'))).includes('avcC'));
    assert.equal(existsSync(join(cwd, 'stand-in', 'long', 'long.mp4')), false);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('adding captions puts them, and the pauses, in the demo\'s video, without visiting the site', {skip: process.platform === 'win32', timeout: 120000}, async () => {
  // What the VS Code sidebar is told, at each stage.
  const statusPath = join(dir, 'captions-status.json');
  const reported = async () => JSON.parse(await readFile(statusPath, 'utf8'));
  const run = await liveCli('captions', `<body style="margin:0;background:#fff">
    <button onclick="document.body.style.background='#9cf'">One</button>
    <button onclick="document.body.style.background='#fc9'">Two</button></body>`, [], {status: statusPath});
  const {page, cwd} = run;
  try {
    await page.waitForTimeout(500);
    // Ready, and not recording until Shift is pressed twice.
    assert.equal((await reported()).state, 'ready');
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    const recordingNow = await reported();
    assert.equal(recordingNow.state, 'recording');
    assert.ok(Date.now() - recordingNow.since < 10000);
    // The video is marked as still being made, so the sidebar won't offer it yet.
    const during = await demoIn(cwd);
    assert.match(await readFile(`${during.video}.making`, 'utf8'), /^\d+$/);
    await page.waitForTimeout(1000);
    await page.getByRole('button', {name: 'One'}).click();
    await page.waitForTimeout(4500);
    await page.getByRole('button', {name: 'Two'}).click();
    await page.waitForTimeout(1500);
    await doubleShift(page);
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    // Then the video was finished, with its progress, and is no longer marked as being made.
    assert.deepEqual([(await reported()).state, (await reported()).percent], ['finishing', 100]);
    assert.equal(existsSync(`${(await demoIn(cwd)).video}.making`), false);
  } finally { await run.close(); }
  const demo = await demoIn(cwd);
  const timelineText = await readFile(demo.timeline, 'utf8');
  // Compact, one moment per line, and says not to edit it.
  assert.match(timelineText, new RegExp(`^\\{\\n"DO NOT EDIT": "Stand-in uses this file to add captions to the video\\. Put captions and pauses in the plan instead: ${demo.name.replace(/\./g, '\\.')}-plan\\.json"`));
  assert.match(timelineText, /\n"video": "\.footage\.mp4",\n"source": "recording",\n/);
  assert.match(timelineText, /\n\[\d+(\.\d+)?,"click",\{"role":"button","name":"One"\}\],?\n/);
  const {readTimeline} = await import('../record.mjs');
  const timeline = readTimeline(JSON.parse(timelineText));
  assert.equal(timeline.edited, false);
  const [one, two] = timeline.steps.filter(s => s.action === 'click');
  // The pause between the clicks was shortened in the video (to 3 s), and the timeline knows it.
  assert.ok(one.at > 0.3 && one.at < 3, JSON.stringify(timeline.steps));
  assert.ok(two.at - one.at > 2.5 && two.at - one.at < 4.5, JSON.stringify(timeline.steps));
  const planFile = demo.plan;
  const plan = JSON.parse(await readFile(planFile, 'utf8'));
  const i = plan.steps.findIndex(s => s.action === 'click' && s.target?.name === 'Two');
  assert.equal(plan.steps[i - 1].action, 'wait');
  plan.steps[i - 1].ms = 2000;
  plan.steps.splice(i, 0, {action: 'caption', text: 'Now the second button'});
  plan.steps.push({action: 'caption', text: null});
  plan.steps.push({action: 'highlight', target: {role: 'button', name: 'One'}});
  plan.pace = 'brisk';
  await writeFile(planFile, JSON.stringify(plan, null, 2));
  const chrome = await findChrome(process.env.CHROME_PATH);
  const captioned = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'captions', planFile, '--chrome', chrome],
    {cwd, encoding: 'utf8', timeout: 90000, env: {...process.env, STAND_IN_STATUS: statusPath}});
  assert.deepEqual([(await reported()).state, (await reported()).percent], ['captions', 100]);
  assert.equal(captioned.status, 0, captioned.stderr);
  // The demo's one video is updated: no new file.
  assert.match(captioned.stderr, new RegExp(`Your video is updated: .*${demo.name.replace(/\./g, '\\.')}\\.mp4 \\(0:\\d\\d\\)`));
  assert.deepEqual((await readdir(demo.folder)).filter(f => f.endsWith('.mp4')).sort(), ['.footage.mp4', `${demo.name}.mp4`]);
  assert.equal(JSON.parse(await readFile(join(demo.folder, '.video.json'), 'utf8')).captions, true);
  assert.match(captioned.stderr, /only happen when you re-record with effects: highlight/);
  assert.match(captioned.stderr, /only apply when you re-record with effects: pace/);
  const out = demo.video;
  // A caption put in the timeline by mistake gets a warning.
  const edited = JSON.parse(timelineText);
  edited.moments.splice(1, 0, {action: 'caption', text: 'Oops'});
  await writeFile(demo.timeline, JSON.stringify(edited, null, 2));
  const again = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'captions', planFile, '--chrome', chrome],
    {cwd, encoding: 'utf8', timeout: 90000});
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.stderr, /-captions/);
  assert.match(again.stderr, /was changed, and Stand-in ignores what was added to it\. Put captions and pauses in the plan: .*-plan\.json/);
  const bytes = await readFile(out);
  const server = createServer((req, res) => {
    if (req.url === '/v.mp4') { res.setHeader('Content-Type', 'video/mp4'); res.end(bytes); }
    else { res.setHeader('Content-Type', 'text/html'); res.end('<video muted></video>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const check = await browser.newPage();
  try {
    await check.goto(`http://127.0.0.1:${server.address().port}/`);
    const look = await check.evaluate(async () => {
      const v = document.querySelector('video');
      v.src = URL.createObjectURL(await (await fetch('/v.mp4')).blob());
      await new Promise(r => v.addEventListener('loadeddata', r, {once: true}));
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext('2d');
      const at = async t => {
        v.currentTime = t;
        await new Promise(r => v.addEventListener('seeked', r, {once: true}));
        g.drawImage(v, 0, 0);
        const px = (x, y) => [...g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data];
        return {bottom: px(0.5, 0.9), top: px(0.5, 0.5)};
      };
      const frames = [];
      for (let t = 0; t < v.duration; t += 0.25) frames.push({t, ...(await at(t))});
      return {duration: v.duration, frames};
    });
    const dark = p => p[0] < 60 && p[1] < 60 && p[2] < 70;
    const blue = p => p[2] > 200 && p[0] < 190, orange = p => p[0] > 220 && p[2] < 190;
    const f = look.frames;
    // 3 s before anything happens (leadInMs).
    const firstBlue = f.find(x => blue(x.top))?.t, firstOrange = f.find(x => orange(x.top))?.t;
    assert.ok(firstBlue > 2.8, `the first click came at ${firstBlue} s`);
    // The caption is up before the second click, and gone by the end.
    const captioned = f.filter(x => dark(x.bottom));
    assert.ok(captioned.length >= 6, `caption shown in ${captioned.length} frames`);
    assert.ok(captioned.some(x => x.t < firstOrange && blue(x.top)), 'caption before the second click');
    assert.ok(!dark(f.at(-1).bottom), 'caption hidden at the end');
    // The pause between the clicks is the wait's 2 s, made long enough to read the caption (2.6 s).
    const between = firstOrange - firstBlue;
    assert.ok(between > 2.2 && between < 4, `${between} s between the clicks`);
    // 1.5 s at the end (tailMs).
    assert.ok(look.duration - firstOrange > 1.2 && look.duration - firstOrange < 3, `${look.duration - firstOrange} s after the last click`);
  } finally { await check.close(); await new Promise(resolve => server.close(resolve)); }
  // Taking the captions out of the plan takes them off the video: it goes back to the recording.
  const bare = JSON.parse(await readFile(planFile, 'utf8'));
  bare.steps = bare.steps.filter(s => s.action !== 'caption');
  await writeFile(planFile, JSON.stringify(bare, null, 2));
  const removed = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'captions', planFile, '--chrome', chrome],
    {cwd, encoding: 'utf8', timeout: 90000});
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(removed.stderr, /no captions; taking them off/);
  assert.ok((await readFile(demo.video)).equals(await readFile(demo.footage)));
  assert.equal(JSON.parse(await readFile(join(demo.folder, '.video.json'), 'utf8')).captions, false);
});

test('a caption after a step appears once that step is done: after a page change, on the new page', async () => {
  const {captionPlan, readTimeline} = await import('../record.mjs');
  const link = {role: 'link', name: 'Pricing'}, plans = {css: '.plans'};
  // A re-recording knows when each step was done; a recording made by hand doesn't.
  const {steps: recorded, edited} = readTimeline({moments: [[1, 'goto', 3.6], [4, 'scroll', plans, 5.2], [6, 'click', link], [9, 'highlight', plans, 11.5]]});
  assert.equal(edited, false);
  assert.deepEqual(recorded, [{at: 1, action: 'goto', done: 3.6}, {at: 4, action: 'scroll', target: plans, done: 5.2},
    {at: 6, action: 'click', target: link}, {at: 9, action: 'highlight', target: plans, done: 11.5}]);
  const steps = [{action: 'goto', url: 'https://example.net/'}, {action: 'caption', text: 'Here are the plans'},
    {action: 'scroll', target: plans}, {action: 'click', target: link}, {action: 'caption', text: 'The best one'},
    {action: 'highlight', target: plans}];
  assert.deepEqual(captionPlan({steps}, recorded).captions, [
    // Once the new page has loaded (3.6), not as it starts loading (1); gone once the click is done
    // (it has no time when done, so the time it happened).
    {from: 3.6, to: 4, text: 'Here are the plans', hide: {done: 6, next: 9}},
    // Gone a moment after the highlight is done (11.5), not as it starts (9).
    {from: 6, to: 9, text: 'The best one', hide: {done: 11.5, next: null}}]);
  assert.equal(readTimeline({moments: [[1, 'click', 'not a target']]}).edited, true);
});

test('Stand-in uses the person\'s own Chrome before Beta, Dev or Canary, and says which it uses', async () => {
  const {standardChromePaths, chromeName} = await import('../record.mjs');
  // Websites can behave differently in Canary; it's only used when Chrome itself is too old.
  assert.deepEqual(standardChromePaths('darwin').map(chromeName), ['Google Chrome', 'Google Chrome Beta', 'Google Chrome Dev', 'Google Chrome Canary']);
  assert.equal(chromeName(standardChromePaths('linux')[0]), 'Google Chrome');
  const saved = process.env.PROGRAMFILES;
  process.env.PROGRAMFILES = '/Program Files';
  try {
    assert.deepEqual(standardChromePaths('win32').filter(p => p.startsWith('/Program Files')).map(chromeName),
      ['Google Chrome', 'Google Chrome Beta', 'Google Chrome Dev', 'Google Chrome Canary']);
  } finally {
    if (saved === undefined) delete process.env.PROGRAMFILES; else process.env.PROGRAMFILES = saved;
  }
});

test("editor's notes offer what would make a video better, at most three, and respect the plan's keepAsIs", async () => {
  const {editorNotes} = await import('../record.mjs');
  const step = (at, done, action = 'click', target = {role: 'button', name: 'Next'}) => ({at, done, action, target});
  const caption = text => ({action: 'caption', text});
  const texts = notes => notes.map(note => note.text);
  // A good demo: quick to start, short, captioned, no dead air.
  const good = {steps: [caption('Search for a plan'), {action: 'click'}, caption('Compare them'), {action: 'click'}]};
  assert.deepEqual(editorNotes({plan: good, steps: [step(1.5, 2.5), step(4, 6)], source: 're-recording', seconds: 40}), []);
  // A slow start, too long, a still stretch, and no captions.
  const slow = {steps: [{action: 'click', target: {role: 'button', name: 'Next'}}, {action: 'click', target: {role: 'link', name: 'Pricing'}}]};
  const slowSteps = [step(9, 10), step(19, 20, 'click', {role: 'link', name: 'Pricing'})];
  const notes = editorNotes({plan: slow, steps: slowSteps, source: 're-recording', seconds: 105});
  assert.deepEqual(notes.map(note => note.id), ['slow start', 'length', 'still']);
  assert.match(notes[0].text, /^Nothing happens for the first 9 seconds/);
  assert.match(notes[1].text, /^The video is 1:45\. For a promo or walkthrough, under a minute/);
  assert.match(notes[2].text, /^The video holds still for 9 seconds at 0:10, before "click the link “Pricing”"\. If that isn't on purpose/);
  // The director has the final say: what the plan keeps as it is isn't raised again, and the next note shows.
  assert.deepEqual(editorNotes({plan: {...slow, keepAsIs: ['length', 'slow start']}, steps: slowSteps, source: 're-recording',
    seconds: 105}).map(note => note.id), ['still', 'no captions']);
  // Captions: one too long, and too many of them.
  const many = {steps: Array.from({length: 11}, (_, i) => caption(i ? `Step ${i}` : 'This caption is far too long to be read in the moment it is up'))};
  const said = texts(editorNotes({plan: many, steps: [step(1, 2)], source: 're-recording', seconds: 50}));
  assert.match(said[0], /^A caption runs past one line \(42 characters\), such as "This caption is far too long/);
  assert.match(said[1], /^There are 11 captions, and viewers tend to drift after about seven steps/);
  // A recording made by hand isn't told about still stretches: Stand-in already shortens its pauses.
  assert.deepEqual(editorNotes({plan: good, steps: [{at: 1, action: 'click'}, {at: 20, action: 'click'}], source: 'recording', seconds: 30}), []);
});

test('adding captions finds the recorded steps in a plan that was edited, and says when there is no recording', async () => {
  const {matchTimeline, captionPlan} = await import('../record.mjs');
  const a = {role: 'link', name: 'Products'}, b = {role: 'button', name: 'Search'}, c = {label: 'Query'};
  const recorded = [{action: 'click', target: a, at: 1}, {action: 'wait', at: 2}, {action: 'type', target: c, at: 4},
    {action: 'click', target: b, at: 6}, {action: 'scroll', at: 8}];
  // A caption and a highlight added, the typing's target edited, the scroll deleted.
  const steps = [{action: 'caption', text: 'Hello'}, {action: 'click', target: a}, {action: 'wait', ms: 2500},
    {action: 'type', target: {placeholder: 'Search…'}}, {action: 'highlight', target: b}, {action: 'click', target: b}];
  assert.deepEqual(matchTimeline(steps, recorded), [null, 1, null, 4, null, 6]);
  const work = captionPlan({steps}, recorded);
  assert.deepEqual(work.waits, [{from: 1, to: 4, ms: 2500}]);
  assert.deepEqual(work.captions, [{from: null, to: 1, text: 'Hello', hide: {done: 1, next: 4}}]);
  assert.deepEqual(work.unmatched, {highlight: 1});
  const plan = join(dir, 'never-recorded.json');
  await writeFile(plan, JSON.stringify({url: 'https://example.com/', steps: []}));
  const result = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'captions', plan], {cwd: dir, encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no recording to add captions to.*re-record it with effects instead/s);
});

test('a caption goes once the action after it is done, unless it is told to stay', async () => {
  const {captionEnds} = await import('../record.mjs');
  const link = {role: 'link', name: 'Products'};
  const steps = [
    {action: 'caption', text: 'Open the products menu'},  // 0: covers the hover and the click
    {action: 'hover', target: link},
    {action: 'click', target: {text: 'Laptops'}},
    {action: 'caption', text: 'Ask a question'},       // 3: covers the typing and the wait for the answer
    {action: 'click', target: {text: 'No thanks'}, optional: true},
    {action: 'type', target: {label: 'Ask'}, text: 'What can you help with?', submit: true},
    {action: 'waitForStable', around: {text: 'Answer'}},
    {action: 'wait', ms: 1000},
    {action: 'caption', text: 'Stays a while', until: 'next caption'}, // 8
    {action: 'click', target: link},
    {action: 'caption', text: 'Replaced first'},       // 10: the next caption comes before any action
    {action: 'caption', text: null},
    {action: 'click', target: link},
    {action: 'caption', text: 'At the end'},           // 13: nothing after it
  ];
  assert.deepEqual([...captionEnds(steps)], [[0, 2], [3, 6], [8, null], [10, null], [13, null]]);
});

test('re-recording a demo updates its one video, and keeps it when the re-recording fails', {timeout: 150000}, async () => {
  const cwd = join(dir, 'layout');
  await mkdir(join(cwd, 'stand-in', '.sessions', 'stand-in'), {recursive: true});
  const page = pathToFileURL(join(dir, 'layout-page.html')).href;
  await writeFile(join(dir, 'layout-page.html'), '<button onclick="this.textContent=\'Done\'">Go</button>');
  const steps = [{action: 'click', target: {role: 'button', name: 'Go'}}];
  const folder = join(cwd, 'stand-in', 'example.com-2026-11-29-06-30');
  await mkdir(folder, {recursive: true});
  const plan = join(folder, 'example.com-2026-11-29-06-30-plan.json');
  await writeFile(plan, JSON.stringify({url: page, viewport: {width: 640, height: 360}, profileDir: '../.sessions/stand-in', steps}));
  const chrome = await findChrome(process.env.CHROME_PATH);
  const statusPath = join(dir, 'layout-status.json');
  const rerecord = (file, ...more) => spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', file,
    '--headless', '--confirm-signed-in', '--chrome', chrome, ...more], {cwd, encoding: 'utf8', timeout: 80000,
    env: {...process.env, STAND_IN_STATUS: statusPath}});
  const made = rerecord(plan);
  assert.equal(made.status, 0, made.stderr);
  // The sidebar was last told the video was being finished.
  assert.deepEqual(JSON.parse(await readFile(statusPath, 'utf8')).state, 'finishing');
  // The demo's one video, made from the re-recording, which is kept (hidden) with its timeline.
  const video = join(folder, 'example.com-2026-11-29-06-30.mp4');
  assert.ok((await readFile(video)).includes('avcC'));
  assert.match(await readFile(join(folder, '.timeline.json'), 'utf8'), /"source": "re-recording",\n"moments": \[\n\[\d+(\.\d+)?,"click",\{"role":"button","name":"Go"\},\d+(\.\d+)?\]\n/);
  // Re-recording again updates the same video; captions in the plan are added to it afterwards.
  await writeFile(plan, JSON.stringify({url: page, viewport: {width: 640, height: 360}, profileDir: '../.sessions/stand-in',
    steps: [{action: 'caption', text: 'Press Go'}, ...steps]}));
  const again = rerecord(plan);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stderr, /Your video is updated: .*example\.com-2026-11-29-06-30\.mp4/);
  assert.deepEqual((await readdir(folder)).sort(),
    ['.footage.mp4', '.timeline.json', '.video.json', 'example.com-2026-11-29-06-30-plan.json', 'example.com-2026-11-29-06-30.mp4']);
  assert.equal(JSON.parse(await readFile(join(folder, '.video.json'), 'utf8')).captions, true);
  const before = await readFile(video);
  // A re-recording that fails leaves the video as it was, and keeps what it got through to look at.
  await writeFile(plan, JSON.stringify({url: page, viewport: {width: 640, height: 360}, profileDir: '../.sessions/stand-in',
    steps: [...steps, {action: 'click', target: {role: 'button', name: 'Missing'}, timeout: 500}]}));
  const failed = rerecord(plan);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /Your video was not changed/);
  assert.ok((await readFile(video)).equals(before));
  assert.ok(existsSync(join(folder, '.last-attempt.mp4')));
  // Naming the demo renames its video after the site and the name.
  const named = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'rename', plan, 'Product Tour!'], {cwd, encoding: 'utf8'});
  assert.equal(named.status, 0, named.stderr);
  assert.equal(JSON.parse(await readFile(plan, 'utf8')).title, 'Product Tour!');
  assert.ok((await readFile(join(folder, 'example.com-product-tour.mp4'))).equals(before));
  assert.equal(existsSync(video), false);
  // Any other plan gets a demo folder of its own, even in a folder that happens to be called stand-in
  // (such as Stand-in's own repository, with its example).
  const example = join(dir, 'repo', 'stand-in', 'examples', 'tour.json');
  await mkdir(dirname(example), {recursive: true});
  await writeFile(example, JSON.stringify({url: page, viewport: {width: 640, height: 360}, steps}));
  const tour = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', example, '--headless', '--chrome', chrome],
    {cwd, encoding: 'utf8', timeout: 80000});
  assert.equal(tour.status, 0, tour.stderr);
  assert.match(tour.stderr, /Your video is ready: .*stand-in\/tour\/tour\.mp4/);
  assert.deepEqual(await readdir(join(cwd, 'stand-in', 'tour')), ['tour.mp4']);
  const tourAgain = spawnSync(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', example, '--headless', '--chrome', chrome],
    {cwd, encoding: 'utf8', timeout: 80000});
  assert.match(tourAgain.stderr, /Your video is updated: .*stand-in\/tour\/tour\.mp4/);
  assert.deepEqual(await readdir(join(cwd, 'stand-in', 'tour')), ['tour.mp4']);
});

test('while re-recording, Chrome ignores the person\'s mouse and keyboard, so only the demo is recorded', {timeout: 120000}, async () => {
  // The page reports every mouse and keyboard event it gets.
  let report = null;
  const html = `<body style="margin:0"><button id=go style="position:absolute;left:20px;top:20px">Go</button>
    <input id=box style="position:absolute;left:20px;top:80px"><button id=done style="position:absolute;left:20px;top:140px">Done</button>
    <script>const log = [];
    for (const t of ['mousemove', 'mousedown', 'click', 'keydown', 'wheel']) addEventListener(t, e => log.push([t, e.clientX ?? 0, e.clientY ?? 0, e.key ?? '', e.target.id]), true);
    done.onclick = () => fetch('/report', {method: 'POST', body: JSON.stringify({log, value: box.value})});</script></body>`;
  const server = createServer((req, res) => {
    if (req.url === '/report') { let body = ''; req.on('data', d => body += d); req.on('end', () => { report = JSON.parse(body); res.end(); }); return; }
    res.setHeader('Content-Type', 'text/html'); res.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cwd = join(dir, 'hands-off');
  await mkdir(cwd, {recursive: true});
  const plan = join(cwd, 'hands-off.json');
  await writeFile(plan, JSON.stringify({url: `http://127.0.0.1:${server.address().port}/`, viewport: {width: 800, height: 500}, steps: [
    {action: 'click', target: {css: '#go'}}, {action: 'type', target: {css: '#box'}, text: 'hey'},
    {action: 'wait', ms: 1500}, {action: 'click', target: {css: '#done'}}, {action: 'wait', ms: 500}]}));
  // The person: moving, clicking, scrolling and typing on the right of the window the whole time, where
  // the demo's mouse never goes (it starts in the middle and works on the left).
  const person = spawn('bash', ['-c', 'while true; do xdotool mousemove $((600 + RANDOM % 180)) $((150 + RANDOM % 350)); ' +
    '[ $((RANDOM % 15)) = 0 ] && xdotool click 1 && xdotool type zz; [ $((RANDOM % 20)) = 0 ] && xdotool click 5; sleep 0.016; done'],
    {env: {...process.env, DISPLAY: process.env.DISPLAY ?? ':99'}, stdio: 'ignore'});
  try {
    const chrome = await findChrome(process.env.CHROME_PATH);
    // Not spawnSync: this test's web server has to keep answering.
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', plan, '--chrome', chrome], {cwd});
    let stderr = '';
    child.stderr.on('data', d => { stderr += d; });
    const code = await new Promise(resolve => child.on('close', resolve));
    assert.equal(code, 0, stderr);
    assert.match(stderr, /Chrome ignores your mouse and keyboard until it is done/);
  } finally { person.kill(); server.close(); }
  assert.ok(report, 'the page reported what it got');
  // Only the automation's clicks (it clicks into the box before typing) and typing.
  assert.equal(report.value, 'hey');
  assert.deepEqual(report.log.filter(e => e[0] === 'click').map(e => e[4]), ['go', 'box', 'done']);
  assert.deepEqual(report.log.filter(e => e[0] === 'keydown').map(e => e[3]), ['h', 'e', 'y']);
  assert.deepEqual(report.log.filter(e => e[0] === 'wheel'), []);
  // The person's mouse hardly ever gets through (out of hundreds of moves), and then only for a moment:
  // Stand-in puts the demo's mouse back once it pauses.
  const theirs = report.log.filter(e => e[0] === 'mousemove' && e[1] > 520);
  assert.ok(theirs.length <= 10, `${theirs.length} of the person's mouse moves got through`);
});

test('with --headless, the re-recording shows no window and Chrome introduces itself as Chrome', {timeout: 60000}, async () => {
  let seen = null;
  const server = createServer((req, res) => {
    if (req.url === '/seen') { let body = ''; req.on('data', d => body += d); req.on('end', () => { seen = {header: req.headers['user-agent'], ...JSON.parse(body)}; res.end(); }); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<button id=go onclick="fetch('/seen', {method: 'POST', body: JSON.stringify({agent: navigator.userAgent, brands: navigator.userAgentData?.brands})})">Go</button>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const cwd = join(dir, 'headless-agent');
  await mkdir(cwd, {recursive: true});
  await writeFile(join(cwd, 'agent.json'), JSON.stringify({url: `http://127.0.0.1:${server.address().port}/`,
    steps: [{action: 'click', target: {css: '#go'}}, {action: 'wait', ms: 500}]}));
  try {
    const child = spawn(process.execPath, [join(root, 'tools/recorder/record.mjs'), 'effects', join(cwd, 'agent.json'), '--rehearse', '--headless',
      '--chrome', await findChrome(process.env.CHROME_PATH)], {cwd});
    let stderr = '';
    child.stderr.on('data', d => { stderr += d; });
    assert.equal(await new Promise(resolve => child.on('close', resolve)), 0, stderr);
    // Nobody can touch a window that isn't there, so there's nothing to say about it.
    assert.doesNotMatch(stderr, /ignores your mouse/);
  } finally { server.close(); }
  assert.doesNotMatch(seen.header, /Headless/);
  assert.doesNotMatch(seen.agent, /Headless/);
  assert.deepEqual(seen.brands.map(b => b.brand), ['Google Chrome', 'Chromium', 'Not_A Brand']);
});

test('a new demo starts with the settings for the next demo, or the newest demo\'s if they changed since', async () => {
  const home = join(dir, 'next-demo', 'stand-in');
  const demo = async (name, settings) => {
    await mkdir(join(home, name), {recursive: true});
    await writeFile(join(home, name, `${name}-plan.json`), JSON.stringify({url: 'https://example.com/', ...settings, steps: [{action: 'click', target: {text: 'Go'}}]}));
  };
  const next = (settings, newest) => writeFile(join(home, '.next-demo.json'), JSON.stringify({settings, newest}));
  // Nothing yet: Stand-in's own defaults.
  assert.deepEqual(await nextDemoSettings(home), {});
  // Settings chosen before the first demo.
  await mkdir(home, {recursive: true});
  await next({cursorSize: 40, pace: 'relaxed'}, null);
  assert.deepEqual(await nextDemoSettings(home), {cursorSize: 40, pace: 'relaxed'});
  // A demo recorded with them, then changed (by the panel, Copilot or by hand): its settings carry on.
  await demo('example.com-2026-12-01-09-00', {cursorSize: 40, pace: 'relaxed', zoom: 1.25, steps: undefined});
  assert.deepEqual(await nextDemoSettings(home), {zoom: 1.25, pace: 'relaxed', cursorSize: 40});
  // Then the next demo's settings are changed: they win while the newest demo stays as it was...
  await next({cursorSize: 50}, {demo: 'example.com-2026-12-01-09-00', settings: {cursorSize: 40, pace: 'relaxed', zoom: 1.25}});
  assert.deepEqual(await nextDemoSettings(home), {cursorSize: 50});
  // ...even if something else in its plan changes, such as a caption.
  const plan = join(home, 'example.com-2026-12-01-09-00', 'example.com-2026-12-01-09-00-plan.json');
  const data = JSON.parse(await readFile(plan, 'utf8'));
  data.steps.unshift({action: 'caption', text: 'Hi'});
  await writeFile(plan, JSON.stringify(data));
  assert.deepEqual(await nextDemoSettings(home), {cursorSize: 50});
  // ...until the newest demo's settings change again.
  data.captionSize = 48;
  await writeFile(plan, JSON.stringify(data));
  assert.deepEqual(await nextDemoSettings(home), {zoom: 1.25, captionSize: 48, pace: 'relaxed', cursorSize: 40});
  // Changing an older demo changes only that demo.
  await demo('example.com-2026-12-02-09-00', {accent: '#0b6bcb'});
  await demo('example.com-2026-12-01-09-00', {accent: '#ff0000', cursorSize: 90});
  assert.deepEqual(await nextDemoSettings(home), {accent: '#0b6bcb'});
});

test('a demo recorded by hand starts with the next demo\'s settings, and is zoomed as they say', {skip: process.platform === 'win32', timeout: 60000}, async () => {
  const run = await liveCli('next-demo-live', '<button>Go</button>', [],
    {nextDemo: {settings: {zoom: 1.25, cursorSize: 40, captionSize: 44, pace: 'brisk', leadInMs: 1000}, newest: null}});
  const {page, cwd} = run;
  try {
    assert.equal(await page.evaluate(() => document.documentElement.style.zoom), '1.25');
    await doubleShift(page);
    await waitForLiveState(page, 'recording');
    await page.getByRole('button', {name: 'Go'}).click();
    await page.waitForTimeout(800);
    await doubleShift(page);
    const [code] = await run.exited;
    assert.equal(code, 0, run.output);
    const plan = JSON.parse(await readFile((await demoIn(cwd)).plan, 'utf8'));
    assert.deepEqual([plan.zoom, plan.cursorSize, plan.captionSize, plan.pace, plan.leadInMs], [1.25, 40, 44, 'brisk', 1000]);
    // Settings first, always in the same order, then the size and the steps.
    assert.deepEqual(Object.keys(plan), ['url', 'zoom', 'leadInMs', 'captionSize', 'pace', 'cursorSize', 'viewport', 'fps', 'profileDir', 'steps']);
  } finally { await run.close(); }
});
