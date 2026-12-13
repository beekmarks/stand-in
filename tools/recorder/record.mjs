#!/usr/bin/env node
// Record a website demo, add captions to it afterwards, and re-record it with effects.

import {spawnSync} from 'node:child_process';
import {constants as fsConstants, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {copyFile, mkdir, open, readFile, realpath, rename, rm, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {homedir, platform} from 'node:os';
import {basename, dirname, join, relative, resolve, sep} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';

const MIN_CHROME = 153;

// A problem the person can fix themselves. Printed as a plain message, without a stack trace.
class UserError extends Error {
  // `link`: a page that fixes the problem (VS Code offers a button for it).
  constructor(message, {link} = {}) { super(message); this.link = link; }
}
// The person stopped before anything was recorded: not a failure, nothing to report.
class Cancelled extends UserError {}
const CRASHED = 'The Chrome tab crashed, usually because it ran out of memory. Very busy pages (videos, animations)' +
  ' are the hardest to record; try a shorter recording, or set "fps": 30 in the plan for re-recordings.';

// ------------------------------------------------------------------------------------------
// Dependencies are installed with the package.
// ------------------------------------------------------------------------------------------
async function loadDeps() {
  const pw = await import('playwright-core');
  return {chromium: pw.chromium ?? pw.default.chromium};
}

// ------------------------------------------------------------------------------------------
// Chrome discovery: needs M153+ (Page.startScreenRecording).
// ------------------------------------------------------------------------------------------
function chromeMajor(path) {
  const re = /^(\d+)\.\d+\.\d+\.\d+$/;
  if (platform() === 'win32') {
    // chrome.exe --version prints nothing on Windows. Installs keep a version-named folder next to the exe.
    try {
      const v = readdirSync(dirname(path)).map(d => re.exec(d)).filter(Boolean).map(m => +m[1]);
      if (v.length) return Math.max(...v);
    } catch {}
    const ps = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${path.replace(/'/g, "''")}').VersionInfo.ProductVersion`],
      {encoding: 'utf8', timeout: 15000});
    const m = /(\d+)\.\d+\.\d+\.\d+/.exec(ps.stdout ?? '');
    return m ? +m[1] : 0;
  }
  const r = spawnSync(path, ['--version'], {encoding: 'utf8', timeout: 15000});
  const m = /(\d+)\.\d+\.\d+\.\d+/.exec(r.stdout ?? '');
  return m ? +m[1] : 0;
}
// The person's own Chrome comes first: websites can behave differently in Beta, Dev or Canary, so those
// are used only when Chrome itself is too old.
function standardChromePaths(os = platform()) {
  if (os === 'darwin') {
    return ['Google Chrome', 'Google Chrome Beta', 'Google Chrome Dev', 'Google Chrome Canary']
      .map(n => `/Applications/${n}.app/Contents/MacOS/${n}`);
  }
  if (os === 'win32') {
    const roots = [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
    return ['Chrome', 'Chrome Beta', 'Chrome Dev', 'Chrome SxS'].flatMap(c => roots.map(r => join(r, 'Google', c, 'Application', 'chrome.exe')));
  }
  return ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/google-chrome-beta', '/usr/bin/google-chrome-unstable', '/usr/bin/chromium'];
}
// What a Chrome is called, for saying which one is used: "Google Chrome", "Google Chrome Canary".
function chromeName(path) {
  if (/\.app[\\/]/.test(path)) return basename(path);
  const folder = basename(dirname(dirname(path)));
  if (/^Chrome( Beta| Dev| SxS)?$/.test(folder)) return `Google ${folder.replace('SxS', 'Canary')}`;
  return {'google-chrome': 'Google Chrome', 'google-chrome-stable': 'Google Chrome', 'google-chrome-beta': 'Google Chrome Beta',
    'google-chrome-unstable': 'Google Chrome Dev', chromium: 'Chromium', chrome: 'Chrome for Testing'}[basename(path)] ?? basename(path);
}
async function findChrome(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  candidates.push(...standardChromePaths());
  // Chrome for Testing downloaded by Puppeteer (npx @puppeteer/browsers install chrome@stable).
  const puppeteer = join(homedir(), '.cache', 'puppeteer', 'chrome');
  try {
    for (const e of readdirSync(puppeteer).sort((a, b) => b.localeCompare(a, undefined, {numeric: true}))) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-win64/chrome.exe'])
        candidates.push(join(puppeteer, e, sub));
    }
  } catch {}
  const pwDirs = [process.env.PLAYWRIGHT_BROWSERS_PATH, '/opt/pw-browsers', join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'), process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright')].filter(Boolean);
  for (const dir of pwDirs) {
    let entries = [];
    try { entries = readdirSync(dir).filter(e => /^chromium-\d+$/.test(e)); } catch { continue; }
    for (const e of entries) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome',
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win64/chrome.exe']) {
        if (existsSync(join(dir, e, sub))) candidates.push(join(dir, e, sub));
      }
    }
  }
  const seen = new Set(), tried = [];
  for (const c of candidates) {
    if (!c || seen.has(c) || !existsSync(c)) continue;
    seen.add(c);
    const major = chromeMajor(c);
    tried.push(`${c} (M${major || '?'})`);
    if (major >= MIN_CHROME) {
      log(`Using ${chromeName(c)} ${major}.`);
      return c;
    }
    if (c === explicit) break;
  }
  if (explicit && !existsSync(explicit)) throw new UserError(`There is no Chrome at ${explicit}.`);
  const found = tried.length ? ` (found ${tried.join(', ')})` : '';
  throw new UserError(tried.length
    ? `Stand-in needs Google Chrome ${MIN_CHROME} or newer${found}. Update Chrome (Help > About Google Chrome), then try again.`
    : 'Stand-in needs Google Chrome, which isn\'t installed. Install it from https://www.google.com/chrome/, then try again.',
  {link: 'https://www.google.com/chrome/'});
}

// ------------------------------------------------------------------------------------------
// In-page overlay: synthetic cursor (headless Chrome draws none), click ripple, captions, highlight.
// Lives in a closed-off shadow root at max z-index; re-installed on every navigation.
// ------------------------------------------------------------------------------------------
function overlayInit(opts) {
  if (window.__demoOverlay || window.__demoForwarder) return;
  // Pointer events over an <iframe> go to the iframe's document, not ours. Every frame forwards its pointer
  // events to its parent (which adds the iframe's offset) until they reach the top frame's cursor overlay.
  const MSG = '__stand_in_ptr';
  const relay = (type, x, y) => { try { parent.postMessage({[MSG]: 1, type, x, y}, '*'); } catch {} };
  const offsetOf = src => {
    for (const f of document.querySelectorAll('iframe,frame')) {
      if (f.contentWindow !== src) continue;
      const r = f.getBoundingClientRect(), cs = getComputedStyle(f), k = f.offsetWidth ? r.width / f.offsetWidth : 1;
      return [r.left + (f.clientLeft + parseFloat(cs.paddingLeft)) * k, r.top + (f.clientTop + parseFloat(cs.paddingTop)) * k, k];
    }
    return null;
  };
  if (window.top !== window) {
    window.__demoForwarder = true;
    for (const t of ['pointermove', 'pointerdown', 'pointerup']) addEventListener(t, e => relay(t, e.clientX, e.clientY), true);
    addEventListener('message', e => {
      const d = e.data; if (!d || !d[MSG]) return;
      const o = offsetOf(e.source); if (o) relay(d.type, o[0] + d.x * o[2], o[1] + d.y * o[2]);
    });
    return;
  }
  let root, cursor, caption, x = -100, y = -100, shown = false;
  const css = `
    :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
    .cur { position: fixed; left: 0; top: 0; width: ${opts.cursorSize}px; height: ${opts.cursorSize}px;
      margin: ${-opts.cursorSize * 3 / 28}px 0 0 ${-opts.cursorSize * 4 / 28}px; opacity: 0;
      filter: drop-shadow(0 2px 3px rgba(0,0,0,.45)); transition: opacity .2s, scale .12s; transform-origin: 4px 3px; }
    .cur.on { opacity: 1; } .cur.down { scale: .86; }
    .rip { position: fixed; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%;
      border: 3px solid ${opts.accent}; animation: rip .55s ease-out forwards; }
    @keyframes rip { from { opacity: .95; transform: scale(.6); } to { opacity: 0; transform: scale(3.6); } }
    .cap { position: fixed; left: 50%; bottom: 6%; translate: -50% 0; max-width: 78%; padding: .55em 1.1em;
      border-radius: .6em; background: rgba(15,17,26,.88); color: #fff; text-align: center;
      font: 600 ${opts.captionSize}px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: .005em;
      box-shadow: 0 10px 30px rgba(0,0,0,.35); opacity: 0; transform: translateY(12px); transition: opacity .3s, transform .3s; }
    .cap.on { opacity: 1; transform: none; }
    .hl { position: fixed; border-radius: 10px; box-shadow: 0 0 0 4px ${opts.accent}, 0 0 0 9999px rgba(0,0,0,.28);
      opacity: 0; transition: opacity .3s; }
    .hl.on { opacity: 1; }
    /* Keep-alive: Chrome's capturer only emits a frame when something repaints, so a static page gives a
       variable-frame-rate file. A 2px compositor animation at ~1% opacity forces a steady 60fps. */
    .ka { position: fixed; right: 0; bottom: 0; width: 2px; height: 2px; background: #808080;
      animation: ka 1s linear infinite alternate; }
    @keyframes ka { from { opacity: .01; } to { opacity: .02; } }`;
  function ensure() {
    if (root?.host.isConnected) return true;
    if (!document.documentElement) return false;
    const host = document.createElement('demo-overlay');
    root = host.attachShadow({mode: 'open'});
    const style = document.createElement('style');
    style.textContent = css;
    caption = document.createElement('div');
    caption.className = 'cap';
    root.append(style, caption);
    if (opts.keepAlive) {
      const keepAlive = document.createElement('div');
      keepAlive.className = 'ka';
      root.append(keepAlive);
    }
    if (opts.cursor) {
      cursor = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      cursor.setAttribute('class', 'cur');
      cursor.setAttribute('viewBox', '0 0 24 24');
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      shape.setAttribute('d', 'M3 2 L3 19.5 L7.9 15 L11.3 22.4 L14.6 20.9 L11.2 13.6 L18 13.6 Z');
      shape.setAttribute('fill', opts.cursorColor);
      shape.setAttribute('stroke', opts.cursorStroke);
      shape.setAttribute('stroke-width', '1.5');
      shape.setAttribute('stroke-linejoin', 'round');
      cursor.append(shape);
      root.append(cursor);
    }
    cursor = root.querySelector('.cur'); caption = root.querySelector('.cap');
    // Render in the top layer (as a manual popover) so modal <dialog>s and popovers can't cover the cursor.
    host.setAttribute('popover', 'manual');
    host.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;' +
      'padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;z-index:2147483647';
    document.documentElement.append(host);
    raise();
    place();
    return true;
  }
  function raise() {
    const host = root?.host;
    if (!host?.isConnected || !host.showPopover) return;
    try { if (host.matches(':popover-open')) host.hidePopover(); host.showPopover(); } catch {}
  }
  // Something else entered the top layer (modal dialog, popover, fullscreen): re-raise above it.
  const reraise = e => { if (e?.target !== root?.host) queueMicrotask(raise); };
  addEventListener('toggle', reraise, true);
  addEventListener('fullscreenchange', reraise, true);
  new MutationObserver(muts => { if (muts.some(m => m.target.tagName === 'DIALOG')) raise(); })
    .observe(document, {subtree: true, attributes: true, attributeFilter: ['open']});
  function place() {
    if (!cursor) return;
    const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    if (root?.host) root.host.style.zoom = String(1 / z);
    cursor.style.transform = `translate(${x}px, ${y}px)`;
    cursor.classList.toggle('on', shown);
  }
  const onMove = (cx, cy) => { x = cx; y = cy; shown = true; ensure() && place(); };
  const onDown = (cx, cy) => {
    if (!ensure()) return;
    place();
    cursor?.classList.add('down');
    if (!opts.cursor || !opts.clicks) return;
    const r = document.createElement('div'); r.className = 'rip';
    r.style.left = cx + 'px'; r.style.top = cy + 'px';
    root.append(r); setTimeout(() => r.remove(), 650);
  };
  const onUp = () => cursor?.classList.remove('down');
  addEventListener('pointermove', e => onMove(e.clientX, e.clientY), true);
  addEventListener('pointerdown', e => onDown(e.clientX, e.clientY), true);
  addEventListener('pointerup', onUp, true);
  addEventListener('message', e => {
    const d = e.data; if (!d || !d[MSG]) return;
    const o = offsetOf(e.source); if (!o) return;
    const cx = o[0] + d.x * o[2], cy = o[1] + d.y * o[2];
    if (d.type === 'pointermove') onMove(cx, cy); else if (d.type === 'pointerdown') onDown(cx, cy); else onUp();
  });
  // Keep the overlay alive if a SPA wipes <html> children.
  new MutationObserver(() => { if (root && !root.host.isConnected) { root = null; ensure(); } })
    .observe(document, {childList: true, subtree: false});
  document.addEventListener('DOMContentLoaded', ensure);
  window.__demoOverlay = {
    caption(text) {
      if (!ensure()) return;
      if (text) { caption.textContent = text; caption.classList.add('on'); } else caption.classList.remove('on');
    },
    highlight(rect, ms) {
      if (!ensure()) return;
      const h = document.createElement('div'); h.className = 'hl';
      Object.assign(h.style, {left: rect.x - 6 + 'px', top: rect.y - 6 + 'px', width: rect.width + 12 + 'px', height: rect.height + 12 + 'px'});
      root.append(h); requestAnimationFrame(() => h.classList.add('on'));
      setTimeout(() => { h.classList.remove('on'); setTimeout(() => h.remove(), 350); }, ms);
    },
  };
  ensure();
}

function captureInit() {
  const addEventListener = (type, handler, options) =>
    (window.__standInOn ?? EventTarget.prototype.addEventListener.bind(window))(type, handler, options);
  if (window.__demoCaptureInstalled) return;
  window.__demoCaptureInstalled = true;
  const send = ev => window.__demoCaptureEvent?.({...ev, t: Date.now()})
    .catch(error => console.error(`Stand-in could not capture an action: ${error.message}`));
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],' +
    '[role=menuitemcheckbox],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=textbox],' +
    '[role=searchbox],[contenteditable=""],[contenteditable=true]';
  const clean = s => (s ?? '').replace(/\s+/g, ' ').trim();
  // As browsers work it out: the first role listed, except that "presentation" or "none" on something you
  // can click or tab to is ignored (a link marked role="presentation" is still a link to Playwright too).
  const nativeRole = el => (el.tagName === 'A' ? (el.hasAttribute('href') ? 'link' : null)
    : {BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button'}[el.tagName]) ??
    (el.tagName === 'INPUT' ? ({checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', search: 'searchbox',
      range: 'slider'}[el.type] ?? 'textbox') : null);
  const roleOf = el => {
    const given = el.getAttribute('role')?.trim().split(/\s+/)[0];
    if (given && !(/^(presentation|none)$/i.test(given) && (nativeRole(el) || el.hasAttribute('tabindex')))) return given;
    return nativeRole(el);
  };
  // Text as screen readers (and Playwright) read it: parts hidden from them with aria-hidden are left out,
  // such as GitHub's "Issues 5k+ (5k+)", whose name is "Issues (5k+)".
  const spokenText = el => {
    if (!el.querySelector?.('[aria-hidden="true"]')) return clean(el.innerText);
    const parts = [];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) parts.push(child.textContent);
        else if (child.nodeType === 1 && child.getAttribute('aria-hidden') !== 'true' && !/^(SCRIPT|STYLE|TEMPLATE)$/.test(child.tagName) &&
          child.checkVisibility?.() !== false) walk(child);
      }
    };
    walk(el);
    return clean(parts.join(' ').replace(/\s+([)\].,!?:;])/g, '$1').replace(/([(\[])\s+/g, '$1'));
  };
  // Text shown in a web component's slots belongs to the button inside it, as screen readers (and Playwright) see it.
  const textOf = el => {
    const own = spokenText(el);
    if (own) return own;
    const slotted = clean([...el.querySelectorAll?.('slot') ?? []].flatMap(s => s.assignedNodes({flatten: true}))
      .map(n => n.textContent).join(' '));
    return slotted || clean(el.textContent);
  };
  // A <label> that wraps its control also contains the control's text (a select's options): leave that out.
  const labelText = el => {
    const label = el.labels?.[0];
    if (!label) return '';
    const copy = label.cloneNode(true);
    copy.querySelectorAll('select,input,textarea,button,datalist').forEach(n => n.remove());
    return clean(copy.textContent);
  };
  const nameOf = el => {
    const byId = id => el.getRootNode().getElementById?.(id) ?? document.getElementById(id);
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      .map(id => byId(id)).filter(Boolean).map(textOf).join(' ');
    return [el.getAttribute('aria-label'), labelledBy, labelText(el),
      el.tagName === 'INPUT' && ['submit', 'button'].includes(el.type) ? el.value : null, textOf(el), el.getAttribute('title')]
      .map(clean).find(Boolean) ?? '';
  };
  // Ids and class names made up by frameworks or ad scripts ("css-1x2y3z", "offer-0-9OOTW") change between visits.
  // (Also styled-components hashes such as "ieGDnl".)
  // React's ids (":r1:", "«r1»", "_R_5l7d_") and random tokens ("WBVvC") change on every visit.
  const randomPart = p => p.length >= 4 && ((/\d/.test(p) && /[A-Z]/.test(p.slice(1))) ||
    (p.length <= 10 && (p.match(/[A-Z]/g) ?? []).length >= 2 && /[a-z]/.test(p) && !/^[A-Z]?[a-z]+(?:[A-Z][a-z]+)*$/.test(p)));
  // ...and style names made by tools like styled-components: "TitleContent-bmXhJu".
  const generated = s => /\d{3,}|[a-f0-9]{8,}|^(css|sc|jsx|ng|ember)-|__|^(?::r|«r|_r_)/i.test(s) ||
    /^[A-Z][A-Za-z]+-(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]{5,8}$/.test(s) ||
    s.split(/[-_:.]/).some(randomPart) ||
    (/^[a-zA-Z]{5,8}$/.test(s) && (s.match(/[A-Z]/g) ?? []).length >= 2);
  // Events from inside web components (shadow DOM) are retargeted to the component; use the real element.
  const real = e => e.composedPath?.()[0] ?? e.target;
  const up = n => n.parentElement ?? (n.parentNode instanceof ShadowRoot ? n.parentNode.host : null);
  const closestAcross = (el, selector) => {
    for (let n = el; n && n.nodeType === 1; n = up(n)) if (n.matches(selector)) return n;
    return null;
  };
  // Every element in the document, including inside open shadow roots, in document order (as Playwright sees them).
  const allIn = (root, selector, out = []) => {
    for (const n of root.querySelectorAll('*')) {
      if (n.matches(selector)) out.push(n);
      if (n.shadowRoot) allIn(n.shadowRoot, selector, out);
    }
    return out;
  };
  const cssPath = el => {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) {
      if (n.id && !generated(n.id)) { parts.unshift('#' + CSS.escape(n.id)); break; }
      let p = n.tagName.toLowerCase();
      const cls = [...n.classList].find(c => !generated(c));
      if (cls) p += '.' + CSS.escape(cls);
      const sib = n.parentElement ? [...n.parentElement.children].filter(c => c.tagName === n.tagName) : [];
      if (sib.length > 1 && !cls) p += `:nth-of-type(${sib.indexOf(n) + 1})`;
      parts.unshift(p);
    }
    // Playwright's CSS engine looks inside open shadow roots, so "component inner > path" finds the element.
    const host = el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null;
    return (host ? cssPath(host) + ' ' : '') + parts.join(' > ');
  };
  // Several elements can share a role and name ("Read more" on every card): remember which one was used.
  // Hidden copies (a mobile menu, a duplicate table) aren't in the accessibility tree, so Playwright doesn't count them.
  const exposed = n => n.checkVisibility?.({visibilityProperty: true}) !== false && !closestAcross(n, '[aria-hidden="true"]');
  const withIndex = (target, el, role, name) => {
    const same = allIn(document, INTERACTIVE).filter(n => roleOf(n) === role && exposed(n) && nameOf(n) === name);
    const i = same.indexOf(el);
    return same.length > 1 && i > 0 ? {...target, nth: i} : target;
  };
  // A link also remembers where it goes: that picks the right one when several links share a name ("Home"
  // in every menu), and still finds it when its name has changed ("Downtown Dallas Cloudy 53°").
  // Tracking codes ("utm_source", "_ga", "gclid") change on every visit, so they're left out.
  const TRACKING = /^(utm_|_ga$|_gl$|gclid$|fbclid$|msclkid$|mc_|_hs|amp(DeviceId|SessionId)$|_ics$|irclickid$|ref_?src$|icid$)/i;
  const untracked = href => {
    const q = href.indexOf('?');
    if (q < 0) return href;
    const [path, rest] = [href.slice(0, q), href.slice(q + 1)];
    const hash = rest.includes('#') ? rest.slice(rest.indexOf('#')) : '';
    const kept = rest.replace(/#.*$/, '').split('&').filter(p => p && !TRACKING.test(decodeURIComponent(p.split('=')[0])));
    return path + (kept.length ? '?' + kept.join('&') : '') + hash;
  };
  const targetFor = raw => {
    const t = targetOf(raw);
    const link = closestAcross(raw, 'a[href]');
    const written = link?.getAttribute('href');
    let href = written && untracked(written);
    // A very long address (a sign-in page's, full of one-time codes): the page it goes to is enough.
    if (href && href.length > 300) href = href.split(/[?#]/)[0];
    if (t && link && href && href.length <= 300 && !/^(#|javascript:)/i.test(href) && !t.css && !t.testId) return {...t, href};
    return t;
  };
  const targetOf = raw => {
    const el = closestAcross(raw, INTERACTIVE) ?? raw;
    const tid = el.getAttribute?.('data-testid');
    // Many sites put the same test id on every item of a list; only a unique one identifies this element.
    if (tid && allIn(document, `[data-testid="${CSS.escape(tid)}"]`).length === 1) return {testId: tid};
    if (['TEXTAREA', 'SELECT'].includes(el.tagName) || (el.tagName === 'INPUT' && isText(el))) {
      const lab = labelText(el);
      if (lab) return {label: lab};
      if (el.placeholder) return {placeholder: el.placeholder};
      if (el.getAttribute('aria-label')) return {role: roleOf(el), name: el.getAttribute('aria-label')};
      if (el.id && !generated(el.id)) return {css: '#' + CSS.escape(el.id)};
      if (el.name) return {css: `${el.tagName.toLowerCase()}[name="${el.name}"]`};
    }
    // A text box's own content is not its name (it changes as you type), so find it by its place on the page.
    if (isText(el)) {
      const named = el.getAttribute('aria-label') ?? el.getAttribute('aria-placeholder');
      if (named) return {role: roleOf(el) ?? 'textbox', name: clean(named)};
      if (el.id && !generated(el.id)) return {css: '#' + CSS.escape(el.id)};
      return {css: cssPath(el)};
    }
    const role = roleOf(el), name = el.matches?.(INTERACTIVE) ? nameOf(el) : '';
    if (role && name && name.length <= 60) return withIndex({role, name}, el, role, name);
    // A long name (a search result with a description) still starts with something recognisable: its first
    // line that is part of the name (not a number marked hidden from screen readers, say).
    const first = clean((el.innerText ?? '').split('\n').find(l => clean(l) && (!name || name.includes(clean(l)))));
    if (role && first && first.length <= 100 && first !== name) return {role, name: first};
    if (el.tagName === 'IMG' && clean(el.alt)) return {role: 'img', name: clean(el.alt)};
    // A long name on one line (a headline or product name): its start, cut at a word, still finds it, since
    // names match in part. That beats an id that only says where it sits in a list ("card-list-items_1-0").
    if (role && name && name.length > 60) {
      const start = name.slice(0, 60).replace(/\s+\S*$/, '');
      return {role, name: start.length >= 20 ? start : name.slice(0, 60)};
    }
    if (el.id && !generated(el.id)) return {css: '#' + CSS.escape(el.id)};
    // An unlabelled checkbox or radio button is still known by its form name (and value, in a radio group).
    if (['INPUT', 'BUTTON', 'SELECT'].includes(el.tagName) && el.name) {
      const t = el.tagName.toLowerCase(), q = v => JSON.stringify(v);
      return {css: `${t}[name=${q(el.name)}]${el.type === 'radio' ? `[value=${q(el.value)}]` : ''}`};
    }
    if (tid) return {testId: tid, nth: allIn(document, `[data-testid="${CSS.escape(tid)}"]`).indexOf(el)};
    const txt = clean(el.innerText);
    if (txt && txt.length <= 50) return {text: txt};
    // Longer text (a headline): its first words, which still find it.
    const opening = clean((el.innerText ?? '').split('\n').find(l => l.trim())).slice(0, 60).replace(/\s+\S*$/, '');
    if (opening.length >= 20) return {text: opening};
    return {css: cssPath(el)};
  };
  // A click that closes a banner, a cookie notice or a pop-up. These often don't appear again when re-recording
  // (the site remembers), so their steps become optional.
  // The whole name is one of these ("Accept all cookies", "No thanks", "×"), or it's short and says close or dismiss.
  // Also the usual words in German, French, Spanish, Italian, Portuguese, Dutch, Japanese and Korean.
  const DISMISS_NAME = /^(?:x|×|✕|✖|close|dismiss|minimi[sz]e|hide|no,? thanks?|not now|maybe later|skip|got it|ok(?:ay)?|accept(?: all)?(?: cookies)?|i? ?agree|allow(?: all)?(?: cookies)?|reject(?: all)?(?: cookies)?|decline|continue without accepting|schlie(?:ß|ss)en|(?:alle )?akzeptieren|zustimmen|(?:alle )?ablehnen|einverstanden|nein,? danke|später|fermer|(?:tout )?accepter|j'accepte|(?:tout )?refuser|continuer sans accepter|non,? merci|plus tard|cerrar|aceptar(?: todo| todas| y cerrar)?|rechazar(?: todo| todas)?|de acuerdo|no,? gracias|más tarde|chiudi|accetta(?: tutto| tutti)?|rifiuta(?: tutto| tutti)?|accetto|no,? grazie|fechar|aceitar(?: todos| tudo)?|rejeitar(?: todos)?|concordo|sluiten|(?:alles )?accepteren|weigeren|akkoord|閉じる|(?:すべて)?同意(?:する)?|すべて許可|拒否(?:する)?|닫기|(?:모두 )?동의|거부|확인)[.!]?$/i;
  const DISMISS = {test: s => DISMISS_NAME.test(s) || (s.length <= 30 && /\b(?:close|dismiss|schlie(?:ß|ss)en|fermer|cerrar|chiudi|fechar|sluiten)\b|閉じる|닫기/i.test(s))};
  const POPUP = /cookie|consent|gdpr|banner|modal|popup|pop-up|overlay|lightbox|backdrop|interstitial|survey|toast|newsletter|promo|offer|onetrust|didomi|cmp\b/i;
  // A pop-up is a dialog, or something that floats over the page (fixed or sticky) and is named like one.
  // The page itself doesn't count, even when <body> has a class such as "overlay-banner-open".
  const inPopup = el => {
    let named = false;
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 10; n = up(n), i++) {
      if (/^(BODY|HTML|MAIN)$/.test(n.tagName)) return false;
      if (n.matches('[role=dialog],[role=alertdialog],dialog,[aria-modal=true]')) return true;
      named ||= POPUP.test(`${n.id} ${typeof n.className === 'string' ? n.className : ''} ${n.getAttribute('aria-label') ?? ''}`);
      if (named && /^(fixed|sticky)$/.test(getComputedStyle(n).position)) {
        // A site's own header or navigation bar stays on screen too, but it isn't a pop-up.
        return !n.matches('header,nav,[role=banner],[role=navigation],[role=menubar]');
      }
    }
    return false;
  };
  const isDismiss = (el, name) => {
    if (DISMISS.test(clean(name)) || DISMISS.test(clean(el.getAttribute?.('title')))) return true;
    if (!inPopup(el)) return false;
    // A link in a pop-up that goes to another page is a step of the demo (a sign-in menu's "Continue"), not
    // a way to close the pop-up.
    const link = el.closest?.('a[href]');
    const href = link?.getAttribute('href') ?? '';
    if (link && href && !/^(#|javascript:)/i.test(href) && link.href.split('#')[0] !== location.href.split('#')[0]) return false;
    // A short button or link in a pop-up, or a click on the pop-up's backdrop, closes it.
    return (/^(?:button|link)$/.test(roleOf(el) ?? '') && clean(name).length <= 30) || !el.matches(INTERACTIVE);
  };
  const isText = el => el && (el.tagName === 'TEXTAREA' || el.isContentEditable ||
    (el.tagName === 'INPUT' && !['checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'range', 'file', 'color'].includes(el.type)));
  let down = null;
  addEventListener('pointerdown', e => {
    if (e.isTrusted && e.button === 0) down = {x: e.clientX, y: e.clientY, el: real(e)};
  }, true);
  addEventListener('pointerup', e => {
    if (!e.isTrusted || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > 12) {
      const over = document.elementFromPoint(e.clientX, e.clientY) ?? real(e);
      send({kind: 'drag', target: targetFor(down.el), to: targetFor(over)});
      down = {dragged: true};
      return;
    }
    down = null;
  }, true);
  // Menus that open when you point at a nav item: remember what was pointed at, so a click inside the menu
  // can be preceded by pointing at the item that opened it (re-recording can't reach a link in a closed menu).
  let pointed = [];
  const NAV = 'nav,ul,ol,[role=menubar],[role=navigation],header,body,html';
  // Where a nav item's menu would be: what it controls, or the wrapper it shares with its menu (a list item).
  const menuArea = h => {
    const ids = (h.getAttribute('aria-controls') ?? '').split(/\s+/).filter(Boolean);
    const controlled = ids.map(id => h.getRootNode().getElementById?.(id) ?? document.getElementById(id)).filter(Boolean);
    const wrapper = up(h);
    const wrapper2 = wrapper && !wrapper.matches(NAV) ? up(wrapper) : null;
    const shared = [wrapper2, wrapper].find(w => w && !w.matches(NAV));
    return [...controlled, ...(shared ? [shared] : [])];
  };
  const SHOWN_ITEMS = 'a[href],button,input,[role=menuitem],[role=link],[role=button]';
  // Placed above or left of the page itself, where no scrolling reaches: how some sites hide a closed menu.
  const parked = r => r.right + scrollX <= 0 || r.bottom + scrollY <= 0;
  const visibleIn = areas => areas.reduce((n, a) => n + [...a.querySelectorAll(SHOWN_ITEMS)].filter(x => {
    const r = x.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !parked(r) && getComputedStyle(x).visibility !== 'hidden';
  }).length, 0);
  // What could be clicked when each item was pointed at, so a click on something that wasn't there yet
  // shows it was revealed by pointing, even when the menu is drawn elsewhere on the page. Taken at most every
  // 300 ms, to stay quick on big pages.
  const canSee = el => el.checkVisibility?.({checkOpacity: true, checkVisibilityCSS: true}) ?? true;
  // On screen and not clipped or covered: the item itself is what's at its centre. (Something scrolled out
  // of view still counts: scrolling doesn't reveal menus.)
  const reallyShown = el => {
    if (!canSee(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || parked(r)) return false;
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
  };
  let shown = {t: 0, set: null};
  const shownNow = () => {
    if (Date.now() - shown.t > 300) shown = {t: Date.now(), set: new WeakSet([...document.querySelectorAll(SHOWN_ITEMS)].filter(reallyShown))};
    return shown.set;
  };
  let lastAction = 0;
  addEventListener('keydown', e => { if (e.isTrusted && e.key !== 'Shift') { lastAction = Date.now(); shown.t = 0; } }, true);
  addEventListener('wheel', e => { if (e.isTrusted) { lastAction = Date.now(); shown.t = 0; } }, {capture: true, passive: true});
  // (pointerover comes before anything the site does when the pointer arrives, such as opening a menu on
  // pointerenter; mouseover comes after.)
  addEventListener('pointerover', e => {
    if (!e.isTrusted || e.pointerType === 'touch') return;
    const el = closestAcross(real(e), INTERACTIVE);
    if (!el || el === pointed.at(-1)?.el) return;
    const areas = menuArea(el);
    pointed = [...pointed.filter(p => p.el !== el), {el, t: Date.now(), areas, before: visibleIn(areas), seen: shownNow()}]
      // Enough to get from the item that opened a big menu to a link at its far end, past the items between.
      .filter(p => Date.now() - p.t <= 20000).slice(-40);
  }, true);
  // Pointing that shows something to look at, with no click after it: a menu, or a tip that appears when
  // you rest on an item. When the pointer has rested on an item for a moment and something new has
  // appeared there (and nothing else happened meanwhile, such as scrolling), record pointing at it.
  const TIPS = '[role=tooltip],[role=menu],[role=listbox]';
  const POINTABLE = `${INTERACTIVE},[aria-describedby],[aria-haspopup],[aria-expanded],[data-tooltip],[data-tip]`;
  const tipsFor = el => {
    const described = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
      .map(id => el.getRootNode().getElementById?.(id) ?? document.getElementById(id)).filter(Boolean);
    return [...document.querySelectorAll(TIPS), ...described].filter(reallyShown);
  };
  const near = (a, b, gap = 400) => {
    const r = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    return Math.max(r.left - q.right, q.left - r.right, r.top - q.bottom, q.top - r.bottom) <= gap;
  };
  let resting = null;
  addEventListener('pointerover', e => {
    if (!e.isTrusted || e.pointerType === 'touch') return;
    const el = closestAcross(real(e), POINTABLE);
    if (!el || el === resting?.el) return;
    clearTimeout(resting?.timer);
    const r = {el, t: Date.now(), seen: shownNow(), tips: new Set(tipsFor(el)), expanded: el.getAttribute('aria-expanded')};
    r.timer = setTimeout(() => {
      if (resting !== r || r.left || !el.isConnected || lastAction >= r.t) return;
      const areas = menuArea(el);
      const revealed = tipsFor(el).some(x => !r.tips.has(x)) ||
        (el.getAttribute('aria-expanded') === 'true' && r.expanded !== 'true') ||
        [...document.querySelectorAll(SHOWN_ITEMS)].some(x => !r.seen.has(x) && x !== el && !x.contains(el) &&
          (areas.some(a => a.contains(x)) || near(x, el)) && reallyShown(x));
      if (revealed) send({kind: 'hover', target: targetFor(el), reveals: true});
    }, 700);
    resting = r;
  }, true);
  // (Not :hover, which the browser doesn't always update when something appears beside the pointer.)
  addEventListener('pointerout', e => {
    if (e.isTrusted && resting && resting.el.contains(real(e)) && !resting.el.contains(e.relatedTarget)) resting.left = true;
  }, true);
  // The item most recently pointed at (since your last click or key press) that revealed the clicked item.
  const openedBy = el => {
    for (const p of [...pointed].reverse()) {
      if (p.el === el || p.t < lastAction || Date.now() - p.t > 20000 || !p.el.isConnected || p.el.contains(el) || el.contains(p.el)) continue;
      // Its menu holds the clicked item, and pointing showed something new there.
      if (p.areas.some(a => a.contains(el)) && visibleIn(p.areas) > p.before) return p.el;
      // Or the clicked item wasn't there to click when this was pointed at (a menu drawn elsewhere).
      // (Not just after a click or key, while what that brought up is still appearing.)
      if (p.seen && p.t - lastAction > 600 && !p.seen.has(el) && el.matches(SHOWN_ITEMS) && canSee(el)) return p.el;
    }
    return null;
  };
  // Enter in a form, or on a focused button, makes the browser click the button. That click comes from the
  // key, which is already a step; recording it too would click again when re-recording. (Space isn't a step, so a
  // click from Space is kept.)
  let lastKey = null;
  addEventListener('keydown', e => { if (e.isTrusted) lastKey = {key: e.key, t: Date.now()}; }, true);
  addEventListener('click', e => {
    if (!e.isTrusted) return;
    if (down?.dragged) { down = null; return; }
    if (e.detail === 0 && lastKey?.key === 'Enter' && Date.now() - lastKey.t < 1000) return;
    const t = real(e);
    if (t.tagName === 'SELECT' || t.tagName === 'OPTION') return;
    // A site that redraws a button the moment it's pressed makes the browser report the click on something
    // around it (often the whole page). Then what was pressed is what was clicked.
    const p = pressed && Date.now() - pressed.at < 2000 ? pressed : null;
    pressed = null;
    const about = p && p.raw !== t && (!p.raw.isConnected || t.contains?.(p.raw)) ? p : describeClick(t);
    lastAction = Date.now();
    shown.t = 0;
    if (about.menu) send({kind: 'hover', target: about.menuTarget});
    send({kind: 'click', target: about.target, button: e.button === 2 ? 'right' : undefined, dismiss: about.dismiss || undefined});
  }, true);
  // What a click on `t` means, worked out while `t` is still on the page.
  function describeClick(t) {
    const el = closestAcross(t, INTERACTIVE) ?? t;
    const menu = openedBy(el);
    // A click on plain content (not a link, button or anything the site made clickable) is incidental, such
    // as clicking to focus the page; if that content isn't there when re-recording, carry on.
    const plain = !closestAcross(t, INTERACTIVE) && getComputedStyle(t).cursor !== 'pointer';
    return {raw: t, target: targetFor(t), menu, menuTarget: menu && targetFor(menu), dismiss: isDismiss(el, nameOf(el)) || plain};
  }
  let pressed = null;
  addEventListener('pointerdown', e => {
    if (!e.isTrusted || e.button !== 0) return;
    try { pressed = {...describeClick(real(e)), at: Date.now(), x: e.clientX, y: e.clientY}; } catch { pressed = null; }
  }, true);
  // If what was pressed is gone by the time the button comes up, the browser fires no click at all, though
  // the site acted on the press. Record the click from what was pressed.
  addEventListener('pointerup', e => {
    const p = pressed;
    if (!e.isTrusted || !p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) return;
    setTimeout(() => {
      if (pressed !== p || p.raw.isConnected) return;
      pressed = null;
      lastAction = Date.now();
      shown.t = 0;
      if (p.menu) send({kind: 'hover', target: p.menuTarget});
      send({kind: 'click', target: p.target, dismiss: p.dismiss || undefined});
    }, 80);
  }, true);
  // Typing counts only in a frame the person has used (clicked, pressed a key, pasted or dropped
  // something in). Scripts can put text in a box in ways the browser counts as real, as bot checks do
  // when probing the browser from a frame of their own, and those mustn't become steps. (Not tied to key
  // presses: autofill and dictation type without them.)
  let used = false;
  for (const type of ['pointerdown', 'keydown', 'paste', 'drop']) addEventListener(type, e => { if (e.isTrusted) used = true; }, true);
  // Which box the typing is in, even if the site renames it as you type (a search box whose label
  // changes once suggestions appear, say), so it stays one step.
  const fields = new WeakMap();
  let fieldCount = 0;
  addEventListener('input', e => {
    const el = real(e);
    if (!e.isTrusted || !isText(el) || !used) return;
    const secret = el.type === 'password';
    // A search box: what you type there brings up results, not a chat answer next to the box.
    const words = `${el.type ?? ''} ${el.getAttribute('role') ?? ''} ${el.name ?? ''} ${el.id ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.placeholder ?? ''}`;
    const search = el.type === 'search' || el.closest('[role=search],form[role=search]') != null ||
      /\bsearch|searchbox|\bq\b|query|\bfind\b|such|recherch|busca|\bcerca|pesquis|zoek|sök|検索|검색/i.test(words);
    if (!fields.has(el)) fields.set(el, ++fieldCount);
    send({kind: 'input', target: targetFor(el), field: fields.get(el), value: secret ? '' : (el.isContentEditable ? el.innerText : el.value), secret,
      search: search || undefined});
  }, true);
  addEventListener('change', e => {
    const el = real(e);
    if (!e.isTrusted || el.tagName !== 'SELECT') return;
    const o = el.selectedOptions[0];
    send({kind: 'select', target: targetFor(el), value: el.value, label: clean(o?.textContent)});
  }, true);
  addEventListener('keydown', e => {
    if (!e.isTrusted || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    const t = real(e);
    const mod = (e.ctrlKey || e.metaKey) ? 'ControlOrMeta+' : '';
    const special = ['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End'];
    if (isText(t) && !mod && e.key !== 'Enter' && e.key !== 'Escape' && e.key !== 'Tab' && !e.key.startsWith('Arrow')) return;
    if (isText(t) && mod && ['a', 'c', 'v', 'x', 'z'].includes(e.key.toLowerCase())) return;
    if (!special.includes(e.key) && !mod) return;
    send({kind: e.key === 'Enter' && !mod && !e.shiftKey && isText(t) ? 'enter' : 'press',
      key: (e.shiftKey && mod ? 'Shift+' : '') + mod + (e.key.length === 1 ? e.key.toUpperCase() : e.key),
      target: isText(t) ? targetFor(t) : undefined, field: isText(t) ? fields.get(t) : undefined});
  }, true);
  // Going back or forward with the browser's buttons or shortcuts happens outside the page, so nothing
  // else records it. Notice arriving that way and record going to that page, or re-recording would carry on
  // from the wrong one.
  if (window.top === window) {
    const arrived = () => send({kind: 'history', url: location.href});
    addEventListener('pageshow', e => {
      if (e.persisted || performance.getEntriesByType('navigation')[0]?.type === 'back_forward') arrived();
    });
    // Within the same page (a site that changes its address as you move around it): the browser's own
    // record of the move says whether it was back or forward, unlike popstate, which a #link fires too.
    window.navigation?.addEventListener('navigate', e => {
      if (e.navigationType === 'traverse' && e.destination.sameDocument) send({kind: 'history', url: e.destination.url});
    });
  }
  const scrollable = n => /(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight;
  addEventListener('wheel', e => {
    if (!e.isTrusted) return;
    let sc = real(e);
    while (sc && sc !== document.body && sc !== document.documentElement && !scrollable(sc)) sc = up(sc);
    const inner = sc && sc !== document.body && sc !== document.documentElement;
    const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY, container = inner ? targetFor(sc) : null;
    // Wheeling over an iframe that can't scroll itself (an ad, an embed) scrolls the page around it. (Some
    // are taller than they show but can't scroll, so see whether the frame actually moved.)
    if (window.top === window || inner) return send({kind: 'wheel', dy, container});
    const root = document.scrollingElement ?? document.documentElement, before = root.scrollTop;
    if (root.scrollHeight <= innerHeight + 1) return send({kind: 'wheel', dy, container, page: true});
    setTimeout(() => send({kind: 'wheel', dy, container, page: root.scrollTop === before || undefined}), 150);
  }, {capture: true, passive: true});
}

const PAUSE_MS = 3000; // longest pause kept in a recording's video
const PLAN_PAUSE_MS = 1000; // longest pause between steps kept in its plan

class StepBuilder {
  constructor() {
    this.steps = []; this.typing = null; this.lastT = 0; this.lastWheelT = 0; this.secrets = 0; this.lastSubmit = null;
    this.navT = 0;
    // When each step happened (the time of the event that made it), for adding captions to the video afterwards.
    this.times = new Map();
  }
  timeOf(step) { return this.times.get(step); }
  // The recorded tab's main page changed URL at time t (full load or single-page-app route change).
  noteNavigation(t) { this.navT = t; }
  same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  // The box being typed in, by name or by the page's own count of boxes: a site may rename it as you type
  // (a search box whose label changes once suggestions appear), and it keeps the name it had at first.
  sameBox(ev, target) {
    return this.same(this.typing.target, target) ||
      (ev.field != null && ev.field === this.typing.field && JSON.stringify(target?.frame ?? null) === this.typing.frame);
  }
  flush() {
    if (!this.typing) return;
    const {target, text, submit, secret, search, t} = this.typing;
    const step = {action: 'type', target, text: secret ? 'SET-ME: password (not captured)' : text, clear: true};
    if (t != null) this.times.set(step, t);
    if (search) (this.searchSteps ??= new WeakSet()).add(step);
    if (submit) step.submit = true;
    if (secret) this.secrets++;
    const prev = this.steps.at(-1);
    if (prev?.action === 'click' && this.same(prev.target, target)) this.steps.pop();
    this.steps.push(step);
    this.typing = null;
  }
  // A pause longer than 2.5 s becomes a wait. After a question is submitted in a text field (Enter, or a
  // click right after typing, such as Send) and the page stays put, the pause was almost certainly an
  // answer appearing, as in a chat assistant. Then the wait follows the answer around that field instead
  // of lasting a fixed time, so a slower answer when re-recording isn't cut off. `minMs` (about half your pause,
  // allowing for reading time) rides out "thinking" pauses where nothing on screen changes.
  gap(t) {
    const g = this.lastT ? t - this.lastT : 0;
    const prev = this.steps.at(-1);
    if (!(g > 2500 && prev && prev.action !== 'wait' && prev.action !== 'waitForStable')) return;
    const before = this.steps.at(-2);
    const asked = prev.action === 'type' && prev.submit ? prev
      : ['click', 'press'].includes(prev.action) && before?.action === 'type' && !before.submit ? before : null;
    // A search box brings up results, which take a fixed wait like any page; only a chat box gets an answer.
    const field = asked && !this.searchSteps?.has(asked) ? asked.target : null;
    const typed = String((prev.action === 'type' ? prev : before)?.text ?? '');
    const navigated = this.navT >= this.lastT && this.navT <= t;
    if (field && !navigated && !typed.startsWith('SET-ME')) {
      const minMs = Math.max(0, Math.min(15000, Math.round((g - 3000) * 0.5 / 100) * 100));
      this.steps.push({action: 'waitForStable', around: field, ...(minMs ? {minMs} : {}), pauseAfter: 2500,
        note: `captured: you waited ${(g / 1000).toFixed(1)}s for an answer here`});
    } else {
      // Anything else was hesitation, not something the viewer needs to see: keep a second of it, so the
      // re-recording moves briskly from one step to the next. (Waits for pages and answers are separate steps
      // and keep their full length.)
      this.steps.push({action: 'wait', ms: PLAN_PAUSE_MS,
        note: `captured: you paused ${(g / 1000).toFixed(1)}s here; shortened (raise ms to keep more)`});
    }
    this.times.set(this.steps.at(-1), this.lastT);
  }
  // Chat boxes often fire one more input event right after Enter (the newline, or the box being cleared).
  // That is part of submitting, not new typing; recording it would ask the question a second time.
  isSubmitEcho(ev, target) {
    const s = this.lastSubmit;
    if (ev.kind !== 'input' || !s || !this.same(s.target, target) || ev.t - s.t > 1500) return false;
    const v = String(ev.value ?? '').trim();
    return v === '' || v === String(s.text ?? '').trim();
  }
  add(ev, frame) {
    const withFrame = tg => tg && frame ? {...tg, frame} : tg;
    const target = withFrame(ev.target);
    if (this.isSubmitEcho(ev, target)) return false;
    if (ev.kind !== 'input') this.lastSubmit = null;
    if (ev.kind !== 'input' && ev.kind !== 'enter') this.flush();
    if (!this.typing) this.gap(ev.t, frame);
    switch (ev.kind) {
      case 'input': {
        if (this.typing && !this.sameBox(ev, target)) this.flush();
        if (!this.typing) this.typing = {target, text: ev.value, secret: ev.secret, search: ev.search, field: ev.field, frame: JSON.stringify(target?.frame ?? null), t: ev.t};
        else this.typing.text = ev.value;
        break;
      }
      case 'history':
        this.steps.push({action: 'goto', url: ev.url, note: 'captured: you went back or forward in the browser'});
        break;
      case 'address':
        this.steps.push({action: 'goto', url: ev.url, note: 'captured: you typed this address'});
        break;
      case 'enter':
        if (this.typing && this.sameBox(ev, target)) {
          this.typing.submit = true;
          this.lastSubmit = {target, text: this.typing.text, t: ev.t};
          this.flush();
        }
        else { this.flush(); this.steps.push({action: 'press', key: 'Enter'}); }
        break;
      case 'click': {
        const prev = this.steps.at(-1);
        if (prev?.action === 'click' && this.same(prev.target, target) && ev.t - this.lastT < 450) prev.double = true;
        // Closing a pop-up or banner: it may not appear when re-recording, so don't fail (or wait long) if it's missing.
        else this.steps.push({action: 'click', target, ...(ev.button ? {button: ev.button} : {}),
          ...(ev.dismiss ? {optional: true, timeout: 3000} : {})});
        break;
      }
      case 'select': {
        const prev = this.steps.at(-1);
        if (prev?.action === 'click' && this.same(prev.target, target)) this.steps.pop();
        this.steps.push({action: 'select', target, label: ev.label, ...(ev.value !== ev.label ? {value: ev.value} : {})});
        break;
      }
      case 'press': this.steps.push({action: 'press', key: ev.key}); break;
      case 'hover': {
        const prev = this.steps.at(-1);
        if (['click', 'hover'].includes(prev?.action) && this.same(prev.target, target)) {
          // Pointing that showed a menu, then a click in it: the click opens the menu itself if it must, so
          // the pointing step isn't worth failing over.
          if (prev.action === 'hover' && !ev.reveals) Object.assign(prev, {optional: true, timeout: 3000});
          break;
        }
        // Pointing that showed something to look at (a menu or a tip): part of the demo, so hold it there.
        if (ev.reveals) this.steps.push({action: 'hover', target, ms: 1000});
        // Pointing at a nav item opened the menu clicked next. Only a help for that click (which opens the
        // menu itself if it must), so not worth failing over.
        else this.steps.push({action: 'hover', target, ms: 500, optional: true, timeout: 3000});
        break;
      }
      case 'drag': this.steps.push({action: 'drag', target, to: withFrame(ev.to)}); break;
      case 'wheel': {
        // No inner scroll container: inside an iframe it's that frame's own document that scrolls.
        const container = ev.page ? undefined : withFrame(ev.container) ?? (frame ? {frame, css: 'html'} : undefined);
        const prev = this.steps.at(-1);
        if (prev?.action === 'scroll' && this.same(prev.target, container) && ev.t - this.lastWheelT < 700) prev.by += ev.dy;
        else this.steps.push({action: 'scroll', by: ev.dy, ...(container ? {target: container} : {})});
        this.lastWheelT = ev.t;
        break;
      }
    }
    for (const s of this.steps) if (s.action === 'scroll') s.by = Math.round(s.by);
    for (const s of this.steps) if (!this.times.has(s)) this.times.set(s, ev.t);
    this.lastT = ev.t;
    return true;
  }
  snapshot() {
    const steps = this.steps.map(x => ({...x}));
    if (this.typing) steps.push({action: 'type', target: this.typing.target, text: this.typing.secret ? 'SET-ME: password (not captured)' : this.typing.text, clear: true});
    return steps;
  }
  finish(t) { this.flush(); this.gap(t, null); this.steps = this.steps.filter(s => !(s.action === 'scroll' && Math.abs(s.by) < 20)); return this.steps; }
}

const PACE = {relaxed: 1.35, normal: 1, brisk: 0.7};
const sleep = ms => new Promise(r => setTimeout(r, ms));
class AssistantResponseError extends Error {}

// Chrome without a window calls itself HeadlessChrome, which some sites take for a bot. With --headless it
// introduces itself as the Chrome it is.
async function soundLikeChrome(page) {
  const cdp = await page.context().newCDPSession(page);
  const {userAgent} = await cdp.send('Browser.getVersion');
  if (!/HeadlessChrome/.test(userAgent)) return;
  const version = /Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? '', major = version.split('.')[0];
  const brands = v => [{brand: 'Google Chrome', version: v}, {brand: 'Chromium', version: v}, {brand: 'Not_A Brand', version: '24'}];
  await cdp.send('Emulation.setUserAgentOverride', {userAgent: userAgent.replace('HeadlessChrome', 'Chrome'),
    userAgentMetadata: {brands: brands(major), fullVersionList: brands(version), fullVersion: version,
      platform: {darwin: 'macOS', win32: 'Windows'}[process.platform] ?? 'Linux', platformVersion: '',
      architecture: process.arch.startsWith('arm') ? 'arm' : 'x86', model: '', mobile: false, bitness: '64'}});
}

// While re-recording, Chrome ignores the person's mouse and keyboard, so only the automation shows in the
// video. Chrome can only ignore all input, so the automation's mouse and typing go on the same connection
// as the switch, letting each of its events through on its own. Other keys (shortcuts) go through
// Playwright with the switch off for that moment, and the mouse is put back where the automation left it
// afterwards. A page loaded in a new process starts listening again, so the switch goes on after each.
async function ignoreThePerson(page) {
  const cdp = await page.context().newCDPSession(page);
  const ignore = on => cdp.send('Input.setIgnoreInputEvents', {ignore: on});
  await ignore(true);

  const at = {x: 0, y: 0, button: 'none', buttons: 0, clickCount: 0};
  const BUTTONS = {left: 1, right: 2, middle: 4};
  // The switch off, the event, the switch on: sent together, so Chrome handles them one after another.
  const send = event => Promise.all([ignore(false), cdp.send('Input.dispatchMouseEvent', event), ignore(true)])
    .then(() => { putBack(); });
  // Now and then one of the person's moves still gets in at that moment, and Chrome would go on treating
  // that spot as where the mouse is (hovering there, and faking moves there when the page scrolls). So
  // once the automation pauses, the page is asked where the mouse last was, and if it wasn't where the
  // automation left it, it's put back (a few times at most: each try could let one in too).
  await page.addInitScript(() => {
    addEventListener('mousemove', e => { window.__standInMouse = [e.clientX, e.clientY]; }, true);
    // The automation scrolls the page itself, never with the wheel, so a wheel turn can only be the
    // person's: it mustn't scroll the page.
    addEventListener('wheel', e => { e.preventDefault(); e.stopImmediatePropagation(); }, {capture: true, passive: false});
  });
  let pause = null;
  const putBack = () => {
    clearTimeout(pause);
    pause = setTimeout(async () => {
      for (let i = 0; i < 3; i++) {
        const last = await page.evaluate(() => window.__standInMouse).catch(() => null);
        if (!last || Math.hypot(last[0] - at.x, last[1] - at.y) < 2) return;
        await Promise.all([ignore(false), cdp.send('Input.dispatchMouseEvent', moved()), ignore(true)]).catch(() => {});
        await sleep(30);
      }
    }, 100);
    pause.unref?.();
  };
  const moved = () => ({type: 'mouseMoved', x: at.x, y: at.y, button: at.buttons ? at.button : 'none', buttons: at.buttons});
  // The switch takes hold in a newly loaded page once an event has gone through it, so the automation's
  // mouse is put where it was (the person's may have moved in the meantime).
  const again = () => send(moved()).catch(() => {});
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) again(); });
  page.on('domcontentloaded', again);
  page.on('load', again);
  const mouse = page.mouse;
  mouse.move = async (x, y, {steps = 1} = {}) => {
    const from = {...at};
    for (let i = 1; i <= steps; i++) {
      at.x = from.x + (x - from.x) * i / steps; at.y = from.y + (y - from.y) * i / steps;
      await send(moved());
    }
  };
  mouse.down = async ({button = 'left', clickCount = 1} = {}) => {
    Object.assign(at, {button, clickCount}); at.buttons |= BUTTONS[button] ?? 1;
    await send({type: 'mousePressed', x: at.x, y: at.y, button, buttons: at.buttons, clickCount});
  };
  mouse.up = async ({button = 'left', clickCount = 1} = {}) => {
    at.buttons &= ~(BUTTONS[button] ?? 1);
    await send({type: 'mouseReleased', x: at.x, y: at.y, button, buttons: at.buttons, clickCount});
  };
  mouse.click = async (x, y, options = {}) => { await mouse.move(x, y); await mouse.down(options); await mouse.up(options); };
  mouse.wheel = async (deltaX, deltaY) => send({type: 'mouseWheel', x: at.x, y: at.y, deltaX, deltaY, button: 'none', buttons: at.buttons});
  // Letters, digits, spaces, Backspace and Enter: sent directly, like Playwright does.
  const KEYS = {Backspace: [8, 'Backspace'], Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Escape: [27, 'Escape'],
    ArrowLeft: [37, 'ArrowLeft'], ArrowUp: [38, 'ArrowUp'], ArrowRight: [39, 'ArrowRight'], ArrowDown: [40, 'ArrowDown'], ' ': [32, 'Space', ' ']};
  const keyFor = key => KEYS[key] ?? (/^[a-z]$/i.test(key) ? [key.toUpperCase().charCodeAt(0), `Key${key.toUpperCase()}`, key]
    : /^\d$/.test(key) ? [key.charCodeAt(0), `Digit${key}`, key] : null);
  const tap = ([keyCode, code, text], key) => Promise.all([ignore(false),
    cdp.send('Input.dispatchKeyEvent', {type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, ...(text ? {text, unmodifiedText: text} : {})}),
    cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode}), ignore(true)]).then(() => { putBack(); });
  let open = 0;
  for (const name of ['down', 'up', 'press', 'type', 'insertText']) {
    const original = page.keyboard[name].bind(page.keyboard);
    page.keyboard[name] = async (...args) => {
      const key = (name === 'press' || name === 'type') && typeof args[0] === 'string' && !args[1] && keyFor(args[0]);
      if (key) return tap(key, args[0]);
      if (open++ === 0) await ignore(false);
      try { return await original(...args); } finally {
        // Anything the person did in that moment is undone by putting the mouse back.
        if (--open === 0) { await Promise.all([cdp.send('Input.dispatchMouseEvent', moved()), ignore(true)]).catch(() => {}); putBack(); }
      }
    };
  }
}

class Actor {
  constructor(page, plan) {
    this.page = page;
    this.plan = plan;
    this.k = PACE[plan.pace ?? 'normal'] ?? 1;
    const {width, height} = plan.viewport;
    this.mouse = {x: width * 0.55, y: height * 0.6};
    // When the page last started and finished going to a new address, so steps can wait for page loads.
    this.navStarted = 0; this.navCommitted = 0;
    page.on('request', r => {
      try { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) this.navStarted = Date.now(); } catch {}
    });
    page.on('framenavigated', f => { if (f === page.mainFrame()) this.navCommitted = Date.now(); });
  }
  wait(ms) { return this.page.waitForTimeout(Math.round(ms * this.k)); }

  // `hidden`: also match elements that aren't visible, such as links in a closed menu.
  locator(target, {hidden = false} = {}) {
    const p = this.page;
    if (typeof target === 'string') return p.locator(target);
    const {role, name, text, label, placeholder, testId, css, exact, nth, within, frame} = target;
    // `frame`: CSS selector of an <iframe> (or an array, outermost first, for nested frames).
    let base = p;
    for (const f of frame == null ? [] : [].concat(frame)) base = base.frameLocator(f);
    if (within) base = this.locator(frame != null && typeof within === 'object' && within.frame == null ? {...within, frame} : within);
    // `nth` picks one of several elements with the same role and name, so match that name exactly.
    // Numbers in a name (article counts, prices, dates) change between visits, so any number matches.
    // (Quotes as codes: Playwright can't read a pattern with a quote in it.)
    const pattern = n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/\d[\d.,]*/g, '\\d[\\d.,]*')
      .replace(/['"`]/g, c => `\\x${c.charCodeAt(0).toString(16)}`);
    // Otherwise the name may be part of a longer one ("Sign in" in "Sign in to GitHub"), but only as whole
    // words: a button "OK" must not find "Cookies Settings".
    const named = name == null ? {} : exact || typeof name !== 'string' ? {name, exact: !!exact}
      : nth != null ? {name: new RegExp(`^\\s*${pattern(name)}\\s*$`, 'i')}
      : {name: new RegExp(`(?<![\\p{L}\\p{N}])${pattern(name.trim())}(?![\\p{L}\\p{N}])`, 'iu')};
    let loc = role ? base.getByRole(role, hidden ? {...named, includeHidden: true} : named)
      : text != null ? base.getByText(text, {exact: !!exact})
      : label != null ? base.getByLabel(label, {exact: !!exact})
      : placeholder != null ? base.getByPlaceholder(placeholder, {exact: !!exact})
      : testId != null ? base.getByTestId(testId)
      : css != null ? base.locator(css) : null;
    if (!loc) throw new Error(`Unrecognised target ${JSON.stringify(target)}`);
    return nth != null ? loc.nth(nth) : loc;
  }

  // Resolve to one visible element, bring it into view smoothly, return its box.
  async acquire(target, timeout) {
    // What was found can vanish before it's reached: a menu that closes as the page finishes loading,
    // say. Then look again (reopening the menu) rather than aim at nothing.
    // Some sites keep a closed menu parked above or left of the page, where no scrolling reaches; to the
    // browser it's still showing. Open its menu first, as for a hidden one.
    const until = Date.now() + timeout;
    let opened = false;
    for (;;) {
      const found = await this.acquireOnce(target, timeout);
      const parked = await found.loc.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.right + scrollX <= 0 || r.bottom + scrollY <= 0;
      }).catch(() => false);
      if (found.box.width > 0 && found.box.height > 0 && !parked) return found;
      timeout = until - Date.now();
      if (timeout < 1000) throw new Error('Element has no box (hidden or detached)');
      if (parked) {
        if (opened) throw new Error(`Couldn't open the menu that holds ${describeTarget(target)}`);
        opened = await this.openMenuFor(target);
        if (!opened) throw new Error(`${describeTarget(target)} is off the page, in a menu that couldn't be opened`);
      }
    }
  }

  async acquireOnce(target, timeout) {
    let loc = this.locator(target);
    // A name with a count or note after the words ("Issues 5k+ (5k+)", "Inbox (3)") may be read differently
    // on another visit; the words before it ("Issues") also find the element, though a full match is preferred.
    const words = typeof target === 'object' && target.role && typeof target.name === 'string' && !target.exact && target.nth == null
      ? /^([^\d(\[]*[^\d(\[\s])\s*[\d(\[]/.exec(target.name)?.[1] : null;
    const full = loc;
    if (words && words.length >= 3) {
      const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['"`]/g, c => `\\x${c.charCodeAt(0).toString(16)}`);
      loc = full.or(this.locator({...target, name: new RegExp(`^\\s*${escaped}\\b`, 'i')}));
    }
    // Wait for any visible match, not just the first: pages often have a hidden copy too (a mobile menu).
    const visible = l => target?.nth != null ? l.first() : l.filter({visible: true}).first();
    // A link is also found by where it goes, in case its name has changed.
    // (By the start of the address up to any "?", since links may carry tracking codes that change.)
    // A prefix only when there's a path to go on: "https://www.hertz.com" or "/" would match every link.
    const base = typeof target === 'object' && target.href ? target.href.split(/[?#]/)[0] : '';
    const path = base.replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/]*/i, '');
    // (A site's own address is written with or without the "/" at the end.)
    const q = JSON.stringify, site = base.replace(/\/$/, '');
    const byHref = typeof target === 'object' && target.href && target.role
      ? this.locator({css: path.length > 1 ? `a[href^=${q(base)}]`
        : path === base ? `a[href=${q(target.href)}]` : `a[href=${q(target.href)}],a[href=${q(site)}],a[href=${q(site + '/')}]`,
        frame: target.frame}) : null;
    // Some sites leave an open menu marked hidden from screen readers (aria-hidden), which hides it from a
    // search by role and name even though it's on screen.
    const marked = typeof target === 'object' && target.role && target.nth == null ? this.locator(target, {hidden: true}) : null;
    let any = loc;
    for (const extra of [byHref, marked]) if (extra) any = any.or(extra);
    await this.waitVisible(visible(any), target, timeout);
    if (loc !== full && await visible(full).isVisible().catch(() => false)) loc = full;
    // A role name matches as a substring ("Code" also matches "Codespaces"), so an exact name wins.
    if (typeof target === 'object' && target.role && typeof target.name === 'string' && !target.exact && target.nth == null) {
      const exact = this.locator({...target, exact: true});
      if (await visible(exact).isVisible().catch(() => false)) loc = exact;
    }
    if (!await visible(loc).isVisible().catch(() => false)) {
      if (byHref && await visible(byHref).isVisible().catch(() => false)) {
        log(`   found it by where it goes (${target.href}); its name has changed`);
        loc = byHref;
      } else if (marked) loc = marked;
    }
    const count = await loc.count();
    if (count > 1 || (count === 1 && byHref && path.length > 1)) {
      if (target?.nth != null) { loc = loc.first(); return this.reach(loc); }
      // Several matches: the visible one that goes to the recorded address, else the first visible one.
      let first = null, same = null;
      for (let i = 0; i < count && !same; i++) {
        const m = loc.nth(i);
        if (!await m.isVisible().catch(() => false)) continue;
        first ??= m;
        if (byHref && await m.evaluate((el, want) => {
          const href = el.closest('a')?.getAttribute('href');
          if (!href) return false;
          // The same address, ignoring tracking codes and the part after "#"; or at least the same page.
          const norm = h => {
            try {
              const u = new URL(h, location.href);
              for (const k of [...u.searchParams.keys()])
                if (/^(utm_|_ga$|_gl$|gclid$|fbclid$|msclkid$|mc_|_hs|amp(DeviceId|SessionId)$|_ics$|irclickid$|ref_?src$|icid$)/i.test(k)) u.searchParams.delete(k);
              return {full: u.origin + u.pathname + u.search, page: u.origin + u.pathname};
            } catch { return {full: h, page: h}; }
          };
          const a = norm(href), b = norm(want);
          return a.full === b.full || a.page === b.page;
        }, target.href).catch(() => false)) same = m;
      }
      // None goes there, but a link that does is on the page: that's the one. (The name may match
      // something else: "01" matches any number, a phone number say.)
      if (!same && first && byHref && path.length > 1 && await visible(byHref).isVisible().catch(() => false)) same = visible(byHref);
      loc = same ?? first ?? loc.first();
    } else loc = loc.first();
    return this.reach(loc);
  }

  async reach(loc) {
    await this.bringIntoView(loc);
    const box = await this.trueBox(loc);
    if (!box) throw new Error('Element has no box (hidden or detached)');
    return {loc, box};
  }

  // Wait for a target to be visible. If it's on the page but hidden in a closed menu (one that opens when you
  // point at or click a nav item), open that menu the way a person would, then carry on.
  async waitVisible(first, target, timeout) {
    const quick = Math.min(timeout, 1500);
    try { return await first.waitFor({state: 'visible', timeout: quick}); } catch (error) { if (timeout <= quick) throw error; }
    const started = Date.now();
    if (await this.openMenuFor(target)) {
      try { return await first.waitFor({state: 'visible', timeout: 2500}); } catch {}
    }
    try {
      await first.waitFor({state: 'visible', timeout: Math.max(1000, timeout - quick - (Date.now() - started))});
    } catch (error) {
      // Report the step's whole timeout, not just this last part of it.
      error.message = error.message.replace(/Timeout \d+ms/, `Timeout ${timeout}ms`);
      throw error;
    }
  }

  async openMenuFor(target) {
    if (typeof target !== 'object') return false;
    // Sites often have the same link twice (a desktop and a mobile menu), so look at each hidden match and
    // use the one whose menu is closest to the item that opens it.
    const matches = (await this.locator(target, {hidden: true}).elementHandles().catch(() => [])).slice(0, 8);
    let best = null;
    for (const match of matches) {
      const found = await match.evaluateHandle(el => {
        const shown = n => {
          const s = getComputedStyle(n), r = n.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05 &&
            r.right + scrollX > 0 && r.bottom + scrollY > 0; // not parked off the page
        };
        const closed = n => !shown(n) || n.getAttribute('aria-hidden') === 'true' || n.hasAttribute('inert');
        const up = n => n.parentElement ?? (n.parentNode instanceof ShadowRoot ? n.parentNode.host : null);
        const OPENER = 'a[href],button,[role=button],[role=menuitem],[role=tab],[aria-haspopup],[aria-expanded]';
        // The closed menu: the outermost closed box around the target.
        let menu = null;
        for (let n = el; n && n !== document.body; n = up(n)) if (closed(n)) menu = n;
        if (!menu) return null;
        const usable = c => shown(c) && !closed(c) && !menu.contains(c) && !c.contains(menu);
        let opener = null, level = 0;
        // Something that says it controls the menu (or a box inside it).
        for (let n = el; n && n !== up(menu) && !opener; n = up(n))
          if (n.id) {
            const c = document.querySelector(`[aria-controls~="${CSS.escape(n.id)}"]`);
            if (c && usable(c)) opener = c;
          }
        // The usual layout: the nav item sits just before its menu, in the same wrapper (a list item, say).
        for (let w = up(menu); !opener && w && w !== document.body && level < 3; w = up(w), level++) {
          const before = [...w.querySelectorAll(OPENER)].filter(c => usable(c) &&
            (c.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING));
          opener = before.findLast(c => c.matches('[aria-haspopup],[aria-expanded]')) ?? before.at(-1) ?? null;
        }
        if (!opener) return null;
        // Lower is better: near the menu, a drop-down box, an item that says it opens a menu.
        const dropDown = /^(absolute|fixed)$/.test(getComputedStyle(menu).position);
        const score = level * 4 + (dropDown ? 0 : 2) + (opener.matches('[aria-haspopup],[aria-expanded]') ? 0 : 1);
        return {opener, score};
      }).catch(() => null);
      const score = await found?.evaluate(f => f?.score ?? null).catch(() => null);
      if (score != null && (!best || score < best.score)) {
        await best?.found.dispose();
        best = {found, score};
      } else await found?.dispose();
    }
    for (const match of matches) await match.dispose();
    const trigger = best ? await best.found.evaluateHandle(f => f.opener) : null;
    await best?.found.dispose();
    const opener = trigger?.asElement();
    if (!opener) return false;
    const box = await opener.boundingBox().catch(() => null);
    if (!box) return false;
    const name = await opener.evaluate(n => (n.getAttribute('aria-label') || n.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60)).catch(() => '');
    log(`   opening the menu${name ? ` “${name}”` : ''} first`);
    // Point at it: most menus open on hover. If the pointer is on it already (an earlier step pointed at it
    // before the page was ready, say), moving onto it again is what opens the menu, so step off it first.
    const on = ({x, y}) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
    if (on(this.mouse)) await this.glide(box.x + box.width / 2, Math.max(1, box.y - 16));
    await this.glide(box.x + box.width / 2, box.y + box.height / 2);
    await this.wait(700);
    if (await this.locator(target, {hidden: true}).filter({visible: true}).first().isVisible().catch(() => false)) return true;
    // Some open on a click instead. Click only if that can't leave the page: a button, a menu toggle or
    // a link to "#".
    const toggles = await opener.evaluate(n => !n.matches('a[href]') || n.matches('[aria-haspopup],[aria-expanded]') ||
      /^(#|javascript:)/i.test(n.getAttribute('href') ?? '')).catch(() => false);
    if (!toggles) return false;
    await this.page.mouse.down(); await sleep(70); await this.page.mouse.up();
    await this.wait(600);
    return true;
  }

  // Playwright's boundingBox() is wrong for elements inside iframes when the page uses CSS zoom, so
  // compute the on-screen box ourselves: element rect in its frame, then map through each parent iframe.
  async trueBox(loc) {
    const h = await loc.elementHandle().catch(() => null);
    if (!h) return null;
    // A link that wraps onto two lines has a bounding box covering both lines, and its centre is often plain
    // text, not the link. So aim at one of the element's own line boxes: the first one whose centre really
    // is the element (hit-tested), else the largest one.
    let r = await h.evaluate(e => {
      const whole = e.getBoundingClientRect();
      const parts = [...e.getClientRects()].filter(b => b.width > 1 && b.height > 1);
      const at = (x, y) => {
        const t = e.ownerDocument.elementFromPoint(x, y);
        return !!t && (t === e || e.contains(t));
      };
      const hits = b => at(b.x + b.width / 2, b.y + b.height / 2);
      const byArea = [...(parts.length ? parts : [whole])].sort((a, b) => b.width * b.height - a.width * a.height);
      const b = byArea.find(hits);
      if (b) return {x: b.x, y: b.y, width: b.width, height: b.height};
      // The centre is covered by something else (a caption laid over a link, say): aim at a part that isn't.
      for (const box of byArea) {
        for (const [fx, fy] of [[0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75], [0.15, 0.3], [0.85, 0.7], [0.1, 0.5], [0.9, 0.5]]) {
          const x = box.x + box.width * fx, y = box.y + box.height * fy;
          if (at(x, y)) return {x: x - 2, y: y - 2, width: 4, height: 4};
        }
      }
      const c = byArea[0];
      return {x: c.x, y: c.y, width: c.width, height: c.height};
    });
    for (let f = await h.ownerFrame(); f?.parentFrame(); f = f.parentFrame()) {
      const fe = await f.frameElement();
      const t = await fe.evaluate(n => {
        const b = n.getBoundingClientRect(), cs = getComputedStyle(n), k = n.offsetWidth ? b.width / n.offsetWidth : 1;
        return {x: b.x + (n.clientLeft + parseFloat(cs.paddingLeft)) * k, y: b.y + (n.clientTop + parseFloat(cs.paddingTop)) * k, k};
      });
      r = {x: t.x + r.x * t.k, y: t.y + r.y * t.k, width: r.width * t.k, height: r.height * t.k};
    }
    await h.dispose();
    return r;
  }

  async bringIntoView(loc) {
    const {width: W, height: H} = this.plan.viewport;
    const box = await this.trueBox(loc);
    if (box && box.y >= 60 && box.y + box.height <= H - 60 && box.x >= 0 && box.x + box.width <= W) return;
    await loc.evaluate(el => el.scrollIntoView({behavior: 'smooth', block: 'center', inline: 'nearest'}));
    // Wait for the smooth scroll to settle.
    let last = null;
    for (let i = 0; i < 60; i++) {
      await sleep(50);
      const b = await this.trueBox(loc);
      if (b && last && Math.abs(b.y - last.y) < 0.5 && Math.abs(b.x - last.x) < 0.5) break;
      last = b;
    }
    await this.wait(150);
  }

  // Eased, slightly curved cursor path.
  async glide(x, y, ms) {
    const from = {...this.mouse};
    const dist = Math.hypot(x - from.x, y - from.y);
    if (dist < 1) return;
    ms = (ms ?? Math.min(1100, Math.max(320, 260 + dist * 0.42))) * this.k;
    const bend = Math.min(60, dist * 0.12) * (Math.random() < 0.5 ? -1 : 1);
    const cx = (from.x + x) / 2 + (-(y - from.y) / dist) * bend, cy = (from.y + y) / 2 + ((x - from.x) / dist) * bend;
    const start = performance.now();
    for (;;) {
      const t = Math.min(1, (performance.now() - start) / ms);
      const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      const px = (1 - e) ** 2 * from.x + 2 * (1 - e) * e * cx + e ** 2 * x;
      const py = (1 - e) ** 2 * from.y + 2 * (1 - e) * e * cy + e ** 2 * y;
      await this.page.mouse.move(px, py);
      if (t === 1) break;
      await sleep(8);
    }
    this.mouse = {x, y};
  }

  point(box, at) {
    // Aim a little off-centre like a person would; `at` = [fx, fy] fractions overrides.
    const [fx, fy] = at ?? [0.5 + (Math.random() - 0.5) * 0.15, 0.5 + (Math.random() - 0.5) * 0.2];
    return [box.x + box.width * fx, box.y + box.height * fy];
  }

  // Move to the target, then make sure it's still what's under the pointer before pressing: a menu that's
  // still sliding open moves its links, and something can come to cover them. If not, find it again.
  // Move onto the target; false if it went away meanwhile (a menu that closed, say).
  async aimAt(loc, box, at) {
    let [x, y] = this.point(box, at);
    await this.glide(x, y);
    for (let tries = 0; ; tries++) {
      await this.wait(110);
      if (!await loc.isVisible().catch(() => false)) return false;
      if (tries === 3 || await this.isUnder(loc, x, y) !== false) return true;
      await sleep(250);
      const again = await this.trueBox(loc).catch(() => null);
      if (!again) return false;
      [x, y] = this.point(again, at);
      await this.glide(x, y);
    }
  }

  // Is the target what's at this point of the page? null when that can't be told (inside a frame).
  isUnder(loc, x, y) {
    return loc.evaluate((el, [x, y]) => {
      if (el.ownerDocument !== document) return null;
      const root = el.getRootNode();
      const hit = (root.elementFromPoint ? root : document).elementFromPoint(x, y);
      return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
    }, [x, y]).catch(() => null);
  }

  async click(step, timeout) {
    const until = Date.now() + timeout;
    let loc, box;
    // If it goes away on the way there, find it again rather than click whatever is left in its place.
    for (let tries = 0; ; tries++) {
      ({loc, box} = await this.acquire(step.target, Math.max(1000, until - Date.now())));
      // A click that didn't matter when recorded (on some text, or closing a pop-up) mustn't take the demo
      // to another page if what it finds now is a link: "Free Movies" was text then, a link now.
      if (step.optional && typeof step.target === 'object' && !step.target.href && await loc.evaluate(el => {
        const a = el.closest('a[href]');
        if (!a || /^(#|javascript:)/i.test(a.getAttribute('href'))) return false;
        return a.origin + a.pathname !== location.origin + location.pathname;
      }).catch(() => false)) throw new Error('What it finds now is a link to another page, so it was left alone');
      if (await this.aimAt(loc, box, step.at) || tries === 2) break;
    }
    const opts = {button: step.button ?? 'left'};
    const press = async () => {
      for (let n = 1; n <= (step.double ? 2 : 1); n++) {
        await this.page.mouse.down({...opts, clickCount: n});
        await sleep(70);
        await this.page.mouse.up({...opts, clickCount: n});
        if (step.double && n === 1) await sleep(90);
      }
    };
    const was = this.page.url(), began = Date.now();
    await press();
    // A link to another page that a page still loading ignores (its scripts not ready to handle the
    // click): if nothing happens, click it again once.
    const href = step.target?.href;
    if (!href || step.double || step.button) return;
    let other = false;
    try { const u = new URL(href, was), w = new URL(was); other = u.origin + u.pathname !== w.origin + w.pathname; } catch {}
    if (!other) return;
    const moved = () => this.navStarted >= began || this.page.url() !== was;
    for (let retry = 1; ; retry++) {
    let since = Date.now();
    while (Date.now() - since < 2500 && !moved()) await sleep(100);
    if (moved() || retry > 2) return;
    // Unless the click opened something in its place (a sign-in box, say).
    const opened = await this.page.evaluate(() => [...document.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')]
      .some(d => d.getBoundingClientRect().width > 0 && getComputedStyle(d).visibility !== 'hidden')).catch(() => true);
    if (opened) return;
    // Find it again: the menu it was in may have closed.
    let found;
    try { found = await this.acquire(step.target, 5000); } catch { return; }
    if (moved() || !await this.aimAt(found.loc, found.box, step.at)) return;
    log('   the page ignored the click; clicking again');
    await press();
    }
  }

  async type(step, timeout) {
    if (step.target) {
      const {loc, box} = await this.acquire(step.target, timeout);
      await this.aimAt(loc, box, [0.3, 0.5]);
      await this.page.mouse.down(); await sleep(60); await this.page.mouse.up();
      await this.wait(160);
    }
    // Only clear a field that has text: extra keys in an empty field can upset autocomplete widgets.
    const hasText = await this.page.evaluate(() => {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      return !!(el && ('value' in el ? el.value : el.isContentEditable ? el.innerText.trim() : ''));
    }).catch(() => true);
    if (step.clear && hasText) {
      await this.page.keyboard.press('ControlOrMeta+A');
      await sleep(80);
      await this.page.keyboard.press('Backspace');
      await this.wait(150);
    }
    const base = step.delay ?? 65;
    for (const ch of step.text) {
      await this.page.keyboard.type(ch);
      let d = base * (0.55 + Math.random() * 0.9);
      if (ch === ' ') d += base * 0.4;
      if (/[.,!?;:@]/.test(ch)) d += base * 1.2;
      await sleep(d * this.k);
    }
    if (step.submit) { await this.wait(250); await this.page.keyboard.press('Enter'); }
  }

  async scroll(step, timeout) {
    const ms = (step.duration ?? 900) * this.k;
    // "target" scrolls inside that element (a list or a panel). An element that doesn't scroll is scrolled
    // to instead, as with "to": that is what a plan means by it.
    let to = step.to;
    if (!to && step.target && step.by == null && step.pages == null) {
      const loc = this.locator(step.target).first();
      await loc.waitFor({state: 'attached', timeout});
      if (!await loc.evaluate(el => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)) to = step.target;
    }
    if (to) {
      const loc = this.locator(to).first();
      await loc.waitFor({state: 'attached', timeout});
      // Our own eased scroll (so `duration` is honoured), clearing any sticky/fixed header for block:start.
      await loc.evaluate((el, {block, ms}) => {
        let sc = el.parentElement;
        while (sc && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && sc.scrollHeight > sc.clientHeight)) sc = sc.parentElement;
        const isDoc = !sc || sc === document.body || sc === document.documentElement;
        if (isDoc) sc = document.scrollingElement;
        const viewTop = isDoc ? 0 : sc.getBoundingClientRect().top;
        const viewH = isDoc ? innerHeight : sc.clientHeight;
        let header = 0;
        if (isDoc) {
          for (let n = document.elementFromPoint(innerWidth / 2, 2); n && n !== document.body; n = n.parentElement) {
            const pos = getComputedStyle(n).position;
            if (pos === 'fixed' || pos === 'sticky') { header = Math.max(0, n.getBoundingClientRect().bottom); break; }
          }
        }
        const r = el.getBoundingClientRect();
        const offset = block === 'start' ? header + 16 : block === 'end' ? viewH - r.height - 16 : (viewH + header - r.height) / 2;
        const max = sc.scrollHeight - sc.clientHeight;
        const start = sc.scrollTop, by = Math.max(-start, Math.min(max - start, r.top - viewTop - offset));
        return new Promise(res => {
          const t0 = performance.now();
          const tick = now => {
            const t = Math.min(1, (now - t0) / ms), e = t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
            sc.scrollTo({top: start + by * e, behavior: 'instant'}); // not slowed by the site's smooth scrolling
            t < 1 ? requestAnimationFrame(tick) : res();
          };
          requestAnimationFrame(tick);
        });
      }, {block: step.block ?? 'center', ms});
      return;
    }
    const by = step.by ?? (step.pages ?? 1) * this.plan.viewport.height * 0.8;
    const el = step.target ? this.locator(step.target).first() : await this.page.evaluateHandle(() => document.scrollingElement);
    // Eased scroll driven by rAF in the page: smoother on video than a burst of wheel events.
    await el.evaluate((sc, {by, ms}) => new Promise(res => {
      const start = sc.scrollTop, t0 = performance.now();
      const tick = now => {
        const t = Math.min(1, (now - t0) / ms), e = t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
        sc.scrollTo({top: start + by * e, behavior: 'instant'});
        t < 1 ? requestAnimationFrame(tick) : res();
      };
      requestAnimationFrame(tick);
    }), {by, ms});
  }

  async drag(step, timeout) {
    const {box} = await this.acquire(step.target, timeout);
    await this.glide(...this.point(box, [0.5, 0.5]));
    await this.wait(120);
    await this.page.mouse.down();
    await sleep(120);
    let to;
    if (step.to?.x != null && step.to?.y != null && !step.to.role && !step.to.css) to = [step.to.x, step.to.y];
    else to = this.point((await this.acquire(step.to, timeout)).box, [0.5, 0.5]);
    await this.glide(to[0], to[1], step.duration ?? 1000);
    await sleep(120);
    await this.page.mouse.up();
  }

  // waitForStable with `around`: wait for the answer to a question typed into the `around` field.
  // 1) Wait until something near that field changes (the reply starts), up to `changeMs`.
  // 2) Watch the smallest container of the field where that change happened (for example, the chat panel).
  // 3) Done when it has stopped changing for `quietMs` and shows no loading or typing indicator.
  // A site that never settles doesn't fail the run: the step ends at `maxMs` with a warning in the report.
  async waitAround(step, timeout) {
    const field = this.locator(step.around).last();
    await field.waitFor({state: 'attached', timeout});
    const checkFailure = async () => {
      if (step.requireChange === false) return;
      const expired = await field.evaluate(el => {
        let container = el.closest('form,[role="dialog"],[role="log"]') ?? el.parentElement;
        if (!container) return false;
        if (container === el.parentElement) {
          for (let i = 0; i < 4 && container.parentElement && container.parentElement !== document.body; i++)
            container = container.parentElement;
        }
        return [...container.querySelectorAll('*')].some(n =>
          n.children.length === 0 && /^session expired\.?\s*(?:please )?refresh (?:the |this )?page\.?$/i.test((n.innerText ?? '').trim()));
      });
      if (expired) throw new AssistantResponseError('Assistant reported an expired session; refresh and retry.');
    };
    await checkFailure();
    const sigs = () => field.evaluate(el => {
      const busyIn = c => {
        if (c.closest('[aria-busy="true"]')) return true;
        const q = c.querySelectorAll('[aria-busy="true"],[role=progressbar],[class*="typing" i],[class*="thinking" i],' +
          '[class*="spinner" i],[class*="loading" i]:not([class*="loaded" i]),[class*="ellipsis" i],[class*="skeleton" i]');
        for (const n of q) {
          const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
          if (r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity !== 0) return true;
        }
        return false;
      };
      const chain = [];
      for (let n = el.parentElement ?? el.getRootNode()?.host; n; n = n.parentElement ?? n.getRootNode?.()?.host) {
        chain.push(n);
        if (n === document.body) break;
      }
      chain.reverse(); // outermost (body) first
      return chain.map(c => {
        const len = (c.innerText ?? '').length, count = c.querySelectorAll('*').length;
        return {sig: `${len}:${count}`, len, count, busy: busyIn(c)};
      });
    });
    const textAt = depth => field.evaluate((el, depth) => {
      const chain = [];
      for (let n = el.parentElement ?? el.getRootNode()?.host; n; n = n.parentElement ?? n.getRootNode?.()?.host) {
        chain.push(n); if (n === document.body) break;
      }
      chain.reverse();
      const t = (chain[Math.min(depth, chain.length - 1)]?.innerText ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      return t.length > 4000 ? '…' + t.slice(-4000) : t;
    }, depth).catch(() => '');
    const quiet = step.quietMs ?? 2000, changeMs = step.changeMs ?? 20000, limit = step.maxMs ?? 90000;
    const t0 = performance.now();
    const base = await sigs();
    // The reply is the deepest container of the field that has *grown* since the step started (new text or
    // new elements). Small changes next to the field, such as a Send button turning into Stop, don't count.
    // Changes that only show up at the page level (carousels, banners) are ignored for the first 5 s, so
    // they aren't mistaken for the reply.
    const deepestChange = now => {
      if (!now) return -1;
      if (now.length !== base.length) return Math.max(0, Math.min(now.length, base.length) - 1); // re-rendered
      for (let i = now.length - 1; i >= 0; i--) if (now[i].len - base[i].len >= 15 || now[i].count - base[i].count >= 3) return i;
      return now[0] && now[0].sig !== base[0].sig ? 0 : -1;
    };
    let depth = -1;
    // 1) Wait for the reply to start.
    while (depth < 0) {
      await sleep(150);
      await checkFailure();
      const d = deepestChange(await sigs().catch(() => null));
      if (d >= 1 || (d === 0 && performance.now() - t0 > 5000)) depth = d;
      if (depth < 0 && performance.now() - t0 > changeMs) {
        this.lastWait = {warning: `nothing changed near the field within ${changeMs} ms`, waitedMs: Math.round(performance.now() - t0)};
        log(`  warning: waitForStable: ${this.lastWait.warning}; continuing`);
        return;
      }
    }
    // 2-3) Wait for it to settle.
    let last = '', since = performance.now(), busySeen = false;
    for (;;) {
      await checkFailure();
      const now = await sigs().catch(() => null);
      const d = deepestChange(now);
      if (d > depth) { depth = d; last = ''; } // the reply showed up deeper than the first change: follow it
      const c = now?.[Math.min(depth, (now?.length ?? 1) - 1)];
      const sig = c ? c.sig : '';
      if (c?.busy) busySeen = true;
      if (sig !== last || c?.busy) { last = sig; since = performance.now(); }
      else if (performance.now() - since >= quiet && performance.now() - t0 >= (step.minMs ?? 0)) break;
      if (performance.now() - t0 > limit) {
        this.lastWait = {warning: `still changing after ${limit} ms`, waitedMs: Math.round(performance.now() - t0)};
        log(`  warning: waitForStable: ${this.lastWait.warning}; continuing`);
        this.lastWait.watched = await textAt(depth);
        return;
      }
      await sleep(150);
    }
    this.lastWait = {waitedMs: Math.round(performance.now() - t0), busySeen, watched: await textAt(depth)};
  }

  async run(step, timeout) {
    const p = this.page;
    switch (step.action) {
      case 'goto': await p.goto(new URL(step.url, p.url()).href, {waitUntil: 'load', timeout: Math.max(timeout, 30000)}); break;
      case 'click': await this.click(step, timeout); break;
      case 'type': await this.type(step, timeout); break;
      case 'press': await p.keyboard.press(step.key); break;
      case 'hover': {
        const {box} = await this.acquire(step.target, timeout);
        await this.glide(...this.point(box, step.at));
        await this.wait(step.ms ?? 700);
        break;
      }
      case 'move': await this.glide(step.x, step.y, step.duration); break;
      case 'scroll': await this.scroll(step, timeout); break;
      case 'drag': await this.drag(step, timeout); break;
      case 'select': {
        // Native <select> popups are separate OS widgets and never appear in the recording, so show the
        // click on the control, then set the value directly.
        const {loc, box} = await this.acquire(step.target, timeout);
        await this.glide(...this.point(box, [0.5, 0.5]));
        await this.wait(150);
        // Labels are easy to read and edit; the recorded value still works when a label changes (such as a date).
        if (step.label != null) {
          try { await loc.selectOption({label: step.label}, {timeout: step.value != null ? 1500 : timeout}); break; }
          catch (error) { if (step.value == null) throw error; }
        }
        await loc.selectOption({value: step.value});
        break;
      }
      case 'check': case 'uncheck': {
        const {loc} = await this.acquire(step.target, timeout);
        if ((await loc.isChecked()) !== (step.action === 'check')) await this.click(step, timeout);
        break;
      }
      case 'wait': await p.waitForTimeout(step.ms ?? 1000); break;
      case 'waitFor':
        if (step.target) {
          const all = this.locator(step.target);
          await ((step.state ?? 'visible') === 'visible' ? all.filter({visible: true}) : all).first().waitFor({state: step.state ?? 'visible', timeout});
        }
        else if (step.url) await p.waitForURL(step.url, {timeout});
        else await p.waitForLoadState(step.state ?? 'networkidle', {timeout});
        break;
      case 'waitForStable': {
        if (step.around) { await this.waitAround(step, timeout); break; }
        // For streamed content (chat/assistant answers): wait until the target stops changing for `quietMs`.
        const loc = step.target ? this.locator(step.target).last() : p.locator('body');
        await loc.waitFor({state: 'visible', timeout});
        const quiet = step.quietMs ?? 1500, limit = step.maxMs ?? 90000, t0 = performance.now();
        const minLen = step.minLength ?? 1;
        let last = '', since = performance.now();
        for (;;) {
          const sig = await loc.evaluate(el => {
            const busy = el.querySelector('[aria-busy="true"]') || el.closest('[aria-busy="true"]');
            return `${el.innerText.length}:${el.querySelectorAll('*').length}:${busy ? 'busy' : ''}`;
          }).catch(() => '');
          const len = parseInt(sig, 10) || 0;
          if (sig !== last || sig.endsWith('busy') || len < minLen) { last = sig; since = performance.now(); }
          else if (performance.now() - since >= quiet) break;
          if (performance.now() - t0 > limit) throw new Error(`waitForStable: still changing after ${limit}ms`);
          await sleep(150);
        }
        break;
      }
      case 'caption': this.captionText = step.text ?? null; await p.evaluate(t => {
        if (!window.__demoOverlay) throw new Error('The demo overlay is unavailable.');
        window.__demoOverlay.caption(t);
      }, step.text ?? null); break;
      case 'highlight': {
        const {box} = await this.acquire(step.target, timeout);
        const ms = step.ms ?? 1400;
        await p.evaluate(([b, ms]) => {
          if (!window.__demoOverlay) throw new Error('The demo overlay is unavailable.');
          window.__demoOverlay.highlight(b, ms);
        }, [box, ms]);
        await p.waitForTimeout(ms * 0.7);
        break;
      }
      case 'evaluate': await p.evaluate(step.js); break;
      default: throw new Error(`Unknown action "${step.action}"`);
    }
  }

  defaultPauseAfter(step) {
    return ({waitForStable: 900, click: 650, type: 500, press: 600, hover: 0, scroll: 450, drag: 700, select: 700, check: 550,
      uncheck: 550, goto: 600, caption: 250, highlight: 300, move: 150}[step.action] ?? 0);
  }

  // After anything that might navigate: let the new page settle and put the cursor back. A click that opens
  // a new page starts loading a moment later, so look for that first; otherwise the next step would act on
  // the old page while it's being replaced. `since`: when the step began.
  // Takes the caption away; if the page is changing just then, settle() keeps it away on the new page.
  async hideCaption() {
    this.captionText = null;
    await this.page.evaluate(() => window.__demoOverlay?.caption(null)).catch(() => {});
  }
  async settle(since = Date.now()) {
    for (let i = 0; i < 6 && this.navStarted < since; i++) await sleep(100);
    if (this.navStarted >= since) {
      const deadline = Date.now() + 15000;
      while (this.navCommitted < this.navStarted && Date.now() < deadline) await sleep(100);
    }
    try { await this.page.waitForLoadState('load', {timeout: 15000}); } catch {}
    // On a new page, let web fonts finish so text doesn't change as the cursor moves, but briefly: on some
    // pages a font never finishes loading, and waiting for it would hold every new page still.
    if (this.navCommitted >= since)
      try { await this.page.evaluate(() => document.fonts?.status === 'loading' &&
        Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 800))])); } catch {}
    try { await this.page.mouse.move(this.mouse.x, this.mouse.y); } catch {}
    // A caption stays on screen until the next one, so show it again on a new page.
    if (this.captionText) try { await this.page.evaluate(t => window.__demoOverlay?.caption(t), this.captionText); } catch {}
  }
}

// ------------------------------------------------------------------------------------------
// Main
// ------------------------------------------------------------------------------------------
function log(...a) { console.error('[stand-in]', ...a); }
function die(msg) { console.error(`[stand-in] ERROR: ${msg}`); process.exit(1); }

// ------------------------------------------------------------------------------------------
// Plain-language messages
// ------------------------------------------------------------------------------------------
const short = (s, n = 50) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function describeTarget(t) {
  if (t == null) return 'the page';
  if (typeof t === 'string') return `the element ${short(t)}`;
  const inFrame = t.frame != null ? ' (inside a frame)' : '';
  const which = t.nth ? ` (match ${t.nth + 1})` : '';
  if (t.role && t.name != null) return `the ${t.role} “${short(t.name)}”${which}${inFrame}`;
  if (t.label != null) return `the “${short(t.label)}” field${inFrame}`;
  if (t.placeholder != null) return `the “${short(t.placeholder)}” field${inFrame}`;
  if (t.text != null) return `the text “${short(t.text)}”${inFrame}`;
  if (t.testId != null) return `the element with test id “${t.testId}”${which}${inFrame}`;
  if (t.role) return `a ${t.role}${inFrame}`;
  return `the element ${short(t.css ?? JSON.stringify(t), 60)}${inFrame}`;
}
function describeStep(step) {
  const t = describeTarget(step.target);
  switch (step.action) {
    case 'click': return `${step.double ? 'double-click' : step.button === 'right' ? 'right-click' : 'click'} ${t}`;
    case 'type': return `type “${short(step.text, 30)}” into ${step.target ? t : 'the focused field'}${step.submit ? ' and press Enter' : ''}`;
    case 'press': return `press ${step.key}`;
    case 'hover': return `point at ${t}`;
    case 'scroll': return step.to ? `scroll to ${describeTarget(step.to)}` : `scroll ${step.target ? t : 'the page'}`;
    case 'select': return `choose “${short(step.label ?? step.value)}” in ${t}`;
    case 'check': case 'uncheck': return `${step.action} ${t}`;
    case 'drag': return `drag ${t}`;
    case 'wait': return `wait ${((step.ms ?? 1000) / 1000).toFixed(1)} s`;
    case 'waitFor': return step.target ? `wait for ${t}` : step.url ? `wait for ${step.url}` : 'wait for the page to load';
    case 'waitForStable': return step.around ? `wait for the answer near ${describeTarget(step.around)}` : `wait for ${t} to stop changing`;
    case 'caption': return step.text ? `show caption “${short(step.text, 40)}”` : 'hide the caption';
    case 'highlight': return `highlight ${t}`;
    case 'goto': return `go to ${step.url}`;
    case 'move': return 'move the pointer';
    default: return step.action;
  }
}
// Playwright errors are long and technical; keep the part a person can act on.
function explainError(error, step) {
  const msg = String(error?.message ?? error);
  if (error?.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(msg)) {
    const secs = Math.round((step?.timeout ?? 10000) / 1000);
    if (/waitForURL/.test(msg)) return `The page didn't reach ${step.url} within ${secs} seconds.`;
    if (/waitForLoadState/.test(msg)) return `The page didn't finish loading within ${secs} seconds.`;
    if (step && (step.target || step.around || step.to)) return `Couldn't find ${describeTarget(step.target ?? step.around ?? step.to)} on the page within ${secs} seconds.`;
    return `Timed out after ${secs} seconds.`;
  }
  if (/intercepts pointer events|not visible|outside of the viewport/.test(msg)) return 'Something on the page was covering it.';
  return msg.split('\n')[0].replace(/^(?:locator|page|frame|elementHandle)\.\w+: /, '');
}
const NET_ERRORS = {
  ERR_NAME_NOT_RESOLVED: 'the address could not be found. Check the spelling.',
  ERR_INTERNET_DISCONNECTED: 'this computer is offline.',
  ERR_CONNECTION_REFUSED: 'the site refused the connection.',
  ERR_CONNECTION_TIMED_OUT: 'the site did not respond.',
  ERR_CERT_COMMON_NAME_INVALID: 'the site\'s security certificate is not valid.',
  ERR_CERT_AUTHORITY_INVALID: 'the site\'s security certificate is not trusted.',
  ERR_TUNNEL_CONNECTION_FAILED: 'the network proxy could not reach it. Check the address and your connection.',
  ERR_PROXY_CONNECTION_FAILED: 'the network proxy is not responding.',
  ERR_CONNECTION_RESET: 'the connection was cut off. Try again. If it keeps happening, the site may refuse browsers controlled by software, as some do.',
  ERR_CONNECTION_CLOSED: 'the site closed the connection. Try again. If it keeps happening, the site may refuse browsers controlled by software, as some do.',
  ERR_HTTP2_PROTOCOL_ERROR: 'the connection to the site broke off. Try again. If it keeps happening, the site may refuse browsers controlled by software, as some do.',
  ERR_EMPTY_RESPONSE: 'the site sent nothing back. Try again later.',
  ERR_HTTP_RESPONSE_CODE_FAILURE: 'the site answered with an error page. Try again later.',
  ERR_TIMED_OUT: 'the site did not respond.',
  ERR_TOO_MANY_REDIRECTS: 'the site kept sending Chrome to another address. Try opening it in your usual browser first.',
  ERR_SSL_PROTOCOL_ERROR: 'a secure connection to the site couldn\'t be made.',
};
function explainNavigation(error, url) {
  const code = /net::(ERR_[A-Z0-9_]+)/.exec(error?.message ?? '')?.[1];
  if (code) return `Couldn't open ${url}: ${NET_ERRORS[code] ?? `Chrome reported ${code}.`}`;
  return `Couldn't open ${url}: ${explainError(error)}`;
}
// Paths inside the current folder are shown relative to it, which is shorter and easier to find.
function shown(path) {
  const rel = relative(process.cwd(), path);
  return rel && !rel.startsWith('..') && !/^[a-z]:/i.test(rel) ? rel : path;
}

// ------------------------------------------------------------------------------------------
// File names: "wikipedia.org-2026-11-21-14-05.mp4" in local time; "-2", "-3" when taken.
// ------------------------------------------------------------------------------------------
function localStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}`;
}
function siteName(url) {
  return url.hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]+/gi, '-') || 'website';
}
// A demo being planned: its folder in stand-in/ has its script, and nothing recorded yet. Recording into it
// keeps the story and the video together.
function plannedDemo(name) {
  const folder = resolve(HOME, name);
  if (!name || /[\\/]/.test(name) || name.startsWith('.') || !existsSync(join(folder, `${name}-script.md`)))
    throw new UserError(`There is no demo being planned in ${join(HOME, String(name ?? ''))} (it would have ${name}-script.md).`);
  const files = readdirSync(folder);
  if (files.some(f => f === `${name}-plan.json` || f === FOOTAGE || /\.mp4$/i.test(f)))
    throw new UserError(`${join(HOME, name)} already has a recording. Record without --demo to start a new demo.`);
  return name;
}
// The first name that is free in every one of `files` (functions from a base name to a path).
function freeName(base, ...files) {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (files.every(f => !existsSync(f(name)))) return name;
  }
}

// Everything Stand-in makes goes in one folder, stand-in/, with a folder for each demo named after the
// site and when it was recorded, holding its plan and its one video (see "One video per demo" below):
//   stand-in/example.net-2026-11-28-14-11/example.net-2026-11-28-14-11-plan.json      (the one to edit)
//   stand-in/example.net-2026-11-28-14-11/example.net-2026-11-28-14-11.mp4
//   stand-in/.sessions/                  signed-in browser profiles
const HOME = 'stand-in';
// The demo's name, from its plan: example.net-2026-11-28-14-11.
const demoName = file => basename(file).replace(/-plan\.json$/i, '').replace(/\.json$/i, '');
// stand-in/<demo>/<demo>-plan.json: the folder and the file both have the demo's name (other folders
// can be called stand-in too, such as Stand-in's own repository). A plan anywhere else (a sample, or one
// written by hand) can only be re-recorded, into stand-in/<its name>/<its name>.mp4.
const inHome = planPath => /-plan\.json$/i.test(planPath) && basename(dirname(planPath)) === demoName(planPath) &&
  basename(dirname(dirname(planPath))).toLowerCase() === HOME;
// ------------------------------------------------------------------------------------------
// One video per demo. Each demo folder in stand-in/ has the plan, the one video you watch and share, and
// Stand-in's hidden working files:
//   <demo>-plan.json   the plan: steps, effects and captions
//   <demo>.mp4         the video, as the plan describes it (<site>-<name>.mp4 once the demo has a name)
//   .footage.mp4       the latest recording, without captions; captions are drawn onto it each time, so
//                      they can be changed or removed. A re-recording with effects replaces it.
//   .timeline.json     when each step happened in .footage.mp4
//   .video.json        what the video has ({"captions": true})
//   .last-attempt.mp4  what a re-recording that failed (or was stopped) got through, to see what went wrong
// Adding captions or re-recording updates the one video, and only once the new version has worked.
// ------------------------------------------------------------------------------------------
// ------------------------------------------------------------------------------------------
// Settings for the whole demo, as the Settings panel shows them. A new demo starts with the settings
// for the next demo: stand-in/.next-demo.json, or the newest demo's own settings if they were changed
// after that file was saved (by the panel, Copilot or by hand). Changing an older demo changes only it.
// .next-demo.json: {"settings": {...}, "newest": {"demo": "<newest demo then>", "settings": {...}}}.
// The extension's Settings panel (extension.cjs) reads it the same way.
// ------------------------------------------------------------------------------------------
const DEMO_SETTINGS = ['viewport', 'zoom', 'leadInMs', 'tailMs', 'captionSize', 'pace', 'pauseAfter',
  'cursor', 'cursorColor', 'cursorSize', 'clickEffect', 'accent'];
const NEXT_DEMO = '.next-demo.json';
const settingsOf = plan => Object.fromEntries(DEMO_SETTINGS.filter(k => plan?.[k] !== undefined).map(k => [k, plan[k]]));
const sameSettings = (a, b) => JSON.stringify(settingsOf(a), DEMO_SETTINGS.concat('width', 'height')) ===
  JSON.stringify(settingsOf(b), DEMO_SETTINGS.concat('width', 'height'));
// The newest demo in a stand-in/ folder: the one recorded last (its name ends with when).
function newestDemo(home) {
  let names = [];
  try { names = readdirSync(home, {withFileTypes: true}).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name); } catch {}
  const when = name => /-(\d{4}-\d\d-\d\d-\d\d-\d\d)(?:-(\d+))?$/.exec(name);
  const dated = names.filter(n => when(n) && existsSync(join(home, n, `${n}-plan.json`)))
    .sort((a, b) => { const x = when(a), y = when(b); return x[1].localeCompare(y[1]) || (+(x[2] ?? 1)) - (+(y[2] ?? 1)); });
  return dated.at(-1) ?? null;
}
async function nextDemoSettings(home = HOME) {
  const readJson = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };
  const next = await readJson(join(home, NEXT_DEMO));
  const newest = newestDemo(home);
  const current = newest ? settingsOf(await readJson(join(home, newest, `${newest}-plan.json`))) : null;
  if (!current) return settingsOf(next?.settings);
  if (!next || next.newest?.demo !== newest || !sameSettings(current, next.newest?.settings)) return current;
  return settingsOf(next.settings);
}

const FOOTAGE = '.footage.mp4', TIMELINE = '.timeline.json', VIDEO_STATE = '.video.json', ATTEMPT = '.last-attempt.mp4';
// The part of a demo's name before the date: example.net.
const siteOf = name => /^(.+?)-\d{4}-\d\d-\d\d-\d\d-\d\d/.exec(name)?.[1] ?? name;
const slug = text => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
// The video's file name: the demo's name, or the site and the name you gave it. A folder named by hand,
// with no date, already says what the demo is: its video is just the name you gave it.
function videoFile(planPath, title) {
  const name = demoName(planPath), named = slug(title), site = siteOf(name);
  return join(dirname(planPath), `${!named ? name : site === name ? named : `${site}-${named}`}.mp4`);
}
// A copy that costs no space where the disk allows it (APFS on a Mac).
const cloneFile = (from, to) => copyFile(from, to, fsConstants.COPYFILE_FICLONE);
// Makes the demo's one video from its footage: with the plan's captions (and pauses) drawn on, or as it
// is. Written beside it first, so the video is only replaced once the new one is ready; the video under
// the demo's old name (if it was renamed in the plan meanwhile) is replaced too.
// `captions`: the plan has captions. `draw`: draw onto the footage (captions, or the plan's own lead-in
// and tail for a recording made by hand); otherwise the video is the footage as it is.
async function updateVideo({chromium, chromePath, planPath, plan, title, captions, draw = captions, retime}) {
  const folder = dirname(planPath);
  const footage = join(folder, FOOTAGE), video = videoFile(planPath, title);
  let result = null;
  if (draw) {
    const timeline = JSON.parse(await readFile(join(folder, TIMELINE), 'utf8'));
    const recorded = readTimeline(timeline);
    if (recorded.edited) log(`Warning: ${shown(join(folder, TIMELINE))} was changed, and Stand-in ignores what was added to it. Put captions and pauses in the plan: ${shown(planPath)}.`);
    const work = {...captionPlan(plan, recorded.steps), retime};
    result = await captionVideo({chromium, chromePath, input: footage, output: video, plan, work});
    result.work = work;
  } else {
    const next = join(folder, '.next-video.mp4');
    await cloneFile(footage, next);
    await rename(next, video);
  }
  // The video as it was named before the demo was renamed.
  const before = await readVideoState(folder);
  if (before.file && before.file !== basename(video)) await rm(join(folder, basename(before.file)), {force: true});
  await writeVideoState(folder, {file: basename(video), captions: !!(captions && draw)});
  return {video, result};
}
async function readVideoState(folder) {
  try { const data = JSON.parse(await readFile(join(folder, VIDEO_STATE), 'utf8')); return data && typeof data === 'object' ? data : {}; }
  catch { return {}; }
}
const writeVideoState = (folder, state) => writeFile(join(folder, VIDEO_STATE), JSON.stringify(state) + '\n');
const hasCaptions = plan => plan.steps.some(step => step.action === 'caption' && step.text);
// A recording made by hand is held at the start and end only if the plan says for how long (a re-recording
// already did it).
const setsTiming = raw => raw?.leadInMs !== undefined || raw?.tailMs !== undefined;


// ------------------------------------------------------------------------------------------
// Chrome records AV1, which QuickTime on Intel Macs, older Windows players and many editors can't play.
// Re-encode to H.264 with Chrome's own WebCodecs encoder (hardware where available) and the mediabunny
// MP4 library, in a hidden Chrome. No ffmpeg needed. If it can't, the AV1 file is kept.
// ------------------------------------------------------------------------------------------
const STALL_MS = +(process.env.STAND_IN_CONVERT_STALL_MS ?? 60000);
async function makePlayable({chromium, chromePath, file, trim = false}) {
  // Only this one browser build of mediabunny ships with the extension, so find the file directly.
  const bundle = createRequire(import.meta.url).resolve.paths('mediabunny')
    .map(dir => join(dir, 'mediabunny', 'dist', 'bundles', 'mediabunny.min.mjs')).find(existsSync);
  if (!bundle) return {ok: false, reason: 'the mediabunny package is missing; reinstall Stand-in'};
  const ORIGIN = 'https://stand-in.invalid';
  const tty = process.stderr.isTTY;
  const temporary = file.replace(/\.mp4$/i, '') + '.converting.mp4';
  let browser, input, output, written = 0, lastShown = 0;
  // If converting stops making progress (Chrome stuck, the computer overloaded), give up after a minute and
  // keep the original video rather than leave the person waiting forever.
  let movedAt = Date.now(), stalled = false;
  const progress = p => {
    movedAt = Date.now();
    const pct = Math.floor(p * 100);
    status('finishing', {percent: pct});
    if (tty) process.stderr.write(`\r[stand-in] Finishing the video… ${pct}%`);
    else if (!lastShown) { lastShown = 1; log('Finishing the video…'); }
  };
  interruption.converting = {file, temporary};
  const watchdog = setInterval(() => {
    if (!browser || stalled || Date.now() - movedAt < STALL_MS) return;
    stalled = true;
    browser?.close().catch(() => {});
  }, 1000);
  try {
    input = await open(file, 'r');
    output = await open(temporary, 'w');
    const size = (await input.stat()).size;
    browser = await chromium.launch({executablePath: chromePath, headless: true,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false});
    const page = await browser.newPage();
    // The page reads the recording and writes the result in pieces: long videos are too big to pass at once.
    await page.route(ORIGIN + '/**', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Stand-in</title><link rel="icon" href="data:,">'});
      if (url.pathname === '/mediabunny.mjs') return route.fulfill({contentType: 'text/javascript', body: await readFile(bundle)});
      if (url.pathname === '/read') {
        const start = +url.searchParams.get('start'), length = Math.max(0, Math.min(+url.searchParams.get('end'), size) - start);
        const {buffer} = await input.read({buffer: Buffer.alloc(length), position: start, length});
        return route.fulfill({contentType: 'application/octet-stream', body: buffer});
      }
      if (url.pathname === '/write') {
        const data = request.postDataBuffer();
        await output.write(data, 0, data.length, +url.searchParams.get('at'));
        written += data.length;
        movedAt = Date.now();
        return route.fulfill({body: 'ok'});
      }
      return route.fulfill({status: 404});
    });
    await page.goto(ORIGIN + '/');
    await page.exposeFunction('__standInProgress', progress);
    const result = await page.evaluate(async ({size, trim, pauseMs}) => {
      const mb = await import('/mediabunny.mjs');
      const PIECE = 8 << 20;
      const read = async (start, end) => {
        const out = new Uint8Array(end - start);
        for (let at = start; at < end; at += PIECE) {
          const part = await fetch(`/read?start=${at}&end=${Math.min(end, at + PIECE)}`);
          out.set(new Uint8Array(await part.arrayBuffer()), at - start);
        }
        return out;
      };
      const input = new mb.Input({source: new mb.CustomSource({getSize: () => size, read}), formats: mb.ALL_FORMATS});
      const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
      if (!video) return {error: 'the recording has no video'};
      const width = video.displayWidth, height = video.displayHeight, fps = 60;
      // About Chrome's own recording bitrate: plenty for crisp text and smooth scrolling.
      const bitrate = Math.round(Math.min(20e6, Math.max(4e6, width * height * fps * 0.07)));
      // H.264 High profile at a level that allows this size at 60 fps (players check it; 1080p60 needs 4.2).
      const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
      const level = [[30, 40500, 1620], [31, 108000, 3600], [32, 216000, 5120], [40, 245760, 8192], [42, 522240, 8704],
        [50, 589824, 22080], [51, 983040, 36864], [52, 2073600, 36864]].find(([, rate, size]) => mbs <= size && mbs * fps <= rate)?.[0] ?? 52;
      const codec = `avc1.6400${level.toString(16).padStart(2, '0')}`;
      const supported = await VideoEncoder.isConfigSupported({codec, width, height, bitrate, framerate: fps}).catch(() => ({}));
      if (!supported.supported) return {error: 'this Chrome cannot encode H.264 video'};
      if (audio && !(await mb.canEncodeAudio('aac'))) return {error: 'this Chrome cannot convert the recorded sound'};
      const target = new mb.StreamTarget(new WritableStream({
        async write(chunk) {
          const response = await fetch(`/write?at=${chunk.position}`, {method: 'POST', body: chunk.data});
          if (!response.ok) throw new Error('could not save the converted video');
        },
      }), {chunked: true, chunkSize: PIECE});
      const output = new mb.Output({format: new mb.Mp4OutputFormat({fastStart: false}), target});
      // Tell the encoder the frame rate (it picks the H.264 level from it) without snapping timestamps to 1/60 s.
      const videoOut = new mb.VideoSampleSource({codec: 'avc', fullCodecString: codec, bitrate, keyFrameInterval: 2,
        onEncoderConfig: config => { config.framerate = fps; }});
      // No fixed frame rate: Chrome's frames come at uneven times, and rounding them to 1/60 s would collide.
      output.addVideoTrack(videoOut);
      const audioOut = audio && new mb.AudioSampleSource({codec: 'aac', bitrate: 160e3});
      if (audioOut) output.addAudioTrack(audioOut);
      await output.start();
      const end = (await video.computeDuration()) || 1;
      // Pauses: while the screen doesn't change, nothing new is shown, so those frames are merged into one
      // that stays up for at most LEAD seconds at the start, PAUSE in the middle and TAIL at the end. The
      // cursor moving, a page loading or an answer streaming in all count as changes and are kept.
      // (Not with sound, which would fall out of step.)
      const LEAD = 0.5, PAUSE = pauseMs / 1000, TAIL = 1.5;
      const shorten = trim && !audio;
      const thumb = new OffscreenCanvas(192, 108).getContext('2d', {willReadFrequently: true});
      let shownThumb = null;
      const changed = sample => {
        sample.draw(thumb, 0, 0, 192, 108);
        const px = thumb.getImageData(0, 0, 192, 108).data;
        let n = 0;
        if (shownThumb) {
          for (let i = 0; i < px.length && n < 3; i += 4)
            if (Math.abs(px[i] - shownThumb[i]) > 32 || Math.abs(px[i + 1] - shownThumb[i + 1]) > 32 || Math.abs(px[i + 2] - shownThumb[i + 2]) > 32) n++;
        }
        // A blinking text cursor changes a pixel or two; that alone is not a change.
        if (!shownThumb || n >= 3) { shownThumb = px; return true; }
        return false;
      };
      let removed = 0;
      // What was taken out, in the recording's own seconds, so moments in it can be found in the result.
      const cuts = [];
      const copyVideo = async () => {
        let shown = 0, held = null, heldAt = 0, heldFirst = false, offset = 0;
        for await (const sample of new mb.VideoSampleSink(video).samples()) {
          const t = sample.timestamp;
          if (t / end - shown >= 0.01) { shown = t / end; window.__standInProgress(Math.min(0.99, shown)); }
          if (!shorten) { await videoOut.add(sample); sample.close(); continue; }
          if (held && !changed(sample)) { sample.close(); continue; }
          if (!held) changed(sample);
          else {
            // The held frame stayed up from heldAt until now; keep at most LEAD or PAUSE seconds of that.
            const still = t - heldAt, keep = heldFirst ? LEAD : PAUSE;
            if (still > keep) { offset += still - keep; cuts.push([heldAt + keep, t]); }
            held.setDuration(t - offset - held.timestamp);
            await videoOut.add(held);
            held.close();
          }
          sample.setTimestamp(t - offset);
          heldFirst = !held;
          held = sample; heldAt = t;
        }
        if (held) {
          const still = end - heldAt;
          held.setDuration(Math.max(1 / 60, Math.min(still, TAIL)));
          offset += Math.max(0, still - TAIL);
          if (still > TAIL) cuts.push([heldAt + TAIL, end]);
          await videoOut.add(held);
          held.close();
        }
        removed = offset;
        videoOut.close();
      };
      const copyAudio = async () => {
        for await (const sample of new mb.AudioSampleSink(audio).samples()) { await audioOut.add(sample); sample.close(); }
        audioOut.close();
      };
      await Promise.all([copyVideo(), audioOut && copyAudio()]);
      await output.finalize();
      window.__standInProgress(1);
      return {ok: true, duration: end, removed, cuts};
    }, {size, trim, pauseMs: PAUSE_MS});
    if (tty) process.stderr.write('\n');
    if (!result.ok || !written) return {ok: false, reason: result.error ?? 'the converted video was empty'};
    await output.close(); output = null;
    await input.close(); input = null;
    await rename(temporary, file);
    return {ok: true, duration: result.duration, removed: result.removed, cuts: result.cuts};
  } catch (error) {
    if (tty) process.stderr.write('\n');
    return {ok: false, reason: stalled ? `converting it stopped making progress for ${STALL_MS / 1000} seconds` : explainError(error)};
  } finally {
    clearInterval(watchdog);
    interruption.converting = null;
    await browser?.close().catch(() => {});
    await input?.close().catch(() => {});
    if (output) { await output.close().catch(() => {}); await rm(temporary, {force: true}).catch(() => {}); }
  }
}
// Returns a note about the video's length for the final message, and the stretches taken out of it.
async function finishVideo({chromium, chromePath, file, convert, trim}) {
  if (!convert) return {note: '', cuts: []};
  const t0 = Date.now();
  status('finishing', {percent: 0});
  const result = await makePlayable({chromium, chromePath, file, trim});
  if (!result.ok) {
    log(`Kept the original AV1 video (${result.reason}). It plays in Chrome, Edge, VLC and recent Macs;` +
      ' older players such as QuickTime on Intel Macs may not open it.');
    return {note: '', cuts: []};
  }
  if (process.env.STAND_IN_DEBUG) log(`Converted to H.264 in ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
  const note = result.removed >= 1 ? ` (${clock(result.duration - result.removed)}; pauses shortened from ${clock(result.duration)})`
    : ` (${clock(result.duration)})`;
  return {note, cuts: result.cuts ?? [], seconds: result.duration - (result.removed ?? 0)};
}
// ------------------------------------------------------------------------------------------
// Recording straight to disk. Chrome writes the recording as a fragmented MP4 while it records, and
// Stand-in copies it into the video file every quarter second. Whatever happens (the tab or Chrome is
// closed, the tab crashes, Ctrl+C), the video up to that moment is already in the file.
// ------------------------------------------------------------------------------------------
async function recordToFile(page, {file, frameRate, maxWidth, maxHeight, audio}) {
  await mkdir(dirname(file), {recursive: true});
  const out = await open(file, 'wx');
  let session, stream;
  try {
    session = await page.context().newCDPSession(page);
    ({stream} = await session.send('Page.startScreenRecording', {frameRate, maxWidth, maxHeight, audio}));
  } catch (error) {
    await out.close().catch(() => {});
    await rm(file, {force: true}).catch(() => {});
    await session?.detach().catch(() => {});
    throw error;
  }
  const startedAt = Date.now();
  let stopping = false, closed = false, lost = null, bytes = 0;
  const read = async () => {
    const chunk = await session.send('IO.read', {handle: stream, size: 4 << 20});
    const data = Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8');
    if (data.length && !closed) { await out.write(data); bytes += data.length; }
    return {data, eof: chunk.eof};
  };
  // "eof" while recording only means "nothing new yet"; Chrome adds a piece every few seconds, and a read
  // before the first piece fails. Only a closed tab or browser ends the copying early.
  const gone = error => /has been closed|detached|crashed|No target with given id|Target closed/i.test(error.message);
  const copying = (async () => {
    while (!stopping) {
      try { if (!(await read()).data.length) await sleep(250); }
      catch (error) {
        if (gone(error)) { lost = error; if (process.env.STAND_IN_DEBUG) log(`Recording copy stopped: ${error.message}`); return; }
        await sleep(250);
      }
    }
  })();
  let finished;
  return {
    file, startedAt,
    // `abandon`: the tab is gone or not answering, so keep what is already saved instead of asking Chrome.
    stop({abandon = false} = {}) {
      finished ??= (async () => {
        stopping = true;
        // A crashed tab may never answer a read already under way.
        await Promise.race([copying, sleep(abandon ? 3000 : 20000)]);
        if (!abandon && !lost) {
          // Chrome usually finishes within a few seconds; a tab that stopped answering must not hang Stand-in.
          let giveUp, timedOut = false;
          const finishing = (async () => {
            await session.send('Page.stopScreenRecording');
            // Read until Chrome says the file is complete, then once more in case a last piece follows.
            for (let quiet = 0, failures = 0; quiet < 2 && !timedOut;) {
              let chunk;
              try { chunk = await read(); failures = 0; }
              catch (error) { if (gone(error) || ++failures > 40) throw error; await sleep(250); continue; }
              if (chunk.eof && !chunk.data.length) { quiet++; if (quiet < 2) await sleep(150); } else quiet = 0;
            }
            await session.send('IO.close', {handle: stream}).catch(() => {});
          })();
          finishing.catch(() => {});
          const limit = new Promise((_, reject) => {
            giveUp = setTimeout(() => { timedOut = true; reject(new Error('Chrome did not finish the video in time')); }, 60000);
          });
          try { await Promise.race([limit, finishing]); }
          catch (error) { lost = error; }
          finally { clearTimeout(giveUp); }
          // Let a read already under way finish before the file closes.
          if (timedOut) await Promise.race([finishing.catch(() => {}), sleep(2000)]);
        }
        await Promise.race([session.detach().catch(() => {}), sleep(3000)]);
        closed = true;
        await out.close();
        const complete = !abandon && !lost;
        // A recording cut off mid-piece ends with a partial piece; drop it so the file plays.
        const size = complete ? bytes : await keepWholeFragments(file);
        if (!size) await rm(file, {force: true}).catch(() => {});
        return {file, size, complete, seconds: (Date.now() - startedAt) / 1000};
      })();
      return finished;
    },
  };
}

// Truncates a fragmented MP4 after its last complete media fragment. Returns the new size (0 if no video).
async function keepWholeFragments(file) {
  const fh = await open(file, 'r+');
  try {
    const {size} = await fh.stat();
    const header = Buffer.alloc(16);
    let at = 0, keep = 0, sawMoof = false;
    while (at + 8 <= size) {
      await fh.read(header, 0, 16, at);
      let length = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      if (length === 1) length = Number(header.readBigUInt64BE(8));
      else if (length === 0) length = size - at;
      if (length < 8 || at + length > size) break;
      if (type === 'moof') sawMoof = true;
      if (type === 'mdat' && sawMoof) keep = at + length;
      at += length;
    }
    await fh.truncate(keep);
    return keep;
  } finally { await fh.close(); }
}

const clock = seconds => { const t = Math.round(seconds); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

// Ctrl+C, VS Code's "Terminate Task" and closing the terminal all come here. While a video is being made,
// the current phase decides (stop and save); otherwise Chrome is closed and Stand-in exits. Pressing
// Ctrl+C again always exits at once; anything already recorded is in the video file.
const interruption = {handler: null, cleanup: async () => {}, count: 0, converting: null};
const REASONS = {SIGINT: 'Stopped with Ctrl+C.', SIGTERM: 'Stand-in was asked to stop.', SIGHUP: 'The terminal was closed.'};
function interrupted(signal) {
  const exit = () => process.exit(signal === 'SIGINT' ? 130 : 143);
  if (++interruption.count > 1 || !interruption.handler) {
    if (process.stderr.isTTY) process.stderr.write('\n');
    if (interruption.converting) {
      rmSync(interruption.converting.temporary, {force: true});
      const {keepAs, unchanged} = interruption;
      if (unchanged) log(`Stopped before the re-recording was finished. Your video was not changed: ${resolve(unchanged)}`);
      else if (keepAs) {
        // A new demo: its recording becomes its video, as it is (the footage stays hidden beside it).
        try { copyFileSync(interruption.converting.file, keepAs); } catch {}
        log(`Stopped before the video was finished. The recording is kept as it is: ${resolve(keepAs)}`);
      } else log(`Stopped before the video was finished. The original recording is kept: ${resolve(interruption.converting.file)}`);
    } else if (interruption.count === 1) log('Stopping…');
    Promise.race([interruption.cleanup(), sleep(5000)]).catch(() => {}).finally(exit);
    return;
  }
  interruption.handler(REASONS[signal]);
}
function listenForInterruptions(cleanup) {
  interruption.cleanup = cleanup;
  for (const signal of Object.keys(REASONS)) process.on(signal, () => interrupted(signal));
}

// Lets the VS Code extension show "your video is ready" when the terminal task ends.
// A video still being made has a "<video>.making" file beside it, holding this process's id, so the VS Code
// sidebar doesn't offer it to play before it's ready. Removed when it's done, or when Stand-in exits.
const making = new Set();
function markMaking(file) {
  try { mkdirSync(dirname(file), {recursive: true}); writeFileSync(`${file}.making`, String(process.pid)); making.add(file); } catch {}
}
function doneMaking(...files) {
  for (const file of files) { try { rmSync(`${file}.making`, {force: true}); } catch {} making.delete(file); }
}
process.on('exit', () => doneMaking(...making));

// What Stand-in is doing right now, for the VS Code sidebar: written to the file named in STAND_IN_STATUS
// (whole, so it's never read half-written). Progress is written at most a few times a second.
let lastStatus = 0;
function status(state, details = {}) {
  const file = process.env.STAND_IN_STATUS;
  if (!file) return;
  const now = Date.now();
  if (details.percent != null && details.percent < 100 && now - lastStatus < 200) return;
  lastStatus = now;
  try { writeFileSync(`${file}.tmp`, JSON.stringify({state, ...details, at: now})); renameSync(`${file}.tmp`, file); } catch {}
}

async function writeResult(result) {
  const file = process.env.STAND_IN_RESULT;
  if (!file) return;
  try { await writeFile(file, JSON.stringify(result)); } catch {}
}
async function loadPlan(file) {
  const abs = resolve(file);
  let raw;
  try { raw = JSON.parse(await readFile(abs, 'utf8')); } catch (e) { die(`Cannot read plan ${abs}: ${e.message}`); }
  if (typeof raw.profileDir === 'string') raw.profileDir = resolve(dirname(abs), raw.profileDir.replace(/^~(?=\/)/, homedir()));
  if (typeof raw.url === 'string' && !/^[a-z][a-z0-9+.-]*:/i.test(raw.url))
    raw.url = pathToFileURL(resolve(dirname(abs), raw.url)).href;
  return raw;
}

function normalisePlan(raw, urlOverride) {
  const plan = {
    viewport: {width: 1920, height: 1080}, zoom: 1, fps: 60, audio: false, cursor: true, pace: 'normal',
    leadInMs: 3000, tailMs: 1500, timeout: 10000, steps: [], ...raw,
  };
  if (urlOverride) plan.url = urlOverride;
  if (!plan.url) die('Plan has no "url".');
  if (!Array.isArray(plan.steps)) die('Plan "steps" must be an array.');
  plan.viewport = {width: 1920, height: 1080, ...plan.viewport};
  plan.overlay = {cursor: plan.cursor !== false, keepAlive: plan.constantFrameRate !== false, accent: plan.accent ?? '#f5b400',
    cursorColor: plan.cursorColor ?? '#ffffff', cursorStroke: '#111111', cursorSize: plan.cursorSize ?? 28,
    clicks: plan.clickEffect !== false, captionSize: Math.round(plan.viewport.height / 1080 * (plan.captionSize ?? 34)),
    ...(plan.overlay ?? {})};
  return plan;
}

// Node 22 is what VS Code itself has run on since early 2026, so the extension can use VS Code's own.
const MIN_NODE = 22;
function requireSupportedNode(version) {
  const [major] = version.split('.').map(Number);
  if (major < MIN_NODE)
    throw new UserError(`Stand-in needs Node.js ${MIN_NODE} or newer (found ${version}). Install it from https://nodejs.org, then try again.`,
      {link: 'https://nodejs.org/en/download'});
}

// Re-recordings use the saved browser session, so they can act as the person on signed-in sites. A plan they
// recorded themselves is trusted; one that is new to this session or has changed since (edited, or from
// someone else) is shown to them once. Approvals are kept next to the session, by the plan's contents.
const planDigest = text => createHash('sha256').update(text).digest('hex');
function approvalsFile(profileDir) { return join(dirname(profileDir), 'approved-plans.json'); }
async function readApprovals(profileDir) {
  try { return JSON.parse(await readFile(approvalsFile(profileDir), 'utf8')); } catch { return {}; }
}
// A plan you recorded is yours to edit: once it's saved, changing it doesn't need approval again. Only a
// plan Stand-in didn't record here (one someone gave you, say) asks first.
const recordedKey = async path => `recorded:${await realpath(path).catch(() => resolve(path))}`;
async function approvePlan(profileDir, text, recordedAt) {
  const approvals = await readApprovals(profileDir);
  approvals[planDigest(text)] = new Date().toISOString();
  if (recordedAt) approvals[await recordedKey(recordedAt)] = new Date().toISOString();
  await mkdir(dirname(approvalsFile(profileDir)), {recursive: true});
  await writeFile(approvalsFile(profileDir), JSON.stringify(approvals, null, 2) + '\n');
}
async function confirmSignedInRerecording(plan, planText, approved, planPath) {
  if (!(plan.signedIn || plan.profileDir)) return;
  if (plan.profileDir) {
    const approvals = await readApprovals(plan.profileDir);
    if (approvals[planDigest(planText)] || (planPath && approvals[await recordedKey(planPath)])) return;
  }
  if (!approved) {
    if (!process.stdin.isTTY || !process.stdout.isTTY)
      throw new UserError('Stand-in didn\'t record this plan here, and re-recording can act as you on signed-in sites.\n' +
        '  Review it for actions that change real data, then rerun with --confirm-signed-in (explicit approval).');
    const prompt = createInterface({input: process.stdin, output: process.stdout});
    status('question', {question: 'Re-record a plan Stand-in didn\'t record here?'});
    try {
      const answer = await prompt.question('Stand-in didn\'t record this plan here. Re-recording uses your saved browser\n' +
        'session, so on sites where you are signed in it acts as you and can make real changes.\n' +
        'Review the plan first. Re-record it? [y/N] ');
      if (!/^(y|yes)$/i.test(answer.trim())) throw new Cancelled('Re-recording cancelled.');
    } finally { prompt.close(); }
  }
  // Asked once: the same plan is re-recorded without asking again.
  if (plan.profileDir) await approvePlan(plan.profileDir, planText).catch(() => {});
}

// Some pages remove every listener on the window partway through loading (by rewriting the page with
// document.write, say), which would leave Stand-in deaf to Shift and to your clicks. Stand-in's own
// listeners are kept in a list, added with the browser's original addEventListener (saved before the site's
// scripts run, as some replace it), and re-added every second while you record.
function listenersInit() {
  if (window.__standInOn) return;
  const add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener;
  const kept = [];
  const hidden = (name, value) => Object.defineProperty(window, name, {value, configurable: true});
  hidden('__standInOn', (type, fn, options) => { kept.push([type, fn, options]); add.call(window, type, fn, options); });
  hidden('__standInRelisten', () => {
    for (const [type, fn, options] of kept) { remove.call(window, type, fn, options); add.call(window, type, fn, options); }
    return kept.length;
  });
}
// Some sites switch off JavaScript's eval (American Express replaces it with one that throws), which
// Stand-in's own small scripts in the page need. Keep the real one for those, and give the site's code the
// site's version, so the site's protection still applies to everything else.
function keepEvalInit() {
  const realEval = window.eval;
  let siteEval = realEval;
  try {
    Object.defineProperty(window, 'eval', {configurable: true,
      get() { return /UtilityScript/.test(new Error().stack ?? '') ? realEval : siteEval; },
      set(value) { siteEval = value; }});
  } catch {}
}

// Chrome records one tab, so the demo stays in one tab: links, forms and scripts that would open a new tab
// open in this one instead. Real pop-up windows (opened with a size, such as sign-in or payment windows)
// are left alone, because the site needs them to stay separate.
function oneTabInit() {
  const addEventListener = (type, handler, options) =>
    (window.__standInOn ?? EventTarget.prototype.addEventListener.bind(window))(type, handler, options);
  const elsewhere = target => {
    if (!target || /^_(self|parent|top)$/i.test(target)) return false;
    if (target.toLowerCase() === '_blank') return true;
    try {
      for (let i = 0; i < top.frames.length; i++) if (top.frames[i].name === target) return false;
    } catch {}
    return true;
  };
  // Change the target only for this one click or submit, then put it back.
  const redirect = element => {
    const had = element.hasAttribute('target'), before = element.getAttribute('target');
    element.setAttribute('target', '_top');
    setTimeout(() => had ? element.setAttribute('target', before) : element.removeAttribute('target'));
  };
  addEventListener('click', e => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const link = e.composedPath().find(n => n instanceof Element && n.matches('a[href], area[href]'));
    if (link && elsewhere(link.getAttribute('target'))) redirect(link);
  }, true);
  addEventListener('submit', e => {
    const form = e.target;
    const button = e.submitter;
    if (button?.hasAttribute('formtarget') ? elsewhere(button.getAttribute('formtarget')) : elsewhere(form.getAttribute('target'))) {
      redirect(form);
      if (button?.hasAttribute('formtarget')) redirect(button);
    }
  }, true);
  const open = window.open;
  window.open = function (url, target, features) {
    const popupWindow = typeof features === 'string' && /\b(popup|width|height|left|top)\b/i.test(features);
    const address = url === undefined || url === null ? '' : String(url);
    if (popupWindow || !elsewhere(target ?? '_blank') || !address || address === 'about:blank')
      return open.apply(this, arguments);
    top.location.href = new URL(address, location.href).href;
    return top;
  };
}

// The rest of the one-tab rule, for tabs that still open (a middle-click, or a script that opens an empty tab
// and sets its address later): close the new tab and open its page in the recorded tab. Only while `active()`.
function keepInOneTab(ctx, page, {active}) {
  ctx.on('page', async other => {
    if (other === page || !active()) return;
    try {
      let url = other.url();
      if (!url || url === 'about:blank') {
        await other.waitForURL(u => u.href !== 'about:blank', {timeout: 5000}).catch(() => {});
        url = other.url();
      }
      // A pop-up window has no toolbar. Closing it would break the site (a sign-in, say), so leave it.
      const popupWindow = await other.evaluate(() => !window.toolbar.visible).catch(() => false);
      if (popupWindow) {
        log('The site opened a pop-up window, which isn\'t in the video. Finish there; the recording continues in the original tab.');
        return;
      }
      if (!url || url === 'about:blank' || !active()) {
        log('A new tab opened. It isn\'t in the video; switch back to the original tab to keep recording.');
        return;
      }
      await other.close().catch(() => {});
      log('Opened the new tab\'s page in the recorded tab instead, so it\'s in the video.');
      await page.bringToFront().catch(() => {});
      await page.goto(url, {waitUntil: 'commit', timeout: 45000});
    } catch (error) {
      if (!page.isClosed()) log(`A new tab opened and couldn't be moved into the recorded tab: ${error.message.split('\n')[0]}`);
    }
  });
}

function liveShortcutInit() {
  const addEventListener = (type, handler, options) =>
    (window.__standInOn ?? EventTarget.prototype.addEventListener.bind(window))(type, handler, options);
  if (window.__standInLiveShortcut) return;
  window.__standInLiveShortcut = true;
  if (window === window.top) {
    let suppressed = false;
    window.__standInHideLiveHelp = () => {
      suppressed = true;
      document.querySelector('stand-in-live-help')?.remove();
    };
    window.__standInShowLiveHelp = async (restore = false) => {
      if (restore) suppressed = false;
      if (suppressed || !document.documentElement || await window.__standInLiveState() !== 'ready' || suppressed ||
          document.querySelector('stand-in-live-help')) return;
      const host = document.createElement('stand-in-live-help');
      Object.assign(host.style, {position: 'fixed', zIndex: '2147483647', bottom: '12px', left: '12px',
        pointerEvents: 'none', font: '14px system-ui'});
      const root = host.attachShadow({mode: 'open'});
      const panel = document.createElement('div');
      panel.setAttribute('role', 'status');
      Object.assign(panel.style, {background: '#171717', color: 'white', padding: '12px',
        borderRadius: '6px', maxWidth: '320px', lineHeight: '1.4'});
      const title = document.createElement('strong');
      title.textContent = 'Stand-in live recording';
      const shortcut = document.createElement('strong');
      shortcut.textContent = 'press Shift twice';
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.textContent = 'Dismiss';
      Object.assign(dismiss.style, {pointerEvents: 'auto', marginTop: '8px'});
      dismiss.addEventListener('click', window.__standInHideLiveHelp);
      panel.append(title, document.createElement('br'), 'Sign in first if needed. Then ',
        shortcut, ', quickly, to start. Do it again to stop and save. ' +
        'If that does nothing, click the page and try again, or press Enter in the terminal. ' +
        'Everything visible in this tab is recorded. This message disappears before recording.', document.createElement('br'), dismiss);
      root.append(panel);
      document.documentElement.append(host);
    };
    const show = () => window.__standInShowLiveHelp().catch(error =>
      console.error(`Stand-in instructions could not be shown: ${error.message}`));
    show();
    document.addEventListener('DOMContentLoaded', show, {once: true});
  }
  // Start and stop: press Shift twice, quickly, with nothing in between. Shift on its own types nothing,
  // so it never clashes with the site. A capital letter puts another key between the presses, and
  // Shift-clicking puts a click between them.
  const toggle = () =>
    window.__standInLiveToggle().catch(error => console.error(`Stand-in recording control failed: ${error.message}`));
  const DOUBLE_SHIFT_MS = 500;
  let lastShift = 0;
  const onKey = e => {
    // (Each key once, though a frame may have this listener twice: its own and the one added from outside.)
    if (!e.isTrusted || e.__standInShortcut) return;
    e.__standInShortcut = true;
    if (e.key === 'Shift' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.repeat) { lastShift = 0; return; }
      const now = e.timeStamp;
      if (lastShift && now - lastShift <= DOUBLE_SHIFT_MS) {
        lastShift = 0;
        toggle();
      } else {
        lastShift = now;
      }
      return;
    }
    lastShift = 0;
  };
  const reset = () => { lastShift = 0; };
  addEventListener('keydown', onKey, true);
  for (const type of ['pointerdown', 'wheel']) addEventListener(type, reset, true);
  // Frames a site writes itself (a bot check's "Press & hold", say) may not get this script. While one of
  // those has the keyboard, listen there too, so the shortcut still works. (Adding the same listener
  // again does nothing; it's added back if the site clears it.)
  setInterval(() => {
    for (const f of document.querySelectorAll('iframe,frame')) {
      try {
        const w = f.contentWindow;
        if (!w) continue;
        w.addEventListener('keydown', onKey, true);
        for (const type of ['pointerdown', 'wheel']) w.addEventListener(type, reset, true);
      } catch {} // another site's frame: it has its own copy of this script
    }
  }, 500);
}

async function liveRecording({ctx, page, plan, videoPath, shownAs = videoPath, startRecording = recordToFile, capture}) {
  let state = 'ready', recording;
  let resolveDone, rejectDone;
  const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
  // The tab can close before the caller starts awaiting completion.
  done.catch(() => {});
  // While recording, the tab's title shows a red dot and the time ("● 0:42 · Wikipedia"). It's where the
  // person is looking, and the title bar isn't part of the video.
  let ticker;
  const TITLE = /^● \d+:\d\d · /;
  const setTitle = label => page.evaluate(([label, pattern]) => {
    const own = document.title.replace(new RegExp(pattern), '');
    document.title = label ? `${label}${own}` : own;
  }, [label, TITLE.source]).catch(() => {});
  const showTimer = startedAt => {
    const tick = () => setTitle(`● ${clock((Date.now() - startedAt) / 1000)} · `);
    tick();
    ticker = setInterval(tick, 1000);
  };
  const hideTimer = () => { clearInterval(ticker); return state === 'stopping' && !page.isClosed() ? setTitle('') : undefined; };
  // Stopping, however it happens, saves everything recorded so far. `cutShort` says why it ended early.
  const save = async ({abandon = false, cutShort} = {}) => {
    state = 'stopping';
    hideTimer();
    log(cutShort ? `${cutShort} Saving what was recorded…` : 'Saving…');
    status('saving');
    try {
      capture?.disarm();
      const video = await recording.stop({abandon});
      if (!video.size) {
        throw new UserError(cutShort ? `${cutShort} It was too soon for any video to be saved.` : 'Chrome returned an empty recording.');
      }
      const captured = capture ? await capture.finish() : {};
      state = 'saved';
      resolveDone({video: videoPath, cutShort, timeline: captured?.timeline});
      return state;
    } catch (error) {
      state = 'failed';
      rejectDone(error);
      throw error;
    }
  };
  // Closing the tab or Chrome while recording means "stop and save", not "throw it away".
  const ended = (whileReady, cutShort, abandon) => () => {
    if (state === 'ready' || state === 'starting') rejectDone(new (whileReady === CRASHED ? UserError : Cancelled)(whileReady));
    else if (state === 'recording') save({abandon, cutShort}).catch(() => {});
  };
  page.once('close', ended('The recorded tab was closed before recording started; nothing was recorded.', 'The recorded tab was closed.', true));
  page.once('crash', ended(CRASHED, 'The Chrome tab crashed, usually from running out of memory.', true));
  ctx.once('close', ended('Chrome was closed before recording started; nothing was recorded.', 'Chrome was closed.', true));
  await ctx.exposeBinding('__standInLiveState', ({page: source}) => source === page ? state : 'unavailable');
  // One state machine for every control: the shortcut in the page, Enter in the terminal, and Ctrl+C.
  const toggle = async ({cutShort} = {}) => {
    if (state === 'ready') {
      state = 'starting';
      try {
        await page.evaluate(() => new Promise((resolve, reject) => {
          window.__standInHideLiveHelp();
          const timer = setTimeout(() => reject(new Error('Could not clear recording instructions; focus the tab and try again.')), 3000);
          requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
        }));
        const startUrl = page.url();
        markMaking(shownAs);
        recording = await startRecording(page, {file: videoPath,
          frameRate: plan.fps, maxWidth: plan.viewport.width, maxHeight: plan.viewport.height, audio: !!plan.audio,
        });
        capture?.arm(startUrl, recording.startedAt);
      } catch (error) {
        state = 'ready';
        status('ready');
        log(`Could not start recording: ${error.code === 'EEXIST' ? `${videoPath} already exists.` : error.message}`);
        try { await page.evaluate(() => window.__standInShowLiveHelp(true)); }
        catch { log('Could not show the instructions in the page again. Press Shift twice in the page to start, or Enter here.'); }
        throw error;
      }
      state = 'recording';
      showTimer(Date.now());
      status('recording', {since: Date.now()});
      log(`Recording this tab. Press Shift twice again${process.stdin.isTTY ? ' (or Enter here)' : ''} to stop and save.`);
      return state;
    }
    if (state !== 'recording') {
      log('Recording is already starting or stopping; wait for the terminal status.');
      throw new Error('Recording is already starting or stopping.');
    }
    return save({cutShort});
  };
  await ctx.exposeBinding('__standInLiveToggle', async ({page: source}) => {
    if (source !== page) {
      log('That tab is not the one being recorded. Switch back to the original tab, or press Enter in this terminal.');
      throw new Error('Focus the recorded tab to control recording.');
    }
    return toggle();
  });
  await ctx.addInitScript(liveShortcutInit);
  // Put back Stand-in's listeners if the page removed them (see listenersInit).
  const relisten = setInterval(() => {
    if (page.isClosed()) return;
    for (const frame of page.frames()) frame.evaluate(() => window.__standInRelisten?.()).catch(() => {});
  }, 1000);
  done.finally(() => clearInterval(relisten)).catch(() => {});
  // Ctrl+C (or the terminal closing): save if recording, otherwise just stop.
  const interrupt = cutShort => {
    if (state === 'recording') return save({cutShort});
    if (state === 'ready') rejectDone(new Cancelled('Stopped before recording started; nothing was recorded.'));
    else log('Still saving the video; press Ctrl+C again to quit anyway.');
    return Promise.resolve(state);
  };
  return {done, toggle, interrupt, state: () => state};
}

// Lets people start and stop from the terminal (press Enter) when the page shortcut doesn't reach Chrome,
// for example because the page isn't focused. Only used when the terminal is interactive.
// Enter in the terminal starts and stops recording; Ctrl+C saves and stops (see `interrupted`).
function terminalControl({page, toggle, interrupt}) {
  interruption.handler = why => { interrupt(why).catch(() => {}); };
  let rl;
  if (process.stdin.isTTY) {
    rl = createInterface({input: process.stdin});
    rl.on('line', () => {
      page.bringToFront()
        .then(() => toggle())
        .catch(error => log(`Could not change recording: ${error.message}`));
    });
    // With the terminal in this mode, Ctrl+C arrives here instead of as a signal.
    rl.on('SIGINT', () => interrupted('SIGINT'));
  }
  return {close() { rl?.close(); interruption.handler = null; }};
}

async function liveCapture({ctx, page, plan, planPath, profileDir, settings = {}}) {
  const builder = new StepBuilder();
  let armed = false, startUrl, videoStart, error, queue = Promise.resolve();
  await ctx.exposeBinding('__demoCaptureEvent', ({page: source, frame}, event) => {
    if (!armed || source !== page) return;
    queue = queue.then(async () => {
      const chain = await frameChain(frame);
      // A click in a pop-up shown in its own frame (a paywall or consent window) may not be needed when re-recording.
      if (chain && event.kind === 'click' && !event.dismiss && await inPopupFrame(frame)) event = {...event, dismiss: true};
      return builder.add(event, chain);
    }).catch(e => {
      error ??= e;
      log(`Could not capture an action: ${e.message}`);
    });
  });
  await ctx.addInitScript(captureInit);
  // Typing an address in Chrome's address bar happens outside the page, so nothing in it records it. Chrome's
  // own history says how each page was reached: a new entry reached by typing (or from the address bar's
  // suggestions) is recorded as going to that page. Entries seen before are going back or forward, which
  // the page records itself.
  const connect = () => page.context().newCDPSession(page).catch(() => null);
  let history = await connect();
  const seen = new Set();
  // Chrome can drop this connection when the tab changes process (going to another site): connect again.
  const entries = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const h = await history?.send('Page.getNavigationHistory').catch(() => null);
      if (h || page.isClosed()) return h ?? null;
      history?.detach().catch(() => {});
      history = await connect();
    }
    return null;
  };
  const TYPED = new Set(['typed', 'generated', 'keyword', 'keyword_generated', 'auto_bookmark']);
  page.on('framenavigated', frame => {
    if (!armed || frame !== page.mainFrame()) return;
    builder.noteNavigation(Date.now());
    const t = Date.now(), url = frame.url();
    queue = queue.then(async () => {
      // Look for this page's own entry rather than whichever is current: the tab may have moved on (a quick
      // click after the page loads), or Chrome may not have added the entry yet. Waiting here for it keeps the
      // steps after it (which wait in the same queue) in the order they happened.
      let h, entry;
      for (let tries = 0; tries < 20; tries++) {
        h = await entries();
        if (!h) return;
        entry = h.entries.findLast(e => e.url === url && !seen.has(e.id));
        if (entry || h.entries[h.currentIndex]?.url === url) break;
        await sleep(50);
      }
      entry ??= h.entries[h.currentIndex];
      if (!entry || seen.has(entry.id)) return;
      seen.add(entry.id);
      if (TYPED.has(entry.transitionType) && /^https?:/.test(entry.url)) builder.add({kind: 'address', url: entry.url, t}, null);
    }).catch(() => {});
  });
  return {
    // `startedAt`: when the video began (Date.now()), so each step's moment in the video can be kept.
    arm(url, startedAt) {
      startUrl = url; videoStart = startedAt; armed = true;
      // The pages already in the tab's history aren't typed during the recording. Queued, so it's done
      // before any navigation after it is looked at.
      queue = queue.then(async () => { for (const entry of (await entries())?.entries ?? []) seen.add(entry.id); }).catch(() => {});
    },
    disarm() { armed = false; },
    async finish() {
      // Actions still being worked out when the tab crashed may never finish: keep what's done.
      let late = false;
      await Promise.race([queue, sleep(5000).then(() => { late = true; })]);
      if (late) error ??= new Error('the tab stopped answering');
      const steps = builder.finish(Date.now());
      // The demo's settings, as it started with them (its size may have shrunk to fit the screen).
      const {viewport: _, ...rest} = settings;
      const raw = {url: startUrl, ...rest, viewport: plan.viewport, fps: plan.fps,
        profileDir: relative(dirname(planPath), profileDir).split('\\').join('/'), steps};
      await mkdir(dirname(planPath), {recursive: true});
      const text = JSON.stringify(raw, null, 2) + '\n';
      await writeFile(planPath, text, {flag: 'wx'});
      // You recorded this yourself, so re-recording it needs no confirmation.
      if (profileDir) await approvePlan(profileDir, text, planPath).catch(() => {});
      // The video is what matters most: a missed action only means the plan may need a step added.
      if (error) log(`An action couldn't be captured, so the plan may be missing a step: ${shown(planPath)}. The video is fine.`);
      if (builder.secrets) log('Password input was not captured; replace SET-ME in the plan if needed.');
      // When each step happened in the video, so captions and pauses can be added without visiting the site again.
      if (videoStart == null) return {};
      return {timeline: steps.map(step => {
        const t = builder.timeOf(step);
        return {action: step.action, ...(step.target ? {target: step.target} : {}),
          at: t == null ? null : Math.max(0, (t - videoStart) / 1000)};
      })};
    },
  };
}

// Is this frame (or one it sits in) a pop-up floating over the page: a paywall, offer or consent window?
// Those may not appear when re-recording, like any pop-up.
async function inPopupFrame(frame) {
  for (let f = frame; f?.parentFrame(); f = f.parentFrame()) {
    const el = await f.frameElement().catch(() => null);
    const popup = await el?.evaluate(n => {
      const POPUP = /cookie|consent|gdpr|banner|modal|popup|pop-up|overlay|lightbox|interstitial|survey|newsletter|promo|offer|paywall|gate|onetrust|didomi|sourcepoint|sp_message|cmp\b|piano|tp-/i;
      for (let e = n, i = 0; e && e.nodeType === 1 && i < 8; e = e.parentElement, i++) {
        if (/^(BODY|HTML)$/.test(e.tagName)) break;
        if (e.matches('[role=dialog],[role=alertdialog],dialog,[aria-modal=true]')) return true;
        const named = POPUP.test(`${e.id} ${typeof e.className === 'string' ? e.className : ''} ${e.getAttribute('title') ?? ''} ${e.getAttribute('name') ?? ''}`);
        if (named && /^(fixed|sticky|absolute)$/.test(getComputedStyle(e).position)) return true;
        if (e === n && named) return true;
      }
      return false;
    }).catch(() => false);
    await el?.dispose();
    if (popup) return true;
  }
  return false;
}

async function frameChain(frame) {
  const chain = [];
  for (let f = frame; f?.parentFrame(); f = f.parentFrame()) {
    // A frame that is navigating or being removed can't be inspected; fall back to its address.
    const el = await f.frameElement().catch(() => null);
    if (!el) {
      const src = f.url().split(/[?#]/)[0];
      chain.unshift(src && !/^(about|data|blob|javascript):/i.test(src) ? `iframe[src^=${JSON.stringify(src)}]` : 'iframe');
      continue;
    }
    chain.unshift(await el.evaluate(n => {
      // Ad and embed scripts often give frames made-up ids ("offer-0-WBVvC") that change on every visit.
      const made = s => /\d{3,}|[a-f0-9]{8,}|__|^(?::r|«r|_r_)/i.test(s) || s.split(/[-_:.]/).some(p => p.length >= 4 &&
        ((/\d/.test(p) && /[A-Z]/.test(p.slice(1))) ||
         (p.length <= 10 && (p.match(/[A-Z]/g) ?? []).length >= 2 && /[a-z]/.test(p) && !/^[A-Z]?[a-z]+(?:[A-Z][a-z]+)*$/.test(p))));
      const tag = n.tagName.toLowerCase(), q = v => JSON.stringify(v);
      // (Only a title no other frame has: ad frames often share one, "3rd party ad content".)
      const title = n.getAttribute('title'), titled = title && `${tag}[title=${q(title)}]`;
      if (titled && document.querySelectorAll(titled).length === 1) return titled;
      if (n.id && !made(n.id)) return `#${CSS.escape(n.id)}`;
      if (n.getAttribute('name') && !made(n.getAttribute('name'))) return `${tag}[name=${q(n.getAttribute('name'))}]`;
      const src = n.getAttribute('src');
      if (src && !/^(about|data|blob|javascript):/i.test(src)) return `${tag}[src^=${q(src.split(/[?#]/)[0])}]`;
      if (n.id) return `#${CSS.escape(n.id)}`;
      const all = [...document.querySelectorAll(tag)];
      return all.length > 1 ? `${tag} >> nth=${all.indexOf(n)}` : tag;
    }).catch(() => 'iframe'));
    await el.dispose().catch(() => {});
  }
  return chain.length === 0 ? null : chain.length === 1 ? chain[0] : chain;
}

// ------------------------------------------------------------------------------------------
// Adding captions: captions and timing added to the video you recorded, without visiting the site again.
// Recording keeps a timeline (when each step happened in the video) beside the video. Adding captions lines the
// plan's steps up with it: captions appear before the step they come before, wait steps set how long the
// screen stays still there, and leadInMs and tailMs hold the first and last frames.
// ------------------------------------------------------------------------------------------
// A moment in the recording, moved to where it is once the stretches in `cuts` are taken out.
const afterCuts = (t, cuts) => t - cuts.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(t, to) - from), 0);
// Each moment is [seconds into the video, action, target, seconds when it was done], one per line, so it
// doesn't read like a plan. The target and the time it was done are left out when there are none.
// `source`: "recording" (you, by hand: its pauses can be changed) or "re-recording" (already paced).
async function saveTimeline(planPath, videoPath, timeline, cuts = [], source = 'recording') {
  const file = join(dirname(planPath), TIMELINE);
  const plan = relative(dirname(file), planPath).split('\\').join('/');
  const moments = timeline.filter(step => !UNTIMED.has(step.action)).map(step => [
    step.at == null ? null : Math.round(afterCuts(step.at, cuts) * 1000) / 1000, step.action, ...(step.target ? [step.target] : []),
    ...(step.done != null ? [Math.round(afterCuts(step.done, cuts) * 1000) / 1000] : [])]);
  const text = '{\n' +
    `"DO NOT EDIT": ${JSON.stringify(`Stand-in uses this file to add captions to the video. Put captions and pauses in the plan instead: ${plan}`)},\n` +
    `"plan": ${JSON.stringify(plan)},\n"video": ${JSON.stringify(relative(dirname(file), videoPath).split('\\').join('/'))},\n` +
    `"source": ${JSON.stringify(source)},\n"moments": [\n` +
    moments.map(m => JSON.stringify(m)).join(',\n') + '\n]}\n';
  await writeFile(file, text);
  return file;
}
// The recorded steps in a timeline, and whether someone changed it (put a caption in it, say).
function readTimeline(data) {
  const steps = [];
  let edited = false;
  if (Array.isArray(data?.moments)) {
    for (const m of data.moments) {
      if (Array.isArray(m) && (m[0] === null || typeof m[0] === 'number') && typeof m[1] === 'string' && !UNTIMED.has(m[1])) {
        const rest = m.slice(2);
        const target = rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0]) ? rest.shift() : undefined;
        const done = typeof rest[0] === 'number' ? rest.shift() : undefined;
        if (!rest.length) {
          steps.push({at: m[0], action: m[1], ...(target ? {target} : {}), ...(done != null ? {done} : {})});
          continue;
        }
      }
      edited = true;
    }
  } else edited = true;
  return {steps, edited, source: data?.source === 're-recording' ? 're-recording' : 'recording'};
}

