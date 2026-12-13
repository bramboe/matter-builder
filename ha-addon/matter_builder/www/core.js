// All URLs are relative: Home Assistant serves the page under its ingress path
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
// Only when it changed: the page refreshes every few seconds, and open menus,
// a USB install's progress and checkboxes must survive that
function setHtml(el, html) {
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

function yamlEditor(text, oninput = '', height = '', original = text) {
  return `<mb-yaml-editor${height ? ` style="--yaml-height:${height}"` : ''}
    ${oninput ? `data-original="${esc(original)}"` : ''}><textarea class="yaml"
    aria-label="YAML" spellcheck="false" autocapitalize="off" autocomplete="off"
    ${oninput ? `oninput="${esc(oninput)}"` : 'readonly'}>
${esc(text)}</textarea></mb-yaml-editor>`;
}

let language = 'en';
try { if (localStorage.getItem('mb.language') === 'nl') language = 'nl'; } catch {}
document.documentElement.lang = language;
if (language === 'nl') Object.assign(TEXT, NL, {types: {...TEXT.types, ...NL.types}});
const labelText = value => language === 'nl' ? (NL_LABELS[value] || value) : value;
function t(key, ...args) { const v = TEXT[key]; return typeof v === 'function' ? v(...args) : v; }
function applyTexts() {
  $('#settingsBtn').setAttribute('aria-label', t('settings'));
  $('#settingsBtn').title = t('settings');
  $$('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
}

const ICON = {
  bed: 'M19 7h-8v7H3V5H1v15h2v-3h18v3h2v-9a4 4 0 0 0-4-4M7 13a3 3 0 0 0 3-3 3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3',
  chip: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2m1 3v10h10V7H7m3 3h4v4h-4v-4M8 1h2v2H8V1m3 0h2v2h-2V1m3 0h2v2h-2V1M8 21h2v2H8v-2m3 0h2v2h-2v-2m3 0h2v2h-2v-2M1 8h2v2H1V8m0 3h2v2H1v-2m0 3h2v2H1v-2m20-6h2v2h-2V8m0 3h2v2h-2v-2m0 3h2v2h-2v-2',
  wifi: 'M2 8.8a15.5 15.5 0 0 1 20 0l-1.5 1.8a13.2 13.2 0 0 0-17 0L2 8.8zm3.5 4a10 10 0 0 1 13 0l-1.5 1.8a7.7 7.7 0 0 0-10 0l-1.5-1.8zm3.5 4a4.7 4.7 0 0 1 6 0L12 20l-3-3.2z',
  bluetooth: 'M11 2h1l5.5 5.5L13 12l4.5 4.5L12 22h-1v-7.6l-4.3 4.3-1.4-1.4 5.3-5.3-5.3-5.3 1.4-1.4 4.3 4.3V2zm2 3.8v3.8l1.9-1.9L13 5.8zm0 8.6v3.8l1.9-1.9-1.9-1.9z',
  back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.42-1.41L7.83 13H20z',
  plus: 'M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z',
  share: 'M18,16.08C17.24,16.08 16.56,16.38 16.04,16.85L8.91,12.7C8.96,12.47 9,12.24 9,12C9,11.76 8.96,11.53 8.91,11.3L15.96,7.19C16.5,7.69 17.21,8 18,8A3,3 0 0,0 21,5A3,3 0 0,0 18,2A3,3 0 0,0 15,5C15,5.24 15.04,5.47 15.09,5.7L8.04,9.81C7.5,9.31 6.79,9 6,9A3,3 0 0,0 3,12A3,3 0 0,0 6,15C6.79,15 7.5,14.69 8.04,14.19L15.16,18.34C15.11,18.55 15.08,18.77 15.08,19C15.08,20.61 16.39,21.91 18,21.91C19.61,21.91 20.92,20.61 20.92,19A2.92,2.92 0 0,0 18,16.08Z',
  group: 'M3 3h8v8H3V3m2 2v4h4V5H5m8-2h8v8h-8V3m2 2v4h4V5h-4M3 13h8v8H3v-8m2 2v4h4v-4H5m8-2h8v8h-8v-8m2 2v4h4v-4h-4Z',
  close: 'M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z',
  dots: 'M12,16A2,2 0 0,1 14,18A2,2 0 0,1 12,20A2,2 0 0,1 10,18A2,2 0 0,1 12,16M12,10A2,2 0 0,1 14,12A2,2 0 0,1 12,14A2,2 0 0,1 10,12A2,2 0 0,1 12,10M12,4A2,2 0 0,1 14,6A2,2 0 0,1 12,8A2,2 0 0,1 10,6A2,2 0 0,1 12,4Z',
  download: 'M5,20H19V18H5M19,9H15V3H9V9H5L12,16L19,9Z',
  open: 'M14,3V5H17.59L7.76,14.83L9.17,16.24L19,6.41V10H21V3M19,19H5V5H12V3H5C3.89,3 3,3.9 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V12H19V19Z',
  link: 'M3.9,12C3.9,10.29 5.29,8.9 7,8.9H11V7H7A5,5 0 0,0 2,12A5,5 0 0,0 7,17H11V15.1H7C5.29,15.1 3.9,13.71 3.9,12M8,13H16V11H8V13M17,7H13V8.9H17C18.71,8.9 20.1,10.29 20.1,12C20.1,13.71 18.71,15.1 17,15.1H13V17H17A5,5 0 0,0 22,12A5,5 0 0,0 17,7Z',
  usb: 'M9 2h6v5h2v7a5 5 0 0 1-4 4.9V22h-2v-3.1A5 5 0 0 1 7 14V7h2V2m2 2v3h2V4h-2m-2 5v5a3 3 0 0 0 6 0V9H9Z',
  store: 'M4 4h16l1 5a3 3 0 0 1-2 2.83V20H5v-8.17A3 3 0 0 1 3 9l1-5m2 9v5h12v-5a3 3 0 0 1-2.5-1.2A3 3 0 0 1 12 13a3 3 0 0 1-3.5-1.2A3 3 0 0 1 6 13m-.4-7-.6 3a1 1 0 0 0 2 0l.4-3H5.6m3.8 0L9 9a1 1 0 0 0 2 0V6H9.4M13 6v3a1 1 0 0 0 2 0l-.4-3H13m3.6 0 .4 3a1 1 0 0 0 2 0l-.6-3h-1.8Z',
  help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16m0 3a3 3 0 0 0-3 3h2a1 1 0 1 1 1.6.8c-1 .7-1.6 1.3-1.6 2.7h2c0-.5.3-.7.8-1.1A3 3 0 0 0 12 7m-1 8h2v2h-2z',
  recipe: 'M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m8 1.5V8h4.5L14 3.5M7 12v2h10v-2H7m0 4v2h7v-2H7Z',
  sync: 'M12,18A6,6 0 0,1 6,12C6,11 6.25,10.03 6.7,9.2L5.24,7.74C4.46,8.97 4,10.43 4,12A8,8 0 0,0 12,20V23L16,19L12,15M12,4V1L8,5L12,9V6A6,6 0 0,1 18,12C18,13 17.75,13.97 17.3,14.8L18.76,16.26C19.54,15.03 20,13.57 20,12A8,8 0 0,0 12,4Z',
};
// Thread mark from Dashboard Icons (Apache-2.0, www/thread.LICENSE).
const THREAD_ICON = `<svg viewBox="0 0 165 165"><path d="M82.498,0C37.008,0,0,37.008,0,82.496c0,45.181,36.51,81.977,81.573,82.476V82.569l-27.002-0.002 c-8.023,0-14.554,6.53-14.554,14.561c0,8.023,6.531,14.551,14.554,14.551v17.98c-17.939,0-32.534-14.595-32.534-32.531 c0-17.944,14.595-32.543,32.534-32.543l27.002,0.004v-9.096c0-14.932,12.146-27.08,27.075-27.08 c14.932,0,27.082,12.148,27.082,27.08c0,14.931-12.15,27.08-27.082,27.08l-9.097-0.001v80.641 C136.889,155.333,165,122.14,165,82.496C165,37.008,127.99,0,82.498,0z"/><path d="M117.748,55.493c0-5.016-4.082-9.098-9.1-9.098c-5.015,0-9.097,4.082-9.097,9.098v9.097l9.097,0.001 C113.666,64.591,117.748,60.51,117.748,55.493z"/></svg>`;
const icon = n => n === 'thread' ? THREAD_ICON : `<svg viewBox="0 0 24 24"><path d="${ICON[n]}"/></svg>`;

let state = null, statuses = {}, shownTokens = {}, tab = 'devices', query = '', catalogQuery = '';
let specs = null, exampleTexts = {}, recipes = null;

// ---------------------------------------------------------------- soft loading
// A press answers at once: the button that started a request spins until the
// answer is in (also when the cards are drawn anew meanwhile: a button is
// known by its id, onclick or href), and a thin bar shows a longer wait.
// Background refreshes have no button and stay quiet.
let pressed = null, userWaits = 0, loadbarTimer = 0;
const busy = new Map();  // button key (or the element itself) -> requests running
const busyKey = el => el.id ? '#' + el.id : el.getAttribute('onclick') ? `[onclick=${JSON.stringify(el.getAttribute('onclick'))}]`
  : el.getAttribute('href') ? `[href=${JSON.stringify(el.getAttribute('href'))}]` : el;
function pressedNow(el) {
  pressed = el || null;
  setTimeout(() => { if (pressed === el) pressed = null; }, 0);  // only what the handler starts right away
}
document.addEventListener('click', e => pressedNow(e.target.closest && e.target.closest('button,a.button')), true);
document.addEventListener('submit', e => pressedNow(e.submitter || e.target.querySelector('[type=submit]')), true);
function paintBusy() {
  document.querySelectorAll('.busy').forEach(el => { if (!busy.has(el) && !busy.has(busyKey(el))) el.classList.remove('busy'); });
  busy.forEach((n, k) => (typeof k === 'string' ? document.querySelectorAll(k) : [k]).forEach(el => {
    el.classList.add('busy'); el.setAttribute('aria-busy', 'true');
  }));
}
function setBusy(k, step) {
  const n = (busy.get(k) || 0) + step;
  if (n > 0) busy.set(k, n); else busy.delete(k);
  paintBusy();
  if (n <= 0) document.querySelectorAll('[aria-busy]').forEach(el => { if (!el.classList.contains('busy')) el.removeAttribute('aria-busy'); });
}
function loadbar() {
  clearTimeout(loadbarTimer);
  if (userWaits > 0) loadbarTimer = setTimeout(() => $('#loadbar').classList.add('on'), 250);
  else $('#loadbar').classList.remove('on');
}
function track(promise) {
  const el = pressed, k = el && busyKey(el);
  if (!k) return promise;
  setBusy(k, 1); userWaits++; loadbar();
  return promise.finally(() => {
    userWaits--; loadbar();
    pressedNow(el);  // a next request of the same press keeps the spinner going
    setTimeout(() => setBusy(k, -1), 150);
  });
}
new MutationObserver(() => { if (busy.size) paintBusy(); }).observe(document.body, {childList: true, subtree: true});

// Opening a device's page: the add-on asks the device for it first, which
// over Thread takes a moment; meanwhile say so instead of doing nothing
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href*="portal/"]');
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  const card = a.closest('.card, dialog'), name = card && card.querySelector('h3, h2');
  $('#openingTitle').textContent = name && name.textContent.trim() ? t('opening', name.textContent.trim()) : t('openingAny');
  $('#openingHelp').textContent = '';
  $('#opening').hidden = false;
  requestAnimationFrame(() => $('#opening').classList.add('on'));
  clearTimeout(openingTimer);
  openingTimer = setTimeout(() => { $('#openingHelp').textContent = t('openingSlow'); }, 4000);
});
let openingTimer = 0;
// Back from the page (the browser keeps this one): no overlay left over
window.addEventListener('pageshow', () => { $('#opening').hidden = true; $('#opening').classList.remove('on'); clearTimeout(openingTimer); });