const UNTIMED = new Set(['caption', 'wait']);
// A caption describes the action after it, and goes once that action is done. Getting there by pointing
// (hover), scrolling, moving or an optional step (closing a pop-up) counts as part of the action, and so
// does waiting for its result. Returns,
// for each caption with text, the index of the last step it covers, or null when it stays until the next
// caption: "until": "next caption", another caption first, or no action after it.
function captionEnds(steps) {
  const ends = new Map();
  const LEADING = new Set(['hover', 'scroll', 'move', 'wait']), TRAILING = new Set(['waitFor', 'waitForStable']);
  steps.forEach((step, i) => {
    if (step?.action !== 'caption' || !step.text) return;
    if (step.until === 'next caption') { ends.set(i, null); return; }
    let k = i + 1;
    while (k < steps.length && (LEADING.has(steps[k]?.action) || (steps[k]?.optional && steps[k]?.action !== 'caption'))) k++;
    if (k >= steps.length || steps[k]?.action === 'caption') { ends.set(i, null); return; }
    while (k + 1 < steps.length && TRAILING.has(steps[k + 1]?.action)) k++;
    ends.set(i, k);
  });
  return ends;
}
// Pairs each step of the plan with the moment it happened in the video. Steps were usually only added
// (captions, waits) or removed, so go through both in order; a step whose target was edited still matches
// one recorded just there with the same action. Returns each step's time in seconds, or null.
function matchTimeline(steps, recorded) {
  const timed = recorded.filter(r => r.at != null && !UNTIMED.has(r.action));
  const key = s => JSON.stringify([s.action, s.target ?? null]);
  // `times.done`: when each one was done, where the recording knows (re-recordings do).
  const times = [], done = [];
  Object.defineProperty(times, 'done', {value: done});
  let j = 0, last = -Infinity;
  for (const step of steps) {
    done.push(null);
    if (UNTIMED.has(step.action)) { times.push(null); continue; }
    let k = -1;
    for (let i = j; i < Math.min(timed.length, j + 8) && k < 0; i++) if (key(timed[i]) === key(step)) k = i;
    for (let i = j; i < Math.min(timed.length, j + 2) && k < 0; i++) if (timed[i].action === step.action) k = i;
    if (k < 0 || timed[k].at < last) { times.push(null); continue; }
    times.push(timed[k].at);
    done[done.length - 1] = timed[k].done ?? null;
    last = timed[k].at;
    j = k + 1;
  }
  return times;
}
// ------------------------------------------------------------------------------------------
// Editor's notes: what might make a finished video better, from the Stand-in Cut (docs/the-stand-in-cut.md),
// which comes from what is known about how people watch promos and walkthroughs. Most watch with the sound off and decide in the first few seconds whether
// to keep watching; videos under a minute hold attention best; viewers drift after about seven steps;
// a caption longer than one line (about 42 characters) tends to be skipped. They are advice, not rules:
// the person may be making another kind of video, and has the final say. A note the plan lists in
// "keepAsIs" (the person chose to keep the video as it is) isn't given again. Returns at most three
// notes, the most important first, each {id, text}. `steps`: the timeline's recorded steps;
// `seconds`: the finished video's length.
const NOTE = {START_S: 6, LONG_S: 90, STILL_S: 6, BARE_S: 20, LINE: 42, BEATS: 9};
const NOTE_IDS = ['slow start', 'length', 'still', 'no captions', 'long captions', 'many captions'];
function editorNotes({plan, steps = [], source, seconds}) {
  const notes = [];
  const keep = new Set(Array.isArray(plan?.keepAsIs) ? plan.keepAsIs : []);
  const note = (id, text) => { if (!keep.has(id)) notes.push({id, text}); };
  const timed = steps.filter(s => s.at != null);
  const captions = (plan?.steps ?? []).filter(s => s?.action === 'caption' && typeof s.text === 'string' && s.text.trim());
  const first = timed[0]?.at;
  if (first != null && first > NOTE.START_S)
    note('slow start', `Nothing happens for the first ${Math.round(first)} seconds. Viewers often decide in the first few ` +
      'whether to keep watching: you could start on the page that shows what matters, or shorten "leadInMs".');
  if (seconds > NOTE.LONG_S)
    note('length', `The video is ${clock(seconds)}. For a promo or walkthrough, under a minute holds attention best: ` +
      'you could keep what makes your point and put the rest in a second demo.');
  if (source === 're-recording') {
    let still = null;
    for (let i = 1; i < timed.length; i++) {
      const gap = timed[i].at - (timed[i - 1].done ?? timed[i - 1].at);
      if (gap > NOTE.STILL_S && (!still || gap > still.gap)) still = {gap, at: timed[i - 1].done ?? timed[i - 1].at, step: timed[i]};
    }
    if (still) {
      // The plan's own step, which has what the timeline leaves out (a page's address, say).
      const times = matchTimeline(plan?.steps ?? [], steps), k = times.indexOf(still.step.at);
      note('still', `The video holds still for ${Math.round(still.gap)} seconds at ${clock(still.at)}, before ` +
        `"${describeStep(k >= 0 ? plan.steps[k] : still.step)}". If that isn't on purpose, shorten the wait or pause there.`);
    }
  }
  if (!captions.length && seconds > NOTE.BARE_S && timed.length)
    note('no captions', 'There are no captions. Most people watch with the sound off, so captions are what tell them ' +
      'what they are seeing.');
  const long = captions.filter(s => s.text.trim().length > NOTE.LINE);
  if (long.length)
    note('long captions', `${long.length === 1 ? 'A caption runs' : `${long.length} captions run`} past one line ` +
      `(${NOTE.LINE} characters), such as "${long[0].text.trim()}". Short captions are more likely to be read.`);
  if (captions.length > NOTE.BEATS)
    note('many captions', `There are ${captions.length} captions, and viewers tend to drift after about seven steps: ` +
      'you could keep the ones that matter most, with the best in the first half.');
  return notes.slice(0, 3);
}
// Shows the notes after the video is made, and returns them for the result.
function giveNotes(notes) {
  if (!notes.length) return notes;
  log(notes.length === 1 ? "Editor's note, from the Stand-in Cut:" : "Editor's notes, from the Stand-in Cut:");
  for (const {text} of notes) log(`  - ${text}`);
  log(`  If the video is the way you want it, add "keepAsIs": ${JSON.stringify(notes.map(n => n.id))} to its plan, ` +
    "and Stand-in won't mention " + (notes.length === 1 ? 'it' : 'them') + ' again.');
  return notes;
}

// What adding captions does with the plan: for every wait and caption, the moments of the recorded steps around it.
function captionPlan(plan, recorded) {
  const steps = plan.steps;
  const times = matchTimeline(steps, recorded);
  const before = i => { for (let k = i - 1; k >= 0; k--) if (times[k] != null) return times[k]; return null; };
  const after = i => { for (let k = i + 1; k < steps.length; k++) if (times[k] != null) return times[k]; return null; };
  // When a step was done: a caption after a page change appears on the new page, not the old one.
  const doneAt = k => times.done[k] ?? times[k];
  const doneBefore = i => { for (let k = i - 1; k >= 0; k--) if (times[k] != null) return doneAt(k); return null; };
  const waits = [], captions = [], unmatched = {};
  const ends = captionEnds(steps);
  steps.forEach((step, i) => {
    if (step.action === 'wait') waits.push({from: before(i), to: after(i), ms: Math.max(0, +step.ms || 0)});
    else if (step.action === 'caption') {
      const caption = {from: doneBefore(i), to: after(i), text: step.text ? String(step.text) : null};
      // When it goes: a moment after the action it describes, or, when that is waiting for something
      // (an answer to appear), just before the next step.
      const k = ends.get(i);
      if (k != null) caption.hide = {done: /^waitFor/.test(steps[k].action) ? null : times[k] != null ? doneAt(k) : before(k + 1), next: after(k)};
      captions.push(caption);
    }
    else if (times[i] == null) unmatched[step.action] = (unmatched[step.action] ?? 0) + 1;
  });
  const known = times.filter(t => t != null);
  return {waits, captions, unmatched, matched: known.length, last: known.at(-1) ?? null};
}