async function api(path, body) {
  const r = await track(fetch(path, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}));
  if (r.status === 401 && !path.startsWith('api/auth')) { showAuth(); throw new Error('signed out'); }
  return r.json();
}

// ---------------------------------------------------------------- standalone login
// Without Home Assistant the add-on has a password of its own (server.py)
const STANDALONE_TEXT = {
  mBrowserHelp: 'With Chrome or Edge, and this page opened over HTTPS or on this computer (localhost)',
  mBrowserNo: 'Not available here: this needs Chrome or Edge, and this page over HTTPS or on localhost',
  mHost: 'Plug into the machine Matter Builder runs on', mHostHelp: 'Works in any browser; the backup goes to the data folder',
  boardDetectHost: 'It is plugged into the machine Matter Builder runs on',
  noPorts: 'No USB device found on the machine Matter Builder runs on. Plug in the ESP32 (in Docker: pass it with --device), then refresh.',
  devHelp: 'Build firmware on this machine, with fixed versions of ESP-IDF (v5.5.5) and esp-matter (release/v1.6). Nothing personal is built in.',
  fewCores: 'Few cores or little memory: the first build takes an hour or more (about 1.5 GB memory per core helps).',
  mBrowserNoHttps: h => `Your browser can do it, but only on a page opened over HTTPS or on localhost, and this one is http://${h}. Use the machine Matter Builder runs on instead.`,
  hostBoard: (b, port) => `The ${b} recognised in the first step, on the machine Matter Builder runs on (${port}).`,
};
let auth = null;
function showAuth() {
  if (!$('#authView').hidden) return;
  $$('body > header, body > main, #taskbar').forEach(el => { el.hidden = true; });
  $$('dialog[open]').forEach(d => d.close());
  $('#authView').hidden = false;
  api('api/auth').then(a => { auth = a; drawAuth(); });
}
function drawAuth() {
  const first = auth && !auth.password_set;
  $('#authTitle').textContent = t(first ? 'firstTitle' : 'signIn');
  $('#authHelp').textContent = first ? t(auth.needs_code ? 'firstHelpCode' : 'firstHelp') : t('signInHelp');
  $('#authCodeField').hidden = !(first && auth.needs_code);
  $('#authPass2Field').hidden = !first;
  $('#authPass').autocomplete = first ? 'new-password' : 'current-password';
  $('#authBtn').textContent = t(first ? 'choose' : 'signIn');
  $('#authError').hidden = true;
  setTimeout(() => (first && auth.needs_code ? $('#authCode') : $('#authPass')).focus(), 0);
}
// An error belongs to a field: the field is marked invalid and described by the
// message, focus goes to it, and the mark goes as soon as the field changes.
function fieldError(field, box, text) {
  box.textContent = text;
  box.hidden = false;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', box.id);
  field.focus();
  field.addEventListener('input', () => {
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
    box.hidden = true;
  }, {once: true});
}
// The second password is checked as it is typed, once it is as long as the first
$('#authPass2').oninput = () => {
  const a = $('#authPass').value, b = $('#authPass2').value;
  if ($('#authPass2Field').hidden || b.length < a.length || a === b) return;
  fieldError($('#authPass2'), $('#authError'), t('passwordsDiffer'));
};
$('#authForm').onsubmit = async e => {
  e.preventDefault();
  const first = auth && !auth.password_set;
  if (first && $('#authPass').value !== $('#authPass2').value) { fieldError($('#authPass2'), $('#authError'), t('passwordsDiffer')); return; }
  $('#authBtn').disabled = true;
  try {
    const r = await api(first ? 'api/auth/setup' : 'api/auth/login', {password: $('#authPass').value, code: $('#authCode').value});
    if (r.error) { fieldError(/code/i.test(r.error) && !$('#authCodeField').hidden ? $('#authCode') : $('#authPass'), $('#authError'), r.error); return; }
    location.reload();
  } finally { $('#authBtn').disabled = false; }
};
function standaloneSetup() {
  Object.assign(TEXT, language === 'nl' ? STANDALONE_NL : STANDALONE_TEXT);
  applyTexts();
  $('#accountSection').hidden = false;
}
$('#language').value = language;
$('#language').onchange = e => {
  try { localStorage.setItem('mb.language', e.target.value); location.reload(); }
  catch (error) { e.target.value = language; toast(error.message); }
};
const date = seconds => new Date(seconds * 1000).toLocaleString(language, {dateStyle: 'medium', timeStyle: 'short'});
const gb = bytes => (bytes / 2 ** 30).toFixed(bytes < 10 * 2 ** 30 ? 1 : 0);
const versionKey = v => String(v).split('.').map(x => parseInt(x, 10) || 0);
const newer = (a, b) => { const x = versionKey(a), y = versionKey(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
const fileVersion = f => f.replace(/\.bin$/, '').split('-').pop();
const appTitle = app => {
  const p = (state.packages || []).find(x => x.app === baseApp(app));
  const title = p ? p.title : (TEXT.apps[baseApp(app)] || app.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()));
  if (app === baseApp(app)) return title;
  return `${title} (${/_wifi$/.test(app) ? 'Wi-Fi' : t('chipLabel', app.replace(/^mb_generic_/, ''))})`;
};

// The device's page through the add-on: quick over Thread, the page itself comes from here
function portalUrl(p) { return `portal/${encodeURIComponent(p.id)}/`; }
function pageUrl(host) {
  const h = host.trim();
  return 'http://' + (h.split(':').length > 2 && !h.startsWith('[') ? `[${h}]` : h) + '/';
}

// ---------------------------------------------------------------- device status
// "running: app1 @0x320000: mb_generic 0.1.1 (…)" and "thread: attached, role child, …"
function running(s) {
  if (!s || !s.ok) return null;
  const lines = s.system.split('\n');
  const [, app, version] = (lines[0] || '').match(/: (\S+) (\S+) \(/) || [null, '', ''];
  const net = (lines.find(l => /^(thread|wifi|configuration mode)/.test(l)) || '').split(',')[0];
  return {app, version, net, config: /^configuration mode/.test(net)};
}

// "5 min", "3 h", "2 d": how long ago, as short as ESPHome shows it
function ago(when) {
  const sec = Math.max(0, Date.now() / 1000 - when);
  return sec < 3600 ? `${Math.max(1, Math.round(sec / 60))} min` : sec < 172800 ? `${Math.round(sec / 3600)} h` : `${Math.round(sec / 86400)} d`;
}
function statusChip(s) {
  if (!s) return `<span class="chip">${t('checking')}</span>`;
  if (!s.ok && s.auth) return `<span class="chip warn">${t('keyRejected')}</span>`;
  if (!s.ok) return `<span class="chip" ${s.last_seen ? `title="${esc(date(s.last_seen))}"` : ''}>${s.last_seen ? t('offlineFor', ago(s.last_seen)) : t('offline')}</span>`;
  if (s.stale || s.partial) return `<span class="chip warn">${t(s.stale ? 'staleData' : 'noReading')}</span>`;
  if (/^confirmed: no/m.test(s.system)) return `<span class="chip warn">${t('bootChecking')}</span>`;
  // The BOOT button's menu, open on the device itself (seen also without a status LED)
  const d = s.device;
  if (d && (d.menu || d.hold)) {
    const label = d.hold === 4 ? t('bootReset') : d.hold === 3 ? t('bootNothing') : d.hold === 2 ? t('bootLong')
      : d.menu ? t('bootMenuChip', t('bootAction' + d.menu)) : t('bootHeld');
    return `<span class="chip accent">${label}</span>`;
  }
  return running(s).config ? `<span class="chip warn">${t('configMode')}</span>` : `<span class="chip ok">${t('online')}</span>`;
}

// What is connected: a generic device's connections, or another firmware's status lines
function connectedText(s) {
  if (!s || !s.ok) return '';
  if (s.io) return s.io.slots.filter(c => c.type !== 'none').map(c => c.name).join(', ') || t('nothingConnected');
  return s.beds.split('\n').map(l => (l.match(/^\S+ \d '([^']*)'/) || [])[1]).filter(Boolean).join(', ');
}

// Firmware for a device's own application: signed releases, and own builds in developer mode
function firmwareFiles(app) {
  const files = [...state.releases.map(r => r.file), ...(state.settings.dev_mode ? state.builds.map(b => b.file) : [])];
  return [...new Set(app ? files.filter(f => f.startsWith(app + '-')) : files)];
}
function updateFor(p) {
  const r = running(statuses[p.id]);
  if (!r || r.config) return null;
  const best = firmwareFiles(r.app).sort((a, b) => newer(fileVersion(a), fileVersion(b)) ? -1 : 1)[0];
  return best && newer(fileVersion(best), r.version) ? best : null;
}

// What a device, config or package needs: its network and, when used, Bluetooth
const NET_NAMES = {thread: 'Thread', wifi: 'Wi-Fi'};
const needs = (requires, network) => [...(network ? [].concat(network) : []).map(n => NET_NAMES[n] || n),
  ...((requires || []).includes('bluetooth') ? ['Bluetooth'] : [])];
const needChips = (list, extra = '') => list.length || extra
  ? `<div class="needs">${list.map(n => `<span class="chip${n === 'Bluetooth' ? ' accent' : ''}">${esc(n)}</span>`).join('')}${extra}</div>` : '';
const rowsNeed = rows => rows.some(r => isBle(r.type) || r.type === 'ble_command') ? ['bluetooth'] : [];
const pkgOf = app => (state.packages || []).find(p => p.app === app);

// A connection type the device's firmware does not have (a component)
function missingType(rows, drivers) {
  const r = rows.find(x => !TYPES.includes(x.type) && !(drivers || []).some(d => d.type === x.type));
  return r ? r.type : null;
}

// IR and Bluetooth connections need generic firmware 0.1.3 or newer
const MIN_NEW_TYPES = '0.1.3';
const GROUPS_MAX = 4;
// The generic firmware, on any chip or network (mb_generic, mb_generic_wifi, mb_generic_esp32, …)
const isGenericApp = app => /^mb_generic(_[a-z0-9]+)?$/.test(app || '');
const baseApp = app => isGenericApp(app) ? 'mb_generic' : app;
function tooOld(r, rows) {
  return r && isGenericApp(r.app) && rows.some(x => isIr(x.type) || isBle(x.type)) && newer(MIN_NEW_TYPES, r.version);
}

// What a device or catalog item is, at a glance
const appIcon = app => icon(app === 'octo_bridge' ? 'bed' : 'chip');
const appIconName = file => /^octo_bridge/.test(file) ? 'bed' : 'chip';
const netName = r => r && r.net ? r.net.replace(/:.*$/, '').replace(/^\w/, c => c.toUpperCase()) : '';

// A device being updated: from the press (before the job is there) until the
// job is done; "Update all" goes device by device ("== Update <name> with …")
let jobInfo = null, updatingName = null;
const updateStarted = {};  // proxy id -> when its Update was pressed
function updateWork(p) {
  const j = jobInfo && jobInfo.running && jobInfo.kind === 'update' ? jobInfo : null;
  if (j && (j.title === p.name || updatingName === p.name)) {
    const pr = j.progress || {};
    return {phase: pr.phase || '', pct: pr.total ? Math.round(100 * pr.done / pr.total) : null};
  }
  if (j && j.title === 'all' && updateFor(p)) return {queued: true};
  if (updateStarted[p.id] && Date.now() - updateStarted[p.id] < 20000) return {phase: t('updateStarting'), pct: null};
  return null;
}

function deviceCard(p) {
  const s = statuses[p.id], r = running(s), work = updateWork(p), up = !work && updateFor(p);
  // While it updates (it restarts): only its log; editing, its page and the ⋮ menu wait
  const updating = !!work && !work.queued;
  const relink = !updating && s?.auth && !s.ok;
  const what = connectedText(s);
  const app = r?.app || p.app;
  const generic = isGenericApp(app);
  const variant = generic ? app.slice('mb_generic'.length + 1) : '';
  const board = generic ? BOARDS[!variant || variant === 'wifi' ? 'esp32c6' : variant]?.name : '';
  const firmware = [appTitle(board ? baseApp(app) : app), board, r?.version && `v${r.version}`].filter(Boolean).join(' · ');
  const chip = work && !work.queued ? `<span class="chip accent"><span class="spin" aria-hidden="true"></span>${work.pct != null ? t('updatingPct', work.pct) : t('updating')}</span>`
    : work ? `<span class="chip">${t('updateQueued')}</span>` : statusChip(s);
  return `<div class="card" data-device="${esc(p.id)}"${work && !work.queued ? ' aria-busy="true"' : ''}>
    <div class="head"><span class="ico" aria-hidden="true">${appIcon(app)}</span><div class="info"><h3>${esc(p.name)}</h3>
      ${what ? `<div class="sub">${esc(what)}</div>` : ''}
      ${r ? `<div class="sub device-firmware">${esc(firmware)}</div>`
        : s ? `<div class="sub mono" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(p.host)}">${esc(p.host)}</div>`
        : '<span class="skel" style="width:70%;margin-top:6px"></span>'}</div>${chip}
      ${updating ? `<button class="icon" disabled aria-label="${t('more')}">${icon('dots')}</button>` : `<details class="more"><summary aria-label="${t('more')}">${icon('dots')}</summary><div class="pop">
        <button onclick="shareDevice('${p.id}')">${t('shareDevice')}</button>
        ${state.standalone ? '' : `<button onclick="addToHa('${p.id}')" ${state.job.running ? 'disabled' : ''}>${t('addToHaBtn')}</button>`}
        <button onclick="renameProxy('${p.id}')">${t('rename')}</button>
        <a class="button" href="${esc(pageUrl(p.local || p.host))}" target="_blank" rel="noopener">${t('openDirect')}</a>
        <button onclick="openDevice('${p.id}', 'info')">${t('showKey')}</button>
        <button onclick="openDevice('${p.id}', 'firmware')">${t('firmware')}</button>
        <button class="warn" onclick="forgetProxy('${p.id}')">${t('forget')}</button></div></details>`}</div>
    ${work && !work.queued ? `<div class="cardwork"><div class="sub">${esc(work.phase.replace(/^Update .+ with /, ''))}</div>
      <div class="track${work.pct == null ? ' indef' : ''}"><i style="width:${work.pct || 0}%"></i></div></div>` : ''}
    ${updating ? '' : telemetry(s)}
    <div class="meta">
      ${s && !s.ok && !s.auth ? `<div class="sub">${t('notReachable')}</div>` : ''}
      ${notInMatter(s) ? `<span class="chip warn">${t('notInMatter')}</span>` : ''}
      ${r ? `<div class="needs">${protocolLabels(needs(s.io ? (s.io.bluetooth === 'on' || s.io.slots.some(c => isBle(c.type)) ? ['bluetooth'] : [])
        : (pkgOf(r.app) || {}).requires, /^thread/.test(r.net) ? 'thread' : /^wifi|^configuration/.test(r.net) ? 'wifi' : null))}</div>` : ''}
    </div>
    <div class="acts">
      ${up ? `<button class="text" onclick="updateProxy('${p.id}', '${esc(up)}')" ${state.job.running ? 'disabled' : ''}>${t('updateTo', fileVersion(up))}</button>` : ''}
      ${relink ? `<button class="text device-primary" onclick="openWizard('link', '${esc(p.host)}')">${t('linkAgain')}</button>` : ''}
      ${!updating && notInMatter(s) ? `<button class="text device-primary" onclick="openMatterWizard('${p.id}')">${t('addToMatter')}</button>` : ''}
      <button class="${s?.ok && !updating && !notInMatter(s) ? 'text device-primary' : 'plain'}" onclick="openDevice('${p.id}', 'connections')" ${updating ? 'disabled' : ''}>${t('editConfiguration')}</button>
      <button class="${updating ? 'text device-primary' : 'plain'}" onclick="openLogs('${p.id}')">${t('logs')}</button>
      ${updating ? '' : `<a class="button plain" href="${esc(portalUrl(p))}">${t('openPage')}</a>`}
    </div></div>`;
}

// A found device you do not want to link (a neighbour's, a test board): out
// of the list until you show it again in the settings
async function ignoreFound(id, on) {
  await api('api/found/ignore', {id, on});
  refresh();
}

$$('.fab').forEach(button => button.insertAdjacentHTML('afterbegin', `<span aria-hidden="true">${icon('plus')}</span>`));
new ResizeObserver(([{target}]) => {
  document.documentElement.style.setProperty('--taskbar-height', `${target.offsetHeight}px`);
}).observe($('#taskbar'));

function renderDevices() {
  $('#compactCards').hidden = !state.proxies.length;
  $('#compactCards').setAttribute('aria-pressed', String(compactCards));
  $('#deviceGrid').classList.toggle('compact', compactCards);
  const found = state.found;
  setHtml($('#discovered'), found.map(d => `<div class="banner"><span class="ico" style="width:32px;height:32px">${appIcon(d.app)}</span>
      <div class="grow"><b style="font-weight:500">${t('discovered', esc(appTitle(d.app)), esc(d.version || ''))}</b><div class="sub mono">${esc(d.host)}</div></div>
      <button class="plain" onclick="ignoreFound('${esc(d.id)}', true)" title="${esc(t('ignoreHelp'))}">${t('ignore')}</button>
      <button class="pri" onclick="openWizard('link', '${esc(d.address)}')">${t('adopt')}</button></div>`).join('')
    + state.proxies.filter(p => p.recipe).map(p => `<div class="banner"><span class="ico" style="width:32px;height:32px">${icon('recipe')}</span>
      <div class="grow">${esc(t('recipeWaiting', p.recipe.name || t('recipe'), p.name))}</div>
      <button class="plain" onclick="dropWaitingRecipe('${p.id}')">${t('recipeWaitingDrop')}</button>
      <button class="pri" onclick="applyWaitingRecipe('${p.id}')">${t('recipeWaitingApply')}</button></div>`).join(''));
  const q = query.trim().toLowerCase();
  const list = state.proxies.filter(p => !q || textMatches(`${p.name} ${p.host} ${connectedText(statuses[p.id])}`.toLowerCase(), q));
  $('#emptyState').hidden = state.proxies.length > 0;
  setHtml($('#deviceGrid'), state.proxies.length && q && !list.length ? `<div class="empty" style="grid-column:1/-1">
      <h2>${esc(t('noDeviceMatch', query.trim()))}</h2><p class="sub">${t('noDeviceMatchHelp')}</p>
      <div class="actions" style="justify-content:center"><button type="button" class="pri" onclick="clearSearch()">${t('clearSearch')}</button></div></div>`
    : list.map(deviceCard).join(''));
  const updates = state.proxies.filter(updateFor).length;
  $('#updateAllBtn').hidden = !updates;
  $('#updateAllBtn').textContent = t('updateAll', updates);
}

// A recipe installed on a board that was linked without finishing it: the
// normal Apply flow on the device's connections (review, restart, Keep)
function applyWaitingRecipe(id) {
  const recipe = state.proxies.find(p => p.id === id)?.recipe;
  if (recipe) openDevice(id, 'connections', {title: recipe.name, text: recipe.text, waiting: true});
}
async function dropWaitingRecipe(id) {
  const recipe = state.proxies.find(p => p.id === id)?.recipe;
  if (recipe && await confirmAction(t('recipeWaitingDropTitle', recipe.name || t('recipe')), t('recipeWaitingDropText'), t('recipeWaitingDrop'))) recipeDone(id);
}