async function captionVideo({chromium, chromePath, input: inFile, output: outFile, plan, work}) {
  const bundle = createRequire(import.meta.url).resolve.paths('mediabunny')
    .map(dir => join(dir, 'mediabunny', 'dist', 'bundles', 'mediabunny.min.mjs')).find(existsSync);
  if (!bundle) throw new UserError('The mediabunny package is missing; reinstall Stand-in.');
  const ORIGIN = 'https://stand-in.invalid';
  const tty = process.stderr.isTTY;
  const temporary = join(dirname(outFile), `.${basename(outFile, '.mp4')}.adding-captions.mp4`);
  let browser, input, output, written = 0, lastShown = 0, movedAt = Date.now(), stalled = false;
  const progress = p => {
    movedAt = Date.now();
    status('captions', {percent: Math.floor(p * 100)});
    if (tty) process.stderr.write(`\r[stand-in] Adding captions… ${Math.floor(p * 100)}%`);
    else if (!lastShown) { lastShown = 1; log('Adding captions…'); }
  };
  const watchdog = setInterval(() => {
    if (!browser || stalled || Date.now() - movedAt < STALL_MS) return;
    stalled = true;
    browser?.close().catch(() => {});
  }, 1000);
  try {
    input = await open(inFile, 'r');
    output = await open(temporary, 'w');
    const size = (await input.stat()).size;
    browser = await chromium.launch({executablePath: chromePath, headless: true,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false});
    const page = await browser.newPage();
    await page.route(ORIGIN + '/**', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Stand-in</title><link rel="icon" href="data:,">'});
      if (url.pathname === '/mediabunny.mjs') return route.fulfill({contentType: 'text/javascript', body: await readFile(bundle)});
      if (url.pathname === '/read') {
        const start = +url.searchParams.get('start'), length = Math.max(0, Math.min(+url.searchParams.get('end'), size) - start);
        const {buffer} = await input.read({buffer: Buffer.alloc(length), position: start, length});
        return route.fulfill({contentType: 'application/octet-stream', body: buffer});
      }
      if (url.pathname === '/write') {
        const data = request.postDataBuffer();
        await output.write(data, 0, data.length, +url.searchParams.get('at'));
        written += data.length;
        movedAt = Date.now();
        return route.fulfill({body: 'ok'});
      }
      return route.fulfill({status: 404});
    });
    await page.goto(ORIGIN + '/');
    await page.exposeFunction('__standInProgress', progress);
    const result = await page.evaluate(async ({size, work, leadIn, tail, captionSize}) => {
      const mb = await import('/mediabunny.mjs');
      const PIECE = 8 << 20;
      const read = async (start, end) => {
        const out = new Uint8Array(end - start);
        for (let at = start; at < end; at += PIECE) {
          const part = await fetch(`/read?start=${at}&end=${Math.min(end, at + PIECE)}`);
          out.set(new Uint8Array(await part.arrayBuffer()), at - start);
        }
        return out;
      };
      const open = () => new mb.Input({source: new mb.CustomSource({getSize: () => size, read}), formats: mb.ALL_FORMATS});
      const input = open();
      const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
      if (!video) return {error: 'the video has no picture'};
      const width = video.displayWidth, height = video.displayHeight, fps = 60;
      const end = (await video.computeDuration()) || 1;
      // Sound would fall out of step if the pictures were held longer, so then only captions are added.
      const retime = !audio && work.retime !== false;

      // 1. Where the screen stays still: each frame that shows something new starts a "run" that lasts
      // until the next one. (Same test as when the recording was finished.)
      const thumb = new OffscreenCanvas(192, 108).getContext('2d', {willReadFrequently: true});
      let shownThumb = null;
      const changed = sample => {
        sample.draw(thumb, 0, 0, 192, 108);
        const px = thumb.getImageData(0, 0, 192, 108).data;
        let n = 0;
        if (shownThumb) {
          for (let i = 0; i < px.length && n < 3; i += 4)
            if (Math.abs(px[i] - shownThumb[i]) > 32 || Math.abs(px[i + 1] - shownThumb[i + 1]) > 32 || Math.abs(px[i + 2] - shownThumb[i + 2]) > 32) n++;
        }
        if (!shownThumb || n >= 3) { shownThumb = px; return true; }
        return false;
      };
      const starts = [];
      {
        const first = open();
        for await (const sample of new mb.VideoSampleSink(await first.getPrimaryVideoTrack()).samples()) {
          if (changed(sample)) starts.push(sample.timestamp);
          window.__standInProgress(Math.min(0.3, sample.timestamp / end * 0.3));
          sample.close();
        }
      }
      if (!starts.length) return {error: 'the video has no frames'};
      const runs = starts.map((s, i) => ({s, e: i + 1 < starts.length ? starts[i + 1] : end}));
      for (const r of runs) r.n = r.e - r.s;
      const STILL = 0.3;
      const runAt = t => { let lo = 0, hi = runs.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (runs[m].s <= t) lo = m; else hi = m - 1; } return lo; };
      const longestIn = (from, to, skipEnds) => {
        let best = -1;
        for (let i = 0; i < runs.length; i++) {
          const r = runs[i];
          if (r.s < (from ?? -1) || r.s >= (to ?? Infinity)) continue;
          if (skipEnds && (i === 0 || i === runs.length - 1)) continue;
          if (best < 0 || r.e - r.s > runs[best].e - runs[best].s) best = i;
        }
        return best;
      };
      // Holds `seconds` longer at the moment the screen is stillest between `from` and `to`, or else just
      // before `to` (the next step).
      const hold = (from, to, seconds) => {
        let i = longestIn(from, to, false);
        if (i < 0 || runs[i].e - runs[i].s < STILL) i = runAt(Math.max(0, (to ?? end) - 0.05));
        runs[i].n += seconds;
      };

      // 2. The new timing.
      if (retime) {
        const set = (i, seconds) => { const r = runs[i]; r.n = r.e - r.s >= STILL ? seconds : r.e - r.s + seconds; };
        for (const w of work.waits) {
          const i = longestIn(w.from, w.to, true);
          if (i >= 0 && runs[i].e - runs[i].s >= STILL) runs[i].n = w.ms / 1000;
          else hold(w.from, w.to, w.ms / 1000);
        }
        set(0, leadIn);
        // The ending: from the last still moment after the last step (a frame or two may change after it,
        // such as a focus ring fading), the video lasts `tail`.
        if (runs.length > 1) {
          let i = runs.length - 1;
          for (let k = runs.length - 1; k > 0 && runs[k].s >= (work.last ?? 0); k--) if (runs[k].e - runs[k].s >= STILL) { i = k; break; }
          const rest = runs.slice(i + 1).reduce((sum, r) => sum + r.n, 0);
          if (i < runs.length - 1) runs[i].n = Math.max(1 / 30, tail - rest); else set(i, tail);
        }
      }
      const layout = () => { let o = 0; for (const r of runs) { r.o = o; o += r.n; } return o; };
      const out = t => {
        if (t == null) return null;
        const r = runs[runAt(t)], length = r.e - r.s;
        return r.o + (length > 0 ? Math.min(1, Math.max(0, (t - r.s) / length)) * r.n : 0);
      };
      // Time to read a caption before what it describes happens.
      const reading = text => Math.min(5, Math.max(2, 1.2 + text.length / 15));
      let total = layout();
      if (retime) {
        for (const c of work.captions) {
          if (!c.text) continue;
          const available = (out(c.to) ?? total) - (c.from == null ? 0 : out(c.from) + 0.3);
          if (available < reading(c.text)) { hold(c.from, c.to, reading(c.text) - available); total = layout(); }
        }
      }
      // When each caption is on screen, in the finished video's seconds.
      const shownCaptions = [], FADE = 0.3;
      for (const c of work.captions) {
        // As when re-recording: a caption appears just after the step before it, and is taken away a moment
        // after that step (but before the next one).
        const from = c.from == null ? 0 : out(c.from) + 0.3, to = out(c.to) ?? total;
        const prev = shownCaptions.at(-1);
        let at = c.text ? from : Math.max(from, Math.min(from + 0.7, to - 0.3));
        // Nothing recorded between this caption and the one before (only a wait, say): the one before
        // stayed up until it had been read, as it did when re-recording.
        if (prev && prev.start >= from - 0.05) at = Math.max(at, Math.min(prev.start + reading(prev.text), to - 0.3));
        if (prev && prev.end > at) prev.end = Math.max(prev.start, at);
        if (!c.text) continue;
        let gone = Infinity;
        if (c.hide) {
          const next = (out(c.hide.next) ?? total) - 0.3;
          gone = c.hide.done == null ? next : Math.min(out(c.hide.done) + 1, next);
          gone = Math.max(at + FADE * 2, gone);
        }
        shownCaptions.push({text: c.text, start: Math.max(0, at), end: gone});
      }
      const captionAt = t => {
        for (const c of shownCaptions) {
          if (t < c.start || t >= c.end) continue;
          const a = Math.min(1, (t - c.start) / FADE, c.end === Infinity ? 1 : (c.end - t) / FADE);
          return {text: c.text, a: Math.max(0, a)};
        }
        return null;
      };
      // Moments where a caption is fading: held frames are repeated there so the fade is smooth.
      const fades = shownCaptions.flatMap(c => [[c.start, c.start + FADE], ...(c.end === Infinity ? [] : [[c.end - FADE, c.end]])]);

      // 3. Drawing: the caption looks like the one shown when a plan is re-recorded.
      const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d');
      const px = Math.round(height / 1080 * captionSize);
      const font = `600 ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      const lines = text => {
        ctx.font = font;
        const max = width * 0.78 - px * 2.2, out = [];
        for (const paragraph of text.split('\n')) {
          let line = '';
          for (const word of paragraph.split(/\s+/).filter(Boolean)) {
            const next = line ? `${line} ${word}` : word;
            if (line && ctx.measureText(next).width > max) { out.push(line); line = word; } else line = next;
          }
          out.push(line);
        }
        return out;
      };
      const drawCaption = ({text, a}) => {
        const rows = lines(text);
        const lineHeight = px * 1.35, w = Math.min(width * 0.78, Math.max(...rows.map(r => ctx.measureText(r).width)) + px * 2.2);
        const h = rows.length * lineHeight + px * 1.1;
        const x = (width - w) / 2, y = height * 0.94 - h + (1 - a) * 12 * height / 1080;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 30 * height / 1080; ctx.shadowOffsetY = 10 * height / 1080;
        ctx.fillStyle = 'rgba(15,17,26,.88)';
        ctx.beginPath(); ctx.roundRect(x, y, w, h, px * 0.6); ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        rows.forEach((r, i) => ctx.fillText(r, width / 2, y + px * 0.55 + lineHeight * (i + 0.5)));
        ctx.restore();
      };
      const frame = (sample, timestamp, duration) => {
        const caption = captionAt(timestamp);
        sample.draw(ctx, 0, 0, width, height);
        if (caption && caption.a > 0) drawCaption(caption);
        return new mb.VideoSample(canvas, {timestamp, duration});
      };

      // 4. The new video.
      const bitrate = Math.round(Math.min(20e6, Math.max(4e6, width * height * fps * 0.07)));
      const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
      const level = [[30, 40500, 1620], [31, 108000, 3600], [32, 216000, 5120], [40, 245760, 8192], [42, 522240, 8704],
        [50, 589824, 22080], [51, 983040, 36864], [52, 2073600, 36864]].find(([, rate, size]) => mbs <= size && mbs * fps <= rate)?.[0] ?? 52;
      const codec = `avc1.6400${level.toString(16).padStart(2, '0')}`;
      const supported = await VideoEncoder.isConfigSupported({codec, width, height, bitrate, framerate: fps}).catch(() => ({}));
      if (!supported.supported) return {error: 'this Chrome cannot encode H.264 video'};
      if (audio && !(await mb.canEncodeAudio('aac'))) return {error: 'this Chrome cannot convert the recorded sound'};
      const target = new mb.StreamTarget(new WritableStream({
        async write(chunk) {
          const response = await fetch(`/write?at=${chunk.position}`, {method: 'POST', body: chunk.data});
          if (!response.ok) throw new Error('could not save the captioned video');
        },
      }), {chunked: true, chunkSize: PIECE});
      const output = new mb.Output({format: new mb.Mp4OutputFormat({fastStart: false}), target});
      const videoOut = new mb.VideoSampleSource({codec: 'avc', fullCodecString: codec, bitrate, keyFrameInterval: 2,
        onEncoderConfig: config => { config.framerate = fps; }});
      output.addVideoTrack(videoOut);
      const audioOut = audio && new mb.AudioSampleSource({codec: 'aac', bitrate: 160e3});
      if (audioOut) output.addAudioTrack(audioOut);
      await output.start();
      const copyVideo = async () => {
        let run = -1, shown = 0;
        for await (const sample of new mb.VideoSampleSink(video).samples()) {
          const t = sample.timestamp;
          if (t / end - shown >= 0.01) { shown = t / end; window.__standInProgress(0.3 + Math.min(0.69, shown * 0.7)); }
          const i = runAt(t), r = runs[i], length = r.e - r.s;
          if (Math.abs(r.n - length) < 1e-6) {
            // Kept as it was, apart from the caption.
            const at = r.o + (t - r.s);
            const next = frame(sample, at, Math.max(1 / 600, sample.duration || 1 / fps));
            await videoOut.add(next); next.close(); sample.close();
            continue;
          }
          if (i === run) { sample.close(); continue; }
          run = i;
          // Held longer or shorter: this frame stays up for the whole new length, repeated while a caption fades.
          const cuts = [r.o, r.o + r.n];
          for (const [a, b] of fades) {
            if (b <= r.o || a >= r.o + r.n) continue;
            for (let x = Math.max(a, r.o); x < Math.min(b, r.o + r.n); x += 1 / 30) cuts.push(x);
            cuts.push(Math.min(b, r.o + r.n));
          }
          const points = [...new Set(cuts.map(x => Math.round(x * 1e6) / 1e6))].sort((a, b) => a - b);
          for (let k = 0; k + 1 < points.length; k++) {
            if (points[k + 1] - points[k] < 1e-4) continue;
            const next = frame(sample, points[k], points[k + 1] - points[k]);
            await videoOut.add(next); next.close();
          }
          sample.close();
        }
        videoOut.close();
      };
      const copyAudio = async () => {
        for await (const sample of new mb.AudioSampleSink(audio).samples()) { await audioOut.add(sample); sample.close(); }
        audioOut.close();
      };
      await Promise.all([copyVideo(), audioOut && copyAudio()]);
      await output.finalize();
      window.__standInProgress(1);
      return {ok: true, before: end, after: total, retimed: retime, captions: shownCaptions.length,
        runs: runs.filter(r => r.e - r.s >= 0.2 || Math.abs(r.n - (r.e - r.s)) > 1e-6).map(r => [r.s, r.e, r.n].map(x => Math.round(x * 100) / 100)), shownCaptions};
    }, {size, work, leadIn: plan.leadInMs / 1000, tail: plan.tailMs / 1000, captionSize: plan.captionSize ?? 34});
    if (tty) process.stderr.write('\n');
    if (!result.ok || !written) throw new UserError(`Couldn't add captions to the video: ${result.error ?? 'the result was empty'}.`);
    await output.close(); output = null;
    await rename(temporary, outFile);
    return result;
  } catch (error) {
    if (tty) process.stderr.write('\n');
    if (error instanceof UserError) throw error;
    throw new UserError(`Couldn't add captions to the video: ${stalled ? `it stopped making progress for ${STALL_MS / 1000} seconds` : explainError(error)}.`);
  } finally {
    clearInterval(watchdog);
    await browser?.close().catch(() => {});
    await input?.close().catch(() => {});
    if (output) { await output.close().catch(() => {}); await rm(temporary, {force: true}).catch(() => {}); }
  }
}

// Settings that change how a re-recording moves through the site; a recording already has its own.
const EFFECTS_ONLY = ['pace', 'pauseAfter', 'cursor', 'cursorColor', 'cursorSize', 'clickEffect', 'accent', 'zoom'];
async function captionsMain(planArg, options) {
  const planPath = resolve(planArg);
  let raw;
  try { raw = JSON.parse(await readFile(planPath, 'utf8')); } catch (error) {
    throw new UserError(error.code === 'ENOENT' ? `There is no plan at ${planPath}.`
      : `Couldn't read the plan ${shown(planPath)}: ${error.message}`);
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.steps)) throw new UserError('The plan must contain an array of steps.');
  if (!inHome(planPath))
    throw new UserError(`There is no recording to add captions to for ${shown(planPath)}. Captions can be added to demos` +
      ' recorded with Stand-in, in the stand-in folder. For this plan, re-record it with effects instead; its captions are included.');
  return captionsInPlace(planPath, raw, normalisePlan({url: 'about:blank', ...raw}), options);
}

// Adds the plan's captions (and pauses) to the demo's one video, from its footage; with no captions in the
// plan, the video goes back to the footage as it is (that's how captions are taken off).
async function captionsInPlace(planPath, raw, plan, options) {
  const folder = dirname(planPath), footage = join(folder, FOOTAGE);
  if (!existsSync(footage) || !existsSync(join(folder, TIMELINE)))
    throw new UserError(`There is no recording to add captions to for ${shown(planPath)}. Re-record it with effects instead;` +
      ' its captions are included.');
  const timeline = readTimeline(JSON.parse(await readFile(join(folder, TIMELINE), 'utf8')));
  const captions = hasCaptions(plan), draw = captions || (timeline.source !== 're-recording' && setsTiming(raw));
  const shownVideo = videoFile(planPath, raw.title);
  markMaking(shownVideo);
  try {
    const {chromium} = await loadDeps();
    const chromePath = await findChrome(options.chrome ?? plan.chrome);
    log(captions ? `Adding captions to ${shown(shownVideo)} from ${shown(planPath)}`
      : draw ? `Updating the start and end of ${shown(shownVideo)} from ${shown(planPath)}`
      : `The plan has no captions; taking them off ${shown(shownVideo)}.`);
    status('captions', {percent: 0});
    const {video, result} = await updateVideo({chromium, chromePath, planPath, plan, title: raw.title, captions, draw,
      retime: timeline.source !== 're-recording'});
    if (result) {
      if (!result.work.matched && plan.steps.length)
        log("None of the plan's steps match the recording, so captions go at the start and end. Re-record it with effects if it was rewritten.");
      if (!result.retimed && timeline.source !== 're-recording') log('The video has sound, so only captions were added; pauses keep their recorded length.');
      const extras = Object.entries(result.work.unmatched).map(([action, n]) => n > 1 ? `${action} ×${n}` : action);
      if (extras.length) log(`Not in the recording, so these steps only happen when you re-record with effects: ${extras.join(', ')}.`);
    }
    const effectsOnly = EFFECTS_ONLY.filter(k => raw[k] !== undefined || (k === 'pauseAfter' && raw.steps.some(s => s?.pauseAfter != null)));
    if (effectsOnly.length) log(`These settings only apply when you re-record with effects: ${effectsOnly.join(', ')}.`);
    log(`Your video is updated: ${video}${result ? ` (${clock(result.after)})` : ''}`);
    const notes = giveNotes(editorNotes({plan: raw, steps: timeline.steps, source: timeline.source, seconds: result?.after}));
    doneMaking(shownVideo);
    await writeResult({ok: true, video, plan: planPath, ...(notes.length ? {notes} : {})});
  } finally { doneMaking(shownVideo); }
}

// stand-in rename <plan> "<name>": names the demo, and its video after it (example.net-product-tour.mp4).
async function renameMain(planArg, title) {
  const planPath = resolve(planArg);
  let text;
  try { text = await readFile(planPath, 'utf8'); } catch (error) {
    throw new UserError(error.code === 'ENOENT' ? `There is no plan at ${planPath}.` : `Couldn't read the plan ${shown(planPath)}: ${error.message}`);
  }
  if (!inHome(planPath)) throw new UserError('Only demos in the stand-in folder can be named.');
  const raw = JSON.parse(text);
  const name = String(title ?? '').trim();
  if (name && !slug(name)) throw new UserError('Use letters or numbers in the name.');
  const state = await readVideoState(dirname(planPath));
  const before = [state.file ? join(dirname(planPath), basename(state.file)) : join(dirname(planPath), `${demoName(planPath)}.mp4`)]
    .filter(existsSync);
  const next = {};
  // The name goes first in the plan, after $schema.
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'title') continue;
    next[key] = value;
    if (key === '$schema' && name) next.title = name;
  }
  const plan = name && !('title' in next) ? {title: name, ...next} : next;
  await writeFile(planPath, JSON.stringify(plan, null, 2) + '\n');
  const video = videoFile(planPath, name);
  if (before[0] && before[0] !== video) await rename(before[0], video);
  if (before[0]) await writeVideoState(dirname(planPath), {...await readVideoState(dirname(planPath)), file: basename(video)});
  log(name ? `Named the demo "${name}". Its video is ${video}` : `Took the name off the demo. Its video is ${video}`);
  await writeResult({ok: true, video, plan: planPath});
}

// After a recording or a re-recording in stand-in/: the footage is finished and kept (hidden), with its
// timeline, and the demo's one video is made from it with the plan's captions.
async function finishSingle({chromium, chromePath, saved, convert}) {
  const folder = dirname(saved.plan), {single} = saved;
  const rerecorded = !saved.timeline;
  // Stopped while the video is being made: a re-recording leaves the video as it was; a new demo keeps
  // its recording as its video.
  if (rerecorded) interruption.unchanged = single.video; else interruption.keepAs = single.video;
  const {note, cuts, seconds: footageSeconds} = await finishVideo({chromium, chromePath, file: saved.video, convert, trim: saved.trim});
  const footage = join(folder, FOOTAGE);
  if (saved.video !== footage) await rename(saved.video, footage);
  const timeline = saved.timeline ?? saved.moments;
  if (timeline && existsSync(saved.plan))
    await saveTimeline(saved.plan, footage, timeline, cuts, rerecorded ? 're-recording' : 'recording')
      .catch(error => log(`Couldn't save the timeline for adding captions: ${error.message}`));
  await rm(join(folder, ATTEMPT), {force: true}).catch(() => {});
  const raw = existsSync(saved.plan) ? JSON.parse(await readFile(saved.plan, 'utf8')) : null;
  const plan = raw ? normalisePlan({url: 'about:blank', ...raw}) : null;
  const captions = !!plan && hasCaptions(plan) && existsSync(join(folder, TIMELINE));
  // A demo set up with its own lead-in or tail (in the Settings panel, say) gets them straight away.
  const draw = captions || (!!plan && !rerecorded && setsTiming(raw) && existsSync(join(folder, TIMELINE)));
  if (draw) status('captions', {percent: 0});
  let video, drawn = null;
  try {
    ({video, result: drawn} = await updateVideo({chromium, chromePath, planPath: saved.plan, plan, title: single.title, captions, draw, retime: !rerecorded}));
  } catch (error) {
    // The footage is safe; the captions can be added again.
    log(`Couldn't add the captions: ${error.message}. Try Add Captions again.`);
    ({video} = await updateVideo({chromium, chromePath, planPath: saved.plan, plan, title: single.title, captions: false}));
  }
  if (!rerecorded && existsSync(saved.plan)) log(`Plan: ${resolve(saved.plan)}`);
  log(`${rerecorded ? 'Your video is updated' : 'Your video is ready'}: ${video}${drawn ? ` (${clock(drawn.after)})` : note}`);
  let notes = [];
  try {
    const recorded = existsSync(join(folder, TIMELINE)) ? readTimeline(JSON.parse(await readFile(join(folder, TIMELINE), 'utf8'))) : null;
    notes = giveNotes(editorNotes({plan: raw, steps: recorded?.steps, source: recorded?.source, seconds: drawn?.after ?? footageSeconds}));
  } catch {}
  doneMaking(single.video, video);
  await writeResult({ok: true, video, plan: saved.plan, ...(notes.length ? {notes} : {})});
}

async function quickMain() {
  const {values: options, positionals} = parseArgs({allowPositionals: true, options: {
    help: {type: 'boolean', short: 'h'}, chrome: {type: 'string'}, output: {type: 'string'},
    rehearse: {type: 'boolean'}, headless: {type: 'boolean'}, 'confirm-signed-in': {type: 'boolean'},
    av1: {type: 'boolean'}, debug: {type: 'boolean'}, demo: {type: 'string'},
  }});
  if (options.debug) process.env.STAND_IN_DEBUG = '1';
  if (options.help || !positionals.length) {
    console.log(`Usage:
  stand-in <website>                          Record a demo: its video, and a plan you can edit
  stand-in captions <plan.json>               Update the demo's video with the plan's captions and pauses
  stand-in effects <plan.json> [--rehearse]   Re-record the demo with the plan's effects, and update its video
                                              (--rehearse: try it without recording)
  stand-in rename <plan.json> "<name>"        Name the demo, and its video (example.net-product-tour.mp4)

Each demo has one video, in stand-in/<site>-<date>-<time>/. Adding captions or re-recording updates it.
A new demo starts with the settings of the newest one, or those in stand-in/.next-demo.json if changed
since (the Settings panel in VS Code writes it).

Options:
  --demo NAME            Record into the demo being planned in stand-in/NAME/ (it has a script, nothing recorded yet)
  --output VIDEO.mp4     Save the video to this new file instead (captions can't be added to it later)
  --av1                  Keep Chrome's original AV1 video instead of converting it to H.264
  --confirm-signed-in    Re-record without asking first (the plan can act as you on signed-in sites)
  --headless             Re-record without showing Chrome (for scripts, or to keep working meanwhile)
  --chrome PATH          Use this Chrome (version ${MIN_CHROME} or newer)
  --debug                Show technical details when something goes wrong

Press Shift twice, quickly, in the page to start and stop recording, or press Enter in the terminal.`);
    return;
  }
  requireSupportedNode(process.versions.node);
  // The VS Code extension names the folder to save into here, because VS Code can't always start the
  // recorder in that folder.
  const folder = process.env.STAND_IN_FOLDER;
  if (folder) {
    try { process.chdir(folder); } catch (error) {
      throw new UserError(error.code === 'ENOENT' ? `The folder for your videos doesn't exist: ${folder}`
        : `Stand-in can't use the folder for your videos, ${folder}: ${error.message}`);
    }
  }
  if (positionals[0] === 'captions') {
    if (positionals.length !== 2) throw new UserError('Use stand-in captions <plan.json>.');
    return captionsMain(positionals[1], options);
  }
  if (positionals[0] === 'rename') {
    if (positionals.length !== 3) throw new UserError('Use stand-in rename <plan.json> "<name>" (an empty name takes the name off).');
    return renameMain(positionals[1], positionals[2]);
  }
  const rerecord = positionals[0] === 'effects';
  if ((rerecord && positionals.length !== 2) || (!rerecord && positionals.length !== 1))
    throw new UserError('Use stand-in <website URL>, stand-in captions <plan.json>, stand-in effects <plan.json> or stand-in rename <plan.json> "<name>".');
  if (!rerecord && (options.rehearse || options.headless))
    throw new UserError('Live recording requires visible Chrome; --rehearse is only for re-recording with effects.');
  if (options.rehearse && options.output)
    throw new UserError('--output cannot be used with --rehearse.');

  // One video per demo (in stand-in/): the recording goes into the hidden footage, and the video is made from it.
  // A plan outside stand-in/, or --output: the video goes to `direct` once the re-recording has worked.
  let plan, planPath, videoPath, single = null, direct = null, defaults = {};
  if (rerecord) {
    planPath = resolve(positionals[1]);
    let raw;
    try { raw = JSON.parse(await readFile(planPath, 'utf8')); } catch (error) {
      throw new UserError(error.code === 'ENOENT' ? `There is no plan at ${planPath}.`
        : `Couldn't read the plan ${shown(planPath)}: ${error.message}`);
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new UserError('The plan must be a JSON object.');
    const supported = new Set(['$schema', 'title', 'description', 'notes', 'url', 'steps', 'viewport', 'zoom', 'fps', 'audio',
      'pace', 'cursor', 'accent', 'cursorColor', 'cursorSize', 'clickEffect', 'captionSize', 'pauseAfter', 'constantFrameRate',
      'profileDir', 'signedIn', 'leadInMs', 'tailMs', 'timeout', 'chrome', 'overlay']);
    const unsupported = Object.keys(raw).filter(key => !supported.has(key));
    if (unsupported.length)
      throw new UserError(`Unsupported plan fields: ${unsupported.join(', ')}. Older profile, setup, masking and private workflows were removed; existing files are unchanged.`);
    if (typeof raw.url !== 'string' || !Array.isArray(raw.steps))
      throw new UserError('The plan must contain a URL and an array of steps.');
    plan = normalisePlan(await loadPlan(planPath));
    if (plan.steps.some(s => [s.text, s.value, s.label].some(v => typeof v === 'string' && v.startsWith('SET-ME:'))))
      throw new UserError('The plan contains uncaptured password input. Review it and replace SET-ME before re-recording.');
    await confirmSignedInRerecording(plan, await readFile(planPath, 'utf8'), options['confirm-signed-in'], planPath);
    if (plan.profileDir && !existsSync(plan.profileDir))
      throw new UserError(`The browser session ${plan.profileDir} is missing; record a new demo or update the plan.`);
    if (!options.output && inHome(planPath)) {
      const title = JSON.parse(await readFile(planPath, 'utf8')).title;
      single = {title, video: videoFile(planPath, title)};
      videoPath = join(dirname(planPath), '.footage-new.mp4');
    } else {
      direct = options.output ? resolve(options.output) : resolve(HOME, demoName(planPath), `${demoName(planPath)}.mp4`);
      if (!/\.mp4$/i.test(direct)) throw new UserError('Video output must end in .mp4.');
      if (options.output && existsSync(direct)) throw new UserError(`Video already exists: ${direct}. Choose a new output path.`);
      videoPath = join(dirname(direct), `.${basename(direct, '.mp4')}.recording.mp4`);
    }
    if (!options.rehearse) await rm(videoPath, {force: true});
  } else {
    let url;
    // "wikipedia.org" is what people type; add the https:// for them.
    const typed = /^[a-z][a-z0-9+.-]*:\/\//i.test(positionals[0]) ? positionals[0]
      : `${/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(positionals[0]) ? 'http' : 'https'}://${positionals[0]}`;
    try { url = new URL(typed); } catch { throw new UserError('Enter a website address, such as https://example.com.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname)
      throw new UserError('Enter an http or https website address without a user name or password in it.');
    if (typed !== positionals[0] && !url.hostname.includes('.') && url.hostname !== 'localhost')
      throw new UserError(`"${positionals[0]}" isn't a complete website address. Enter one such as example.com.`);
    const name = options.demo != null ? plannedDemo(options.demo) : freeName(`${siteName(url)}-${localStamp()}`, n => resolve(HOME, n));
    planPath = resolve(HOME, name, `${name}-plan.json`);
    if (options.output) videoPath = resolve(options.output);
    else {
      single = {video: resolve(HOME, name, `${name}.mp4`)};
      videoPath = resolve(HOME, name, FOOTAGE);
    }
    // The settings for the next demo (see nextDemoSettings), read before this demo's folder exists.
    defaults = await nextDemoSettings();
    plan = normalisePlan({...defaults, url: url.href, profileDir: resolve(HOME, '.sessions', 'stand-in')});
  }
  if (!/\.mp4$/i.test(videoPath)) throw new UserError('Video output must end in .mp4.');
  if (!options.rehearse && existsSync(videoPath)) throw new UserError(`Video already exists: ${videoPath}. Choose a new output path.`);

  const {chromium} = await loadDeps();
  const chromePath = await findChrome(options.chrome ?? plan.chrome);
  const {width: W, height: H} = plan.viewport;
  const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  // Stand-in handles Ctrl+C itself (to save the video first); Playwright would otherwise close Chrome and exit.
  const launch = {executablePath: chromePath, headless: !!options.headless,
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    viewport: {width: W, height: H}, deviceScaleFactor: 1,
    args: [`--window-size=${W},${H}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
    proxy: proxy ? {server: proxy, bypass: process.env.NO_PROXY ?? process.env.no_proxy} : undefined};
  const convert = !options.av1;
  let browser, ctx, saved, failure;
  listenForInterruptions(async () => {
    if (browser) await browser.close().catch(() => {});
    else if (ctx) await ctx.close().catch(() => {});
  });
  status('opening');
  try {
    if (plan.profileDir) {
      ctx = await chromium.launchPersistentContext(plan.profileDir, launch).catch(error => {
        if (/ProcessSingleton|profile.*in use|user data directory is already in use/i.test(error.message))
          throw new UserError('Another Stand-in Chrome window is still open with the same browser session. Close it and try again.');
        throw error;
      });
    } else {
      browser = await chromium.launch(launch);
      ctx = await browser.newContext({viewport: launch.viewport, deviceScaleFactor: 1});
    }
    const page = ctx.pages()[0] ?? await ctx.newPage();
    if (!rerecord) {
      const bounds = await page.evaluate(() => ({width: outerWidth, height: outerHeight}));
      if (bounds.width > 200 && bounds.height > 200) {
        const scale = Math.min(1, (bounds.width - 48) / W, (bounds.height - 128) / H);
        if (scale < 1) {
          // Even sizes: video encoders need them.
          plan.viewport = {width: Math.round(W * scale / 2) * 2, height: Math.round(H * scale / 2) * 2};
          await page.setViewportSize(plan.viewport);
        }
      }
    }
    await ctx.addInitScript(listenersInit);
    await ctx.addInitScript(keepEvalInit);
    await ctx.addInitScript(overlayInit, plan.overlay);
    await ctx.addInitScript(oneTabInit);
    // Zoom enlarges the page in the recording and in re-recordings alike.
    if (plan.zoom && plan.zoom !== 1)
      await ctx.addInitScript(z => { const set = () => { if (document.documentElement) document.documentElement.style.zoom = z; };
        set(); document.addEventListener('DOMContentLoaded', set); }, String(plan.zoom));
    if (!rerecord) {
      const capture = await liveCapture({ctx, page, plan, planPath, profileDir: plan.profileDir, settings: defaults});
      const {done, toggle, interrupt, state} = await liveRecording({ctx, page, plan, videoPath, shownAs: single?.video, capture});
      keepInOneTab(ctx, page, {active: () => state() === 'recording'});
      page.on('dialog', d => log(`Browser ${d.type()} dialog: respond in Chrome.`));
      status('loading', {site: siteName(new URL(plan.url))});
      try {
        await page.goto(plan.url, {waitUntil: 'domcontentloaded', timeout: 45000});
      } catch (error) {
        // A slow site isn't a reason to give up: the page keeps loading while you get ready.
        if (error.name !== 'TimeoutError') throw new UserError(explainNavigation(error, plan.url));
        log('The page is taking a long time to load. Start recording when it is ready.');
      }
      // Chrome opens with the address bar focused, where the shortcut can't be seen. Focus the page.
      await page.bringToFront().catch(() => {});
      await page.evaluate(() => { window.focus(); document.activeElement?.blur?.(); }).catch(() => {});
      const terminal = terminalControl({page, toggle, interrupt});
      log(`Ready. Press Shift twice, quickly, in the page to start recording${process.stdin.isTTY ? ' (or press Enter here)' : ''}.`);
      status('ready');
      log(`The video will be saved in ${dirname(resolve(single?.video ?? videoPath))}`);
      log('Everything in this tab is recorded; the video, plan and .sessions folder can contain private information.');
      let result;
      try { result = await done; } finally { terminal.close(); }
      saved = {video: videoPath, plan: planPath, cutShort: result?.cutShort, trim: true, timeline: result?.timeline, single};
      return;
    }
    page.on('dialog', d => { log(`Accepting browser ${d.type()} dialog while re-recording.`); d.accept().catch(e => log(`Dialog failed: ${e.message}`)); });
    keepInOneTab(ctx, page, {active: () => !page.isClosed()});
    if (options.headless) await soundLikeChrome(page);
    else await ignoreThePerson(page);
    log(`${options.rehearse ? 'Rehearsing' : 'Re-recording'} ${shown(planPath)} on ${plan.url}`);
    if (!options.headless) log('Chrome ignores your mouse and keyboard until it is done, so only the demo is recorded.');
    if (!options.rehearse) log(single ? `The demo's video will be updated once the re-recording has worked: ${single.video}`
      : `The video will be saved in ${dirname(resolve(videoPath))}`);
    status('loading', {site: siteName(new URL(plan.url))});
    try {
      await page.goto(plan.url, {waitUntil: 'load', timeout: 45000});
    } catch (error) {
      if (error.name !== 'TimeoutError') throw new UserError(explainNavigation(error, plan.url));
      log('The page is slow to finish loading; continuing anyway. (A slow connection makes re-recordings less reliable.)');
    }
    // A crashed tab never answers again, and Ctrl+C means "stop here": either way, stop waiting and keep the video.
    let stopRerecording, tabCrashed = false;
    const crash = new Promise((_, reject) => { stopRerecording = reject; });
    crash.catch(() => {});
    page.once('crash', () => { tabCrashed = true; stopRerecording(new UserError(CRASHED)); });
    interruption.handler = why => stopRerecording(new UserError(why));
    const stopListening = () => { interruption.handler = null; };
    const actor = new Actor(page, plan);
    await actor.settle();
    let recording;
    if (!options.rehearse) {
      await page.mouse.move(actor.mouse.x, actor.mouse.y);
      markMaking(single?.video ?? direct);
      recording = await recordToFile(page, {file: videoPath, frameRate: plan.fps, maxWidth: W, maxHeight: H, audio: !!plan.audio});
      await page.waitForTimeout(plan.leadInMs);
    }
    const total = plan.steps.length, width = String(total).length;
    const moments = [];
    try {
      const ends = captionEnds(plan.steps);
      let captionEnd = null;
      // Captions are read while their action plays, as in a narrated demo: a caption gets a moment to be
      // noticed before its action starts, and stays until it has been up long enough to read.
      let reading = null;
      const readingMs = text => Math.min(5000, Math.max(2000, 1200 + text.length * 1000 / 15));
      const CAPTION_LEAD_MS = 900;
      const finishReading = async () => {
        const left = reading ? reading.ms - (Date.now() - reading.at) : 0;
        reading = null;
        if (left > 0 && recording) await actor.wait(left);
      };
      for (const [index, step] of plan.steps.entries()) {
        if (step.action === 'caption') captionEnd = ends.get(index) ?? null;
        const what = describeStep(step);
        log(`${String(index + 1).padStart(width)}/${total}  ${what}`);
        status(options.rehearse ? 'rehearsing' : 're-recording', {step: index + 1, steps: total, what});
        const timeout = step.timeout ?? plan.timeout;
        try {
          await Promise.race([crash, (async () => {
            if (step.action === 'caption') await finishReading(); // the caption before it, still on screen
            const began = Date.now();
            if (step.action === 'caption' && step.text) reading = {at: began, ms: readingMs(step.text)};
            if (single && recording && step.action === 'caption') {
              // Drawn afterwards, so they can be changed without re-recording.
              if (step.text) await actor.wait(CAPTION_LEAD_MS);
              return;
            }
            let moment = null;
            if (recording && !UNTIMED.has(step.action))
              moments.push(moment = {at: (began - recording.startedAt) / 1000, action: step.action, ...(step.target ? {target: step.target} : {})});
            try { await actor.run(step, timeout); } catch (error) {
              // The page went on to a new one partway through (a search that loads its results late, say).
              // A step that only looks or moves can simply run again on the new page.
              if (!/context was destroyed|because of a navigation|frame (was|got) detached/i.test(error?.message ?? '') ||
                !['scroll', 'hover', 'move', 'highlight', 'caption', 'wait', 'waitFor', 'waitForStable'].includes(step.action)) throw error;
              await page.waitForLoadState('load', {timeout: 15000}).catch(() => {});
              await actor.run(step, timeout);
            }
            if (step.action === 'waitForStable' && step.around && step.requireChange !== false && actor.lastWait?.warning)
              throw new AssistantResponseError(actor.lastWait.warning);
            await actor.settle(began);
            // The caption's action is done: it stays until it has been read.
            if (index === captionEnd) await finishReading();
            // When it was done (a new page loaded, a scroll finished), so a caption after it appears then.
            if (moment) moment.done = (Date.now() - recording.startedAt) / 1000;
            await actor.wait(step.action === 'caption' && step.text ? CAPTION_LEAD_MS
              : step.pauseAfter ?? plan.pauseAfter ?? actor.defaultPauseAfter(step));
            // The caption's action is done.
            if (index === captionEnd) { captionEnd = null; await actor.hideCaption(); }
          })()]);
        } catch (error) {
          if (error instanceof UserError && !step.optional) throw error; // crashed or stopped
          const why = explainError(error, {...step, timeout});
          if (step.optional) {
            if (moments.at(-1)?.action === step.action && moments.at(-1)?.target === step.target) moments.pop();
            log(`${' '.repeat(width * 2 + 3)}skipped (optional): ${why}`);
            if (index === captionEnd) { captionEnd = null; await finishReading(); await actor.hideCaption(); }
            continue;
          }
          const location = shown(planPath);
          // Something that didn't appear in time is most often the connection: pages load at its speed.
          const timedOut = error?.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(String(error?.message));
          throw new UserError(`Step ${index + 1} of ${total} failed: ${what}\n  ${why}\n` +
            (error instanceof AssistantResponseError ? '  The assistant may not have answered, or answered somewhere Stand-in was not watching.\n' :
              timedOut ? '  The page may have changed, or it loaded more slowly than when you recorded it. A slow internet\n' +
                '  connection or weak Wi-Fi makes things appear later: try again on a fast, steady connection.\n'
              : '  The page may have changed, or it was still loading.\n') +
            `  To fix it, edit step ${index + 1} in ${location}: change its "target", give it a longer "timeout",\n` +
            '  or add "optional": true to skip it when it is missing. Try it without recording: add --rehearse.');
        }
      }
      // The last caption is read before the tail starts.
      if (recording) await Promise.race([crash, finishReading()]);
      if (recording) await Promise.race([crash, page.waitForTimeout(plan.tailMs)]);
    } catch (error) {
      await sleep(300); // a crash is reported just after the error it causes
      failure = tabCrashed ? new UserError(CRASHED) : error;
    } finally { stopListening(); }
    if (recording) {
      status('saving');
      const video = await recording.stop({abandon: tabCrashed});
      const target = single?.video ?? direct;
      if (video.size && failure) {
        // The video stays as it was; what was recorded is kept, to see what went wrong.
        const attempt = join(dirname(target), ATTEMPT);
        await rename(videoPath, attempt);
        log(`${existsSync(target) ? 'Your video was not changed' : 'No video was made'}. What the re-recording got through: ${attempt}`);
        saved = {plan: planPath, attempt, target};
      } else if (video.size) saved = single ? {video: videoPath, plan: planPath, moments, single} : {video: videoPath, plan: planPath, direct};
      else if (!failure) throw new Error('Chrome returned an empty video.');
      else await rm(videoPath, {force: true}).catch(() => {});
    }
    if (options.rehearse && !failure) log('Rehearsal passed: every step worked.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    else if (ctx) await ctx.close().catch(() => {});
    // Chrome has closed; now make the video play everywhere and say where it is.
    if (saved?.attempt) {
      await finishVideo({chromium, chromePath, file: saved.attempt, convert, trim: false}).catch(() => {});
      await writeResult({ok: false, video: existsSync(saved.target) ? saved.target : undefined, plan: planPath, error: failure?.message});
    } else if (saved?.single && existsSync(saved.video)) {
      await finishSingle({chromium, chromePath, saved, convert});
    } else if (saved?.video && existsSync(saved.video)) {
      if (saved.direct) {
        if (existsSync(saved.direct)) interruption.unchanged = saved.direct; else interruption.keepAs = saved.direct;
      }
      const {note: length} = await finishVideo({chromium, chromePath, file: saved.video, convert, trim: saved.trim});
      const updated = saved.direct && existsSync(saved.direct);
      if (saved.direct) await rename(saved.video, saved.direct);
      const video = saved.direct ?? saved.video;
      // In full, so it can be found whatever folder the terminal is in.
      if (saved.trim && saved.plan && existsSync(saved.plan)) log(`Plan: ${resolve(saved.plan)}`);
      log(`${updated ? 'Your video is updated' : 'Your video is ready'}: ${resolve(video)}${length}`);
      doneMaking(video);
      await writeResult({ok: true, video, plan: saved.plan});
    }
    doneMaking(...making);
  }
  if (failure) throw failure;
}

export {Actor, captureInit, keepEvalInit, keepInOneTab, listenersInit, normalisePlan, oneTabInit, overlayInit, findChrome, keepWholeFragments,
  captionEnds, chromeName, editorNotes, liveCapture, standardChromePaths, liveRecording, makePlayable, matchTimeline, captionPlan, nextDemoSettings, readTimeline, recordToFile,
  requireSupportedNode, saveTimeline, StepBuilder, DEMO_SETTINGS};

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  // Exit as soon as the work is done: a safety timer left running (such as the one for a recording
  // that won't stop) mustn't keep the video waiting to open.
  quickMain().then(() => process.exit(process.exitCode ?? 0), async error => {
    if (error instanceof Cancelled) { log(error.message); process.exit(0); }
    await writeResult({ok: false, error: error.message, link: error.link});
    if (error instanceof UserError) die(error.message);
    // Something unexpected: keep the message short, with details on request.
    if (process.env.STAND_IN_DEBUG) die(error.stack ?? String(error));
    die(`${explainError(error)}\n  Run again with --debug for technical details.`);
  });
