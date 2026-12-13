// ---------------------------------------------------------------- page
// Every step in the browser history is pushed here. A push made while a step is
// still being taken back waits for it, so the two never swallow each other.
let pendingBacks = 0;
const heldPushes = [];
function pushHistory(state, url) {
  if (pendingBacks) heldPushes.push([state, url]);
  else history.pushState(state, '', url);
}
function dropHistoryStep() { pendingBacks++; history.back(); }
// Browser Back closes the open panel or sheet and stays on the screen under it.
// A confirmation keeps its own handling: Cancel and the action are its only exits.
const backDialogs = [];
const nativeShowModal = HTMLDialogElement.prototype.showModal, nativeDialogClose = HTMLDialogElement.prototype.close;
function dialogClosed(dialog) {
  const at = backDialogs.lastIndexOf(dialog);
  if (at < 0) return;
  backDialogs.splice(at, 1);
  dropHistoryStep();
}
HTMLDialogElement.prototype.showModal = function () {
  nativeShowModal.call(this);
  if (this.id === 'actionDlg' || backDialogs.includes(this)) return;
  backDialogs.push(this);
  pushHistory({...history.state, mbDialog: true});
};
HTMLDialogElement.prototype.close = function (...args) {
  nativeDialogClose.apply(this, args);
  dialogClosed(this);
};
document.addEventListener('close', event => dialogClosed(event.target), true);  // Escape, a click beside the panel
window.addEventListener('popstate', event => {
  if (pendingBacks) {
    event.stopImmediatePropagation();
    if (!--pendingBacks) for (const [state, url] of heldPushes.splice(0)) history.pushState(state, '', url);
    return;
  }
  const dialog = backDialogs.pop();
  if (!dialog) return;
  event.stopImmediatePropagation();
  if (dialog.open) nativeDialogClose.call(dialog);
});
let pageTask = null, leavingTask = false, afterTaskBack = null;
const launchContext = (target = document.activeElement) => {
  const id = target?.id;
  const card = target?.closest('[data-device], [data-item], [data-config]');
  return {tab, scroll: window.scrollY, target, id, card: card && [...card.attributes]
    .filter(a => ['data-device', 'data-item', 'data-config'].includes(a.name))
    .map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('')};
};
function restoreContext(context) {
  showTab(context.tab);
  requestAnimationFrame(() => {
    window.scrollTo(0, context.scroll);
    const card = context.card && $(context.card);
    const target = context.target?.isConnected ? context.target :
      (context.id && document.getElementById(context.id)) ||
      (card?.matches('button,[tabindex]') ? card : card?.querySelector('button')) ||
      $('nav button.on');
    if (!$('dialog[open]')) target?.focus({preventScroll: true});
  });
}
function openTask({title, content, cleanup, blocked, dirty, after}, context = launchContext()) {
  if (pageTask) return;
  pageTask = {context, content, cleanup, blocked, dirty, after};
  pushHistory({mbTask: true});
  if (content) {
    $('#taskPage').append(content);
    content.hidden = false;
    $('#taskTitle').textContent = title;
    document.title = `${title} – Matter Builder`;
    $('#taskSubtitle').textContent = '';
    $('#taskSubtitle').hidden = true;
    const origin = $(`#mainBar nav button[data-tab="${context.tab}"]`)?.textContent.trim();
    const backLabel = origin ? `${t('back')} · ${origin}` : t('back');
    $('#taskBack').setAttribute('aria-label', backLabel);
    $('#taskBack').title = backLabel;
    $('#taskBack').disabled = !!blocked?.();
    showTab('task');
    $('#taskTitle').focus();
  } else showTab('config-editor');
  window.scrollTo(0, 0);
}
async function canLeaveTask() {
  if (pageTask.blocked?.()) return false;
  if (!pageTask.dirty?.()) return true;
  if (!await confirmAction(t('dropEdits'), t('dropHelp'), t('dropEdits'))) return false;
  if (pageTask.content?.contains($('#dConnections'))) clearDraft(devEditor);
  else if (!pageTask.content) clearDraft(specEditor);
  return true;
}
function finishTask(restore = true) {
  const task = pageTask;
  pageTask = null;
  if (task.content) { task.content.hidden = true; document.body.append(task.content); }
  task.cleanup?.();
  restoreContext(task.context);
  if (restore) task.after?.();
}
async function leaveTask() {
  if (!pageTask || leavingTask) return;
  leavingTask = true;
  try {
    if (await canLeaveTask()) { finishTask(); history.back(); }
  } finally { leavingTask = false; }
}
window.addEventListener('popstate', async () => {
  if (afterTaskBack) {
    const next = afterTaskBack;
    afterTaskBack = null;
    next();
    return;
  }
  if (!pageTask && !leavingTask && !history.state?.mbTask && mainTabs.includes(tab)) {
    syncFromAddress();
    return;
  }
  if (!pageTask || history.state?.mbTask || leavingTask) return;
  leavingTask = true;
  try {
    if (await canLeaveTask()) finishTask();
    else pushHistory({mbTask: true});
  } finally { leavingTask = false; }
});
$('#taskBack').innerHTML = icon('back');
$('#taskBack').onclick = leaveTask;
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || !pageTask || $('dialog[open]')) return;
  if (event.target.closest('mb-yaml-editor')) return;
  event.preventDefault();
  leaveTask();
});

function actionDialog(title, message, action, initial = null, changes = [], diff = '') {
  const dialog = $('#actionDlg');
  if (dialog.open) return Promise.resolve(null);
  $('#actionTitle').textContent = title;
  $('#actionDiff').hidden = !diff;
  $('#actionDiff').textContent = diff;
  $('#actionText').textContent = message;
  $('#actionText').hidden = !message;
  const list = $('#actionChanges');
  list.hidden = !changes.length;
  list.replaceChildren(...changes.map(change => {
    const item = document.createElement('li');
    item.textContent = change;
    return item;
  }));
  $('#actionField').hidden = initial === null;
  $('#actionValue').value = initial ?? '';
  $('#actionConfirm').textContent = action;
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'
      ? (initial === null ? true : $('#actionValue').value.trim()) : null), {once: true});
    dialog.showModal();
    if (initial !== null) { $('#actionValue').focus(); $('#actionValue').select(); }
  });
}
const confirmAction = (title, message, action) => actionDialog(title, message, action);

function setCatalogView(view) {
  $('#catalogBody').dataset.view = view;
  $$('#catalogView button').forEach(button => {
    const selected = button.dataset.view === view;
    button.classList.toggle('on', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}

try {
  if (localStorage.getItem('mbCatalogView') === 'list') setCatalogView('list');
} catch (e) {}
$$('#catalogView button').forEach(button => {
  button.onclick = () => {
    const view = button.dataset.view;
    setCatalogView(view);
    try { localStorage.setItem('mbCatalogView', view); } catch (e) {}
  };
});

function showTab(name) {
  tab = name;
  $$('#mainBar nav button').forEach(b => {
    const current = b.dataset.tab === name;
    b.classList.toggle('on', current);
    if (current) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('#devicesTab').hidden = name !== 'devices';
  $('#catalogTab').hidden = name !== 'catalog';
  const editingConfig = name === 'config-editor';
  $('#specEditor').hidden = $('#specEditorBar').hidden = !editingConfig;
  $('#taskPage').hidden = $('#taskBar').hidden = name !== 'task';
  $('#mainBar').hidden = editingConfig || name === 'task';
  $('#checkReleases').hidden = name !== 'devices';
  $('#search').placeholder = t({catalog: 'searchCatalog'}[name] || 'searchDevices');
  $('#search').setAttribute('aria-label', $('#search').placeholder);
  if (mainTabs.includes(name)) document.title = `${$(`#mainBar nav button[data-tab="${name}"]`).textContent.trim()} – Matter Builder`;
  $('#search').value = name === 'catalog' ? catalogQuery : query;
  syncSearchClear();
  if (name === 'catalog' && !catalogData) loadCatalog();
  render();
}
// The three tabs are places: each has an address (#catalog) and a step in the browser history
const mainTabs = ['devices', 'catalog'];
const tabFromHash = () => {
  // The former My configs tab lives on in the catalog as My recipes
  if (/^#developer\b/.test(location.hash)) history.replaceState(history.state, '', '#catalog?source=mine');
  const name = location.hash.slice(1).split('?')[0];
  return mainTabs.includes(name) ? name : 'devices';
};
function goTab(name) {
  if (name === tab) return;
  pushHistory({mbTab: name}, name === 'catalog' ? (catalogAddress = catalogHash()) : '#' + name);
  showTab(name);
}
// The catalog's filters, sorting, bed brand and search are part of its address:
// Back undoes the last change, and a reload or a link keeps them.
const catalogChoices = {sort: sortOptions.map(([key]) => key), category: ['all', ...recipeCategories.keys()],
  type: ['all', 'firmware', 'recipe'], source: ['any', 'official', 'community', 'mine'],
  network: catalogNetworkOptions.map(([value]) => value), bluetooth: catalogBluetoothOptions.map(([value]) => value)};
let catalogAddress = '#catalog';
function catalogHash() {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(catalogFilters)) if (value !== defaultCatalogFilters[key]) params.set(key, value);
  if (selectedBedFamily) params.set('family', selectedBedFamily);
  if (catalogQuery.trim()) params.set('q', catalogQuery.trim());
  const text = params.toString();
  return '#catalog' + (text ? '?' + text : '');
}
function noteCatalogStep() {
  if (tab !== 'catalog' || catalogHash() === catalogAddress) return;
  catalogAddress = catalogHash();
  pushHistory({mbTab: 'catalog'}, catalogAddress);
}
function adoptCatalogAddress(render) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const filters = {...defaultCatalogFilters};
  for (const [key, choices] of Object.entries(catalogChoices)) {
    if (choices.includes(params.get(key))) filters[key] = params.get(key);
  }
  const board = params.get('board');
  if (board && /^[a-z0-9_,-]{1,160}$/i.test(board)) filters.board = board.split(',').filter(Boolean).sort().join(',') || 'any';
  if (filters.type === 'firmware') filters.category = 'all';
  const family = filters.category === 'beds' ? params.get('family') || '' : '', q = params.get('q') || '';
  const same = JSON.stringify([filters, family, q]) === JSON.stringify([catalogFilters, selectedBedFamily, catalogQuery.trim()]);
  if (!same) {
    Object.assign(catalogFilters, filters);
    selectedBedFamily = family;
    catalogQuery = q;
    markCatalogFilters();
    if (render && tab === 'catalog') {
      $('#search').value = catalogQuery;
      syncSearchClear();
      renderCatalog();
    }
  }
  catalogAddress = catalogHash();
}
function syncFromAddress() {
  const next = tabFromHash();
  if (next === 'catalog') adoptCatalogAddress(true);
  if (next !== tab) showTab(next);
}
$$('#mainBar nav button').forEach(b => { b.onclick = () => goTab(b.dataset.tab); });
function syncSearchClear() { $('#searchClear').hidden = !$('#search').value; }
function clearSearch() {
  $('#search').value = '';
  $('#search').oninput();
  $('#search').focus();
}
$('#searchClear').onclick = event => { event.preventDefault(); clearSearch(); };
$('#search').onkeydown = event => { if (event.key === 'Enter') $('#search').blur(); };  // the search key puts the keyboard away
$('#search').oninput = () => {
  syncSearchClear();
  if (tab === 'catalog') {
    catalogQuery = $('#search').value;
    catalogAddress = catalogHash();
    history.replaceState(history.state, '', catalogAddress);  // typing is one step, not one per letter
  } else query = $('#search').value;
  render();
};
// A sort order is offered when the catalog has the data for it: the release date
// and the downloads are only useful once recipes carry them too
const sortNeeds = {newest: 'updated', downloads: 'downloads'};
function availableSorts() {
  const recipes = catalogData ? catalogItems().filter(it => it.kind === 'recipe') : [];
  return sortOptions.filter(([key]) => !sortNeeds[key] || key === catalogFilters.sort ||
    recipes.filter(it => it[sortNeeds[key]] != null).length >= 2);
}
function markCatalogFilters() {
  const options = availableSorts().map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
  if ($('#catalogSort').dataset.options !== options) { $('#catalogSort').innerHTML = options; $('#catalogSort').dataset.options = options; }
  $('#catalogSort').value = catalogFilters.sort;
}
markCatalogFilters();
$('#catalogSort').onchange = () => setCatalogFilters({sort: $('#catalogSort').value});
function setCatalogFilters(changes) {
  Object.assign(catalogFilters, changes);
  if (catalogFilters.type === 'firmware') catalogFilters.category = 'all';
  if (catalogFilters.category !== 'beds') selectedBedFamily = '';
  markCatalogFilters();
  renderCatalog();
  noteCatalogStep();
}

function render() {
  if (!state) return;
  const dev = state.settings.dev_mode;
  renderDevices();
  if (tab === 'catalog') renderCatalog();
  renderSettings();
  renderBuilds();
  if (openId) renderDevicePanel();
  if (wiz?.step === 'done') renderWizard();  // whether the linked device is in Matter yet
}

async function refresh() {
  try { state = await api('api/state'); } catch (e) { return; }
  // A job that just ended: the cards drop their progress and show the new version at once
  if (jobInfo && jobInfo.running && !state.job.running) { jobInfo = {...state.job}; updatingName = null; loadStatuses(); }
  render();
  if (state.job.kind) loadJob();
  if (specs && state.settings.dev_mode && !state.job.running && refresh.wasRunning) { invalidateSpecs(); loadSpecs(); }
  refresh.wasRunning = state.job.running;
}

async function loadStatuses() {
  if (!state) return;
  await Promise.all(state.proxies.map(async p => {
    try { statuses[p.id] = await api(`api/proxy/${p.id}/status`); } catch (e) { statuses[p.id] = {ok: false, error: e.message}; }
  }));
  render();
  // A BOOT menu open somewhere: follow it every few seconds until it closes
  clearTimeout(loadStatuses.soon);
  if (Object.values(statuses).some(s => s && s.device && (s.device.menu || s.device.hold))) loadStatuses.soon = setTimeout(loadStatuses, 3000);
}

// ---------------------------------------------------------------- task bar
let dismissedJob = 0, logOpen = false;
async function loadJob() {
  const j = await api('api/job');
  // For the cards: which device an update is at, and how far
  const phase = (j.progress || {}).phase || '', at = phase.match(/^Update (.+) with /);
  if (at) updatingName = at[1];
  if (j.kind === 'update') Object.keys(updateStarted).forEach(id => { if (j.started * 1000 >= updateStarted[id] - 2000) delete updateStarted[id]; });
  const before = JSON.stringify(jobInfo && [jobInfo.running, jobInfo.progress]);
  jobInfo = j;
  bridgeEditor?.onJob(j);
  if (before !== JSON.stringify([j.running, j.progress]) && state) renderDevices();
  if (!j.kind || (!j.running && j.started === dismissedJob)) { $('#taskbar').hidden = true; return; }
  $('#taskbar').hidden = false;
  const jobs = TEXT.jobs;
  $('#jobTitle').textContent = j.kind === 'build' && j.title.startsWith('spec:') ? t('buildingSpec', j.title.slice(5))
    : j.kind === 'update' && j.title === 'all' ? jobs.all : j.kind === 'update' && j.title === 'night' ? t('nightly') : j.kind === 'update' ? jobs.update(j.title) : j.kind === 'build' ? jobs.build(j.title)
    : j.kind === 'matter' ? jobs.matter(j.title) : jobs[j.kind] || j.title;
  const p = j.progress || {};
  $('#jobState').textContent = j.running ? [t('since', date(j.started)), p.phase, p.total ? t('stepN', p.done, p.total) : ''].filter(Boolean).join(' · ')
    : j.counts ? t('batch', j.counts) : j.ok ? t('jobDone') : t('jobFailed');
  $('#jobState').className = 'sub' + (!j.running && !j.ok ? ' warnText' : '');
  setHtml($('#taskIcon'), icon(j.kind === 'build' || j.kind === 'toolchain' ? 'chip' : 'sync'));
  $('#jobBar').hidden = !(j.running && p.total);
  if (p.total) $('#jobBarFill').style.width = `${Math.round(100 * p.done / p.total)}%`;
  $('#jobDismiss').hidden = j.running;
  $('#jobDismiss').onclick = () => { dismissedJob = j.started; $('#taskbar').hidden = true; };
  if (!j.running && !j.ok && !loadJob.shownFail) { logOpen = true; loadJob.shownFail = true; }
  $('#jobLog').hidden = !logOpen;
  $('#jobLogBtn').textContent = logOpen ? t('hideLog') : t('showLog');
  const log = $('#jobLog'), atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
  log.textContent = j.log;
  if (atEnd) log.scrollTop = log.scrollHeight;
}
$('#jobLogBtn').onclick = () => { logOpen = !logOpen; loadJob(); };

// ---------------------------------------------------------------- device actions
async function updateProxy(id, file, manual = false) {
  const name = state.proxies.find(p => p.id === id)?.name || '';
  if (!await confirmAction(t('updateTitle', name),
    [file, t('downtime'), t('changes'), await releaseChanges([file])].join('\n\n'), t('updateDevice'))) return;
  updateStarted[id] = Date.now();
  renderDevices();  // the card says so right away
  const r = await api(`api/proxy/${id}/update`, {file, newer_only: !manual});
  if (!r.started) delete updateStarted[id];
  await refresh();
  loadJob();
}
async function setModel(id) {
  const current = statuses[id]?.io?.model || '';
  const model = await actionDialog(t('model'), t('modelHelp'), t('save'), current);
  if (model === null || model === undefined) return;
  const text = model.trim().replace(/\s+/g, ' ').slice(0, 32);
  if (!text || text === current) return;
  try { await proxyCommand(id, `model ${text}`); toast(t('modelSaved')); loadStatuses(); }
  catch (e) { toast(e.message); }
}
async function renameProxy(id) {
  const p = state.proxies.find(x => x.id === id);
  const name = await actionDialog('Rename device', '', 'Rename', p.name);
  if (name) { await api(`api/proxy/${id}/rename`, {name}); refresh(); }
}
async function forgetProxy(id) {
  if (!await confirmAction('Forget device?', t('confirmForget'), 'Forget device')) return;
  await api(`api/proxy/${id}/forget`, {});
  delete statuses[id];
  if (openId === id) closeDevice();
  refresh();
}
$('#updateAllBtn').onclick = async () => {
  if (!await confirmAction(t('allTitle'),
    [t('confirmUpdateAll'), t('changes'), await releaseChanges(state.proxies.map(updateFor).filter(Boolean))].join('\n\n'), t('allAction'))) return;
  await api('api/bulk/update', {});
  await refresh();
  loadJob();
};

// ---------------------------------------------------------------- device panel
// Connections (form or YAML), firmware and info of one device. Connections
// are saved to the device's draft ("io set" / "io clear"); applying restarts
// it with the draft as a trial, which is then kept.
const TYPES = ['relay', 'led', 'button', 'contact', 'motion', 'sht4x', 'ir_send', 'ir_receive', 'ble_sensor', 'ble_presence'];
const isIr = type => type === 'ir_send' || type === 'ir_receive';
const isBle = type => type === 'ble_sensor' || type === 'ble_presence';
// "nec:ff:a25d" as the device writes it: "nec:00FF:A25D"
const normalCode = code => { const m = /^nec:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec((code || '').trim());
  return m ? `nec:${m[1].toUpperCase().padStart(4, '0')}:${m[2].toUpperCase().padStart(4, '0')}` : (code || '').trim(); };
let openId = null, dtab = 'connections', managed = null, deviceContext = null, deviceBusy = false, deviceRequest = 0;
const devEditor = new ConfigEditor('dev');
devEditor.onChange = () => {
  saveDraft(devEditor);
  $('#mSave').classList.add('pri');
  if (managed?.io) showManageState();
};

// The settings a firmware without connections declares ('settings json':
// values and a schema), edited as a form or as the settings: block in YAML
class SettingsEditor {
  constructor() { this.mode = 'visual'; this.values = {}; this.saved = {}; this.schema = {}; this.yaml = ''; this.error = ''; this.notice = ''; }
  load(j) {
    this.mode = defaultEditorMode();
    this.schema = j.schema;
    this.saved = {...j.settings};
    this.values = {...j.settings};
    this.yaml = this.toYaml();
    this.error = this.notice = '';
    this.dirty = false;
  }
  toYaml(values = this.values) {
    return ['settings:', ...Object.keys(this.schema).map(k =>
      `  ${k}: ${values[k] ?? this.schema[k].default}`)].join('\n');
  }
  fromYaml(text) {
    const out = Object.create(null);
    const lines = text.split('\n').filter(line => !/^\s*(?:#.*)?$/.test(line));
    if (!/^settings:\s*(?:#.*)?$/.test(lines.shift() || '')) throw new Error(t('settingsYamlBlock'));
    for (const line of lines) {
      const m = /^  ([a-z_][a-z0-9_]*):\s*(.*?)(?:\s+#.*)?\s*$/.exec(line);
      if (!m) throw new Error(t('settingsYamlBlock'));
      const [, key, raw] = m;
      if (!Object.hasOwn(this.schema, key)) throw new Error(t('settingsUnknown', key));
      if (Object.hasOwn(out, key)) throw new Error(t('settingsYamlDuplicate', key));
      out[key] = raw.replace(/^["']|["']$/g, '');
    }
    if (Object.keys(out).length !== Object.keys(this.schema).length) throw new Error(t('settingsYamlMissing'));
    return out;
  }
  check(values) {
    const clean = {};
    for (const [k, v] of Object.entries(values)) {
      const f = this.schema[k];
      if (!f) throw new Error(t('settingsUnknown', k));
      if (f.type === 'int') {
        const n = Number(v);
        if (!Number.isInteger(n) || (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) throw new Error(t('settingsRange', k, f.min, f.max));
        clean[k] = n;
      } else if (f.type === 'bool') {
        if (![true, false, 'true', 'false', 'on', 'off'].includes(v)) throw new Error(t('settingsChoice', k, ['true', 'false']));
        clean[k] = v === true || v === 'true' || v === 'on';
      } else if (f.options) {
        if (!f.options.includes(String(v))) throw new Error(t('settingsChoice', k, f.options));
        clean[k] = String(v);
      } else clean[k] = String(v);
    }
    return clean;
  }
  setMode(m) {
    if (m === this.mode) return;
    try {
      if (m === 'visual') {
        const values = this.check(this.fromYaml(this.yaml));
        bridgeEditor?.syncVisual();
        Object.assign(this.values, values);
      } else {
        this.yaml = this.toYaml();
        this.dirty = this.changed();
        bridgeEditor?.syncYaml();
      }
      this.error = '';
    } catch (e) { this.error = e.message; this.render(); return; }
    this.mode = m;
    this.render();
  }
  set(k, v) { this.values[k] = v; this.error = this.notice = ''; this.render(); }
  setYaml(text) {
    this.yaml = text;
    this.dirty = text.trim() !== this.toYaml().trim();
    this.notice = '';
    const save = $('#setSave');
    const changed = this.changed();
    save.disabled = !changed || this.busy || !!bridgeEditor?.busy;
    save.classList.toggle('pri', changed);
  }
  changed() {
    let values = this.values;
    if (this.mode === 'yaml') {
      try { values = this.check(this.fromYaml(this.yaml)); }
      catch (e) { return !!this.dirty; }
    }
    return Object.keys(this.schema).some(k => String(values[k] ?? this.schema[k].default) !== String(this.saved[k] ?? this.schema[k].default));
  }
  async save() {
    if (this.busy || bridgeEditor?.busy || !this.changed() || openId !== this.proxy) return;
    let values;
    try { values = this.mode === 'yaml' ? this.check(this.fromYaml(this.yaml)) : this.check(this.values); }
    catch (e) { this.error = e.message; this.render(); return; }
    this.busy = true;
    bridgeEditor?.sync();
    const changed = Object.keys(values).filter(k => String(values[k]) !== String(this.saved[k] ?? this.schema[k].default));
    const changes = changed.map(k => {
      const field = this.schema[k], old = this.saved[k] ?? field.default;
      const show = v => field.type === 'bool' ? (v ? 'On' : 'Off') : String(v);
      return ['bool', 'int'].includes(field.type)
        ? `${field.title || k} · ${show(old)} → ${show(values[k])}`
        : `Update ${field.title || k}`;
    });
    if (!await actionDialog(t('applyConfigTitle', this.device.name),
      'The device may restart briefly when these settings are applied.', t('applyDevice'), null, changes)) {
      this.busy = false;
      bridgeEditor?.sync();
      return;
    }
    this.error = this.notice = '';
    this.render();
    try {
      for (const k of changed) {
        const reply = (await proxyCommand(this.proxy, `settings set ${k} ${values[k]}`)).trim();
        if (/^error/i.test(reply)) throw new Error(reply.replace(/^error:\s*/i, ''));
        this.saved[k] = values[k];
      }
      Object.assign(this.saved, values); Object.assign(this.values, values);
      this.notice = changed.length ? t('settingsSaved') : t('settingsSame');
      this.dirty = false;
      this.yaml = this.toYaml();
      if (changed.length && this.beds) this.refreshBeds(this.proxy, Date.now() + 120000);
    } catch (e) { this.error = e.message; }
    this.busy = false;
    bridgeEditor?.sync();
    this.render();
  }
  // After a restart: the beds as the device now has them, once it answers
  async refreshBeds(proxy, until) {
    await new Promise(r => setTimeout(r, 8000));
    if (this.proxy !== proxy || Date.now() > until) return;
    try {
      this.beds = (JSON.parse(await proxyCommand(proxy, 'json')).beds || []).filter(b => b.configured);
      if (!this.host.contains(document.activeElement)) this.render();
    } catch (e) { this.refreshBeds(proxy, until); }
  }
  field(k, f) {
    const v = this.values[k] ?? f.default;
    const on = `onchange="setEditor.set('${k}', this.type === 'checkbox' ? this.checked : this.value)"`;
    let input;
    if (f.type === 'bool') return `<div class="row"><label class="switch" style="flex:1"><span>${esc(f.title || k)}</span>
      <input type="checkbox" ${v ? 'checked' : ''} ${on}></label></div>`;
    if (f.options || (f.type === 'int' && f.max - f.min <= 8)) {
      const opts = f.options || Array.from({length: f.max - f.min + 1}, (_, i) => String(f.min + i));
      input = `<select ${on}>${opts.map(o => `<option ${String(v) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    } else input = `<input ${f.type === 'int' ? `type="number" min="${f.min ?? ''}" max="${f.max ?? ''}"` : ''} value="${esc(String(v))}" ${on}>`;
    return `<div class="row"><label class="field" style="flex:1"><span>${esc(f.title || k)}</span>${input}</label></div>`;
  }
  render() {
    if (!this.host) return;
    const head = `<div class="ed-head"><span class="grow"></span><div class="seg" style="margin:0">
        <button class="${this.mode === 'visual' ? 'on' : ''}" onclick="setEditor.setMode('visual')">${t('visualEditor')}</button>
        <button class="${this.mode === 'yaml' ? 'on' : ''}" onclick="setEditor.setMode('yaml')">YAML</button></div></div>`;
    const help = `<p class="sub" style="margin:0 0 12px">${t('settingsHelp')}</p>`;
    const body = this.mode === 'yaml'
      ? `${yamlEditor(this.yaml, 'setEditor.setYaml(this.value)', '160px', this.toYaml(this.saved))}<div class="sub">${t('settingsYamlHelp')}</div>`
      : Object.entries(this.schema).map(([k, f]) => this.field(k, f)).join('');
    const beds = (this.beds || []).length ? `<section class="device-settings-card"><h3>${t('bedsLabel')}</h3>
      ${this.beds.map(b => `<div class="row"><span class="ico">${icon('bed')}</span><div class="label">${esc(b.name || t('bedN', b.index + 1))}
        <div class="sub">${bedStats(b)}</div></div></div>`).join('')}
      <div class="sub" style="margin-top:8px">${t('bedsHelp')} <a href="${esc(this.page || '#')}">${t('openPage')}</a></div></section>` : '';
    this.host.innerHTML = `${head}${beds}<section class="device-settings-card"><h3>${t('settingsLabel')}</h3>${help}${body}${this.error ? `<div class="error" role="alert">${esc(this.error)}</div>` : ''}${this.notice ? `<div class="notice">${esc(this.notice)}</div>` : ''}
      <div class="actions"><button id="setSave" class="${this.changed() ? 'pri' : ''}" onclick="setEditor.save()" ${this.busy || bridgeEditor?.busy || !this.changed() ? 'disabled' : ''}>${this.busy ? t('saving') : t('applyDevice')}</button></div></section>`;
    bridgeEditor?.syncMode(this.mode);
  }
}
const setEditor = new SettingsEditor();
let bridgeEditor = null;

async function proxyCommand(id, line) {
  const r = await api(`api/proxy/${id}/command`, {line});
  if (r.error) throw new Error(r.error);
  return r.text;
}

async function openDevice(id, which, recipe) {
  if (pageTask || deviceBusy || $('#deviceDlg').open) return;
  $$('details.more').forEach(d => { d.open = false; });
  deviceContext = launchContext();
  stopLive();
  openId = id;
  managed = null;
  devEditor.draftKey = null;
  $('#airProfile').replaceChildren();
  resetBridgeEditor();
  const requestId = ++deviceRequest;
  deviceBusy = true;
  $('#mSave').classList.remove('pri');
  $('#mDeploy').hidden = true;
  $('#mApply').hidden = $('#mConfirm').hidden = true;
  devEditor.liveKey = null;
  $('#mError').hidden = $('#mNotice').hidden = $('#recipeNotice').hidden = true;
  setDtab(which || 'firmware');
  $('#ioEditor').hidden = $('#noIo').hidden = true;
  renderDevicePanel();
  if (which === 'connections') openDevicePage();
  else if (!$('#deviceDlg').open) $('#deviceDlg').showModal();
  let io = null;
  try { io = JSON.parse(await proxyCommand(id, 'io json')).io; } catch (e) {}
  if (requestId !== deviceRequest) return;
  managed = {id, io};
  loadAirProfile(managed);
  try { await loadDeviceConfiguration(id, requestId, which, recipe); }
  catch (e) {
    if (requestId === deviceRequest) toast(e.message);
  } finally {
    if (requestId === deviceRequest) {
      deviceBusy = false;
      if (pageTask?.content?.contains($('#dConnections'))) $('#taskBack').disabled = false;
      renderDevicePanel();
    }
  }
}
async function loadDeviceConfiguration(id, requestId, which, recipe) {
  const device = managed;
  if (device.io) {
    // Rules: firmware from before generic 0.1.7 has none (its answer is not JSON)
    try { device.rules = JSON.parse(await proxyCommand(id, 'rule json')); } catch (e) { device.rules = null; }
  }
  if (!device.io) {
    try {
      const j = JSON.parse(await proxyCommand(id, 'settings json'));
      if (requestId !== deviceRequest) return;
      if (j.schema && Object.keys(j.schema).length) { device.settings = j; setEditor.load(j); }
    } catch (e) {}
    let beds = [];
    try { beds = (JSON.parse(await proxyCommand(id, 'json')).beds || []).filter(b => b.configured); } catch (e) {}
    if (requestId !== deviceRequest) return;
    setEditor.beds = beds;
  }
  if (requestId !== deviceRequest) return;
  if (device.io) {
    // The Bluetooth device it sends commands to: only firmware that has it (ESP32-C6)
    try {
      const ble = JSON.parse(await proxyCommand(id, 'bledev json')).bledev;
      device.ble = bleFromDevice(ble);
      device.bleTestSupported = Array.isArray(ble.setup);
    } catch (e) { device.ble = undefined; }
    if (requestId !== deviceRequest) return;
    devEditor.bleSupported = device.ble !== undefined;
    devEditor.mode = defaultEditorMode();
    devEditor.mount($('#devEditor'));
    devEditor.drivers = device.io.drivers || [];
    devEditor.components = [];
    devEditor.rulesSupported = !!device.rules;
    devEditor.clock = device.rules ? device.rules.clock : null;
    devEditor.runner = device.rules ? index => proxyCommand(id, `rule run ${index}`).then(reply => note(reply.trim() === 'ok' ? t('ruleRan') : reply)) : null;
    devEditor.load(device.io.name, rowsFromIo(device.io), device.io.pins, device.rules ? device.rules.rules : [], device.ble);
    $('#mSave').classList.remove('pri');
    if (!recipe) startDraft(devEditor, 'device.' + id);
    if (recipe) {
      // The whole recipe when it has its text: rules and a Bluetooth device too
      let full = null;
      if (recipe.text) { try { full = await parseSpec(recipe.text); } catch (e) {} }
      if (requestId !== deviceRequest) return;
      // The recipe's device name too: applying a recipe renames the device
      devEditor.load(full?.name || recipe.title || device.io.name, (full ? full.rows : recipe.rows).map(r => ({...r})), device.io.pins, full ? full.rules : recipe.rules || [], full ? full.ble : null);
      device.waitingRecipe = !!recipe.waiting;
      devEditor.originalYaml = recipe.text || devEditor.originalYaml;
      devEditor.onChange();
      $('#recipeNotice').innerHTML = `${esc(t('fromRecipe', recipe.title))}${recipeSetupHtml(recipe.text)} <button class="text" onclick="saveAndApply()">${t('saveApply')}</button>`;
      $('#recipeNotice').hidden = false;
    }
    showManageState();
  } else if (!which && !device.settings) setDtab('firmware');
  renderDevicePanel();
}
function openDevicePage() {
  const dialog = $('#deviceDlg');
  const panel = dialog.querySelector('.dlg');
  if (!panel) return;
  if (pageTask) return;
  const context = deviceContext || launchContext();
  if (dialog.open) dialog.close();
  const page = document.createElement('section');
  page.className = 'device-config-page';
  page.append(panel);
  openTask({title: state.proxies.find(p => p.id === openId)?.name, content: page,
    dirty: () => $('#mSave').classList.contains('pri') || setEditor.changed() && !!managed?.settings || bridgeEditor?.dirty(),
    blocked: () => deviceBusy || !!setEditor.busy || !!bridgeEditor?.submitting,
    cleanup: () => { resetBridgeEditor(); dialog.append(panel); page.remove(); stopLive(); openId = managed = deviceContext = null; }
  }, context);
  renderDevicePanel();
}
async function relinkDevice(host) {
  if (pageTask) {
    if (await canLeaveTask()) completeWizard(() => openWizard('link', host));
  } else {
    closeDevice();
    openWizard('link', host);
  }
}
function closeDevice() {
  if ($('#deviceDlg').open) $('#deviceDlg').close();
  else if (pageTask?.content?.contains($('#dConnections'))) return leaveTask();
}
$('#deviceDlg').addEventListener('close', () => {
  if (!$('#deviceDlg').contains($('#dConnections'))) return;
  const context = deviceContext;
  resetBridgeEditor();
  stopLive(); openId = managed = deviceContext = null;
  deviceBusy = false;
  deviceRequest++;
  if (context && !pageTask && context.tab === tab) restoreContext(context);
});

function setDtab(name) {
  dtab = name;
  $$('[data-dtab]').forEach(b => {
    b.classList.toggle('on', b.dataset.dtab === name);
    if (b.dataset.dtab === name) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  });
  $('#dConnections').hidden = name !== 'connections';
  $('#dFirmware').hidden = name !== 'firmware';
  $('#dInfo').hidden = name !== 'info';
  $('#dNetwork').hidden = name !== 'network';
  if (name === 'network' && openId) loadHealth(openId);
  if (name === 'connections') mountBridgeEditor();
}
function resetBridgeEditor() {
  bridgeEditor = null;
  const host = $('#bridgeFirmwareEditor');
  host.hidden = true;
  host.replaceChildren();
}

function mountBridgeEditor() {
  const proxy = state.proxies.find(p => p.id === openId);
  const host = $('#bridgeFirmwareEditor');
  const bridge = proxy && (running(statuses[proxy.id])?.app || proxy.app) === 'octo_bridge';
  host.hidden = !bridge;
  if (bridge && !host.firstChild) loadBridgeEditor(proxy, host);
}

function savedOctoCommands(device) {
  const row = (label, key) => `<div class="row"><dt>${label}</dt><dd><code class="mono">${esc(groupHex(device.packets[key]))}</code></dd></div>`;
  return `<section class="device-settings-card firmware-packets">
    <h3>${t('octoCommands')}</h3>
    <p class="sub">${esc(appTitle(device.app))} ${esc(device.version)} · ${esc(device.board.toUpperCase())}</p>
    <p class="sub">${t('octoCommandsHelp')}</p>
    ${device.packets ? bridgeCommandGroups(row) : '<p class="sub">The standard command list is unavailable.</p>'}
  </section>`;
}

function octoConfigFields(device, ref) {
  const row = (label, key) => `<div class="row">
    <dt><label for="spec-packet-${key}">${label}</label></dt>
    <dd><input class="mono" id="spec-packet-${key}" spellcheck="false" autocomplete="off" autocapitalize="off"
      maxlength="191" value="${esc(groupHex(packetHex(device.packets[key])))}"
      oninput="${ref}.setOctoPacket('${key}', this, event)" oncompositionend="${ref}.setOctoPacket('${key}', this, event)"></dd></div>`;
  return `<section class="device-settings-card firmware-packets">
    <h3>Bluetooth commands</h3>
    <p class="sub">${esc(appTitle(device.app))} ${esc(device.version)} · ${esc(device.board.toUpperCase())}</p>
    <p class="sub">${t('octoEditorPurpose')}</p>
    ${device.packetDefaults && device.packets ? bridgeCommandGroups(row) +
      `<div class="actions"><button type="button" id="resetOctoPackets" onclick="${ref}.resetOctoPackets()">Restore standard commands</button></div>`
      : '<p class="sub">Command editing is unavailable for this configuration.</p>'}
    </section>
    <section class="device-settings-card">
      <h3>Extra Bluetooth actions</h3>
      <p class="sub">${t('octoAddHelp')}</p>
      <button type="button" onclick="openOctoCommandConfig()">${t('octoAddAction')}</button>
    </section>`;
}

function bridgePacketFields(build, packets) {
  if (!packets) return '<p class="sub">Packet editing is unavailable for this firmware revision.</p>';
  const row = (label, key) => `<div class="row"><dt><label for="packet-${key}">${label}</label></dt>
    <dd><input class="mono" id="packet-${key}" data-packet="${key}" type="text" spellcheck="false"
      autocomplete="off" autocapitalize="off" required maxlength="191" value="${esc(groupHex(packets[key]))}"></dd></div>`;
  const sourceUrl = `https://github.com/bramboe/matter-builder/tree/${build.revision}/components`;
  return `<section class="firmware-packets">
    <h3>Edit Bluetooth commands</h3>
    <p class="sub">Edit the complete hexadecimal packets, including their framing, length and checksum. The ESP32 uses the new bytes after you build and upload.</p>
    ${bridgeCommandGroups(row, `<p class="sub">${build.light_enabled ? 'Enabled' : 'Disabled'} in the running firmware.</p>`)}
    <p class="sub"><a href="${sourceUrl}/octo_protocol/octo_protocol.cpp" target="_blank" rel="noopener">Packet encoders</a>
      · <a href="${sourceUrl}/octo_core/bed_link.cpp" target="_blank" rel="noopener">Bluetooth driver</a></p>
  </section>`;
}

function bridgeCommandGroups(row, lightNote = '') {
  return `<p class="sub">Service <code>FFE0</code> · Command and notification characteristic <code>FFE1</code></p>
    <h4>Movement</h4>
    <p class="sub">While moving, the firmware sends a command every 375 ms. It sends Stop when movement ends.</p>
    <dl>
      ${row('Head up', 'head_up')}
      ${row('Head down', 'head_down')}
      ${row('Legs up', 'legs_up')}
      ${row('Legs down', 'legs_down')}
      ${row('Head and legs up', 'both_up')}
      ${row('Head and legs down', 'both_down')}
      ${row('Stop', 'stop')}
    </dl>
    <h4>Under-bed light</h4>
    ${lightNote}
    <dl>
      ${row('Light on', 'light_on')}
      ${row('Light off', 'light_off')}
    </dl>
    <h4>Connection</h4>
    <dl>
      <div class="row"><dt>Authenticate and keep alive</dt><dd>Command ID <code class="mono">20 43</code> · PIN payload hidden</dd></div>
      ${row('Read bed capabilities', 'capabilities')}
    </dl>`;
}

async function loadBridgeEditor(proxy, host) {
  const page = document.createElement('section');
  page.className = 'device-settings-card';
  page.innerHTML = '<h3>Bluetooth firmware</h3><p class="sub" role="status">Reading the running firmware…</p>';
  bridgeEditor = null;
  host.replaceChildren(page);
  const endpoint = `api/proxy/${encodeURIComponent(proxy.id)}/firmware-config`;
  try {
    const result = await api(endpoint);
    if (!page.isConnected) return;
    if (result.error) throw new Error(result.error);
    const {build, packets, packet_defaults: packetDefaults, toolchain} = result;
    page.innerHTML = `<h3>Bluetooth firmware</h3>
      <p class="sub">Build &amp; upload creates a new firmware version for this device and restarts it.</p>
      <form>
        <div data-firmware-visual>
          <label class="field"><span>Connection keep-alive (seconds)</span>
            <input name="interval" type="number" min="15" max="25" step="0.001" required value="${build.keepalive_ms / 1000}"></label>
          <div class="row"><label class="switch" style="flex:1"><span>Enable under-bed light command</span>
            <input name="light" type="checkbox" ${build.light_enabled ? 'checked' : ''}></label></div>
          ${bridgePacketFields(build, packets)}
        </div>
        <div data-firmware-yaml hidden></div>
        <p class="notice" role="status">${toolchain ? '' : 'Install the build toolchain in Settings to build and upload.'}</p>
        <p class="error" role="alert" hidden></p>
        <p class="sub" data-config-status role="status" hidden></p>
        <div class="actions"><button class="plain" type="button" data-save-copy hidden>${t('saveConfig')}</button>
          <button class="pri" type="submit" disabled>Build &amp; upload</button></div>
      </form>`;
    const form = page.querySelector('form'), button = form.querySelector('button[type="submit"]');
    const copy = form.querySelector('[data-save-copy]'), copyStatus = form.querySelector('[data-config-status]');
    const visual = form.querySelector('[data-firmware-visual]'), yaml = form.querySelector('[data-firmware-yaml]');
    const notice = form.querySelector('.notice'), error = form.querySelector('.error');
    const packetInputs = [...form.querySelectorAll('[data-packet]')];
    const normalize = packetHex;
    for (const input of packetInputs) input.addEventListener('input', event => formatHexInput(input, normalize, event));
    // Both views edit the same draft. Only the firmware action submits it.
    const baseline = {keepalive_ms: build.keepalive_ms, light_enabled: build.light_enabled, ...packets};
    const readVisual = () => ({
      keepalive_ms: Math.round(form.elements.interval.valueAsNumber * 1000),
      light_enabled: Number(form.elements.light.checked),
      ...Object.fromEntries(packetInputs.map(input => [input.dataset.packet, normalize(input.value)]))
    });
    const toYaml = values => ['bluetooth_firmware:', ...Object.entries(values).map(([key, value]) =>
      `  ${key}: ${typeof value === 'string' ? JSON.stringify(value) : value}`)].join('\n');
    let draft = toYaml(baseline);
    const readYaml = () => {
      const values = {...baseline}, seen = new Set();
      const lines = draft.split('\n').map(line => line.replace(/\s*#.*$/, '').trimEnd()).filter(line => line.trim());
      if (lines.shift() !== 'bluetooth_firmware:') throw new Error('Start with the bluetooth_firmware: block.');
      for (const line of lines) {
        const match = /^  ([a-z_]+):\s*(.+)$/.exec(line);
        if (!match || !Object.hasOwn(baseline, match[1]) || seen.has(match[1])) throw new Error(`Invalid Bluetooth firmware field: ${line.trim()}`);
        const [, key, value] = match;
        seen.add(key);
        values[key] = typeof baseline[key] === 'string' ? normalize(value.replace(/^["']|["']$/g, '')) : Number(value);
      }
      if (seen.size !== Object.keys(baseline).length) throw new Error('Keep every Bluetooth firmware field in the YAML block.');
      if (!Number.isInteger(values.keepalive_ms) || values.keepalive_ms < 15000 || values.keepalive_ms > 25000 ||
          ![0, 1].includes(values.light_enabled)) throw new Error('Use 15000–25000 for keepalive_ms and 0 or 1 for light_enabled.');
      return values;
    };
    const read = () => visual.hidden ? readYaml() : readVisual();
    const changed = values => Object.keys(baseline).filter(key => values[key] !== baseline[key]);
    const commandKeys = Object.keys(packetDefaults || {});
    const hasCustomCommands = () => {
      try { const values = read(); return commandKeys.some(key => values[key] !== packetDefaults[key]); }
      catch (e) { return false; }
    };
    let savingCopy = false;
    const setError = message => { error.textContent = message; error.hidden = !message; };
    let pendingSince = null;
    const editor = {
      busy: false,
      submitting: false,
      dirty() {
        if (this.busy && !this.submitting) return false;
        try { return changed(read()).length > 0; }
        catch (e) { return true; }
      },
      sync() {
        button.disabled = this.busy || setEditor.busy || !toolchain || !this.dirty() ||
          (!visual.hidden && !form.checkValidity());
        copy.hidden = !hasCustomCommands();
        copy.disabled = this.busy || savingCopy;
      },
      syncVisual() {
        const values = readYaml();
        form.elements.interval.value = values.keepalive_ms / 1000;
        form.elements.light.checked = !!values.light_enabled;
        for (const input of packetInputs) input.value = groupHex(values[input.dataset.packet]);
        setError('');
      },
      syncYaml() {
        draft = toYaml(readVisual());
        this.renderYaml();
      },
      renderYaml() {
        yaml.innerHTML = yamlEditor(draft, 'bridgeEditor.editYaml(this.value)', '280px', toYaml(baseline));
      },
      editYaml(value) {
        if (this.busy) return;
        draft = value;
        setError('');
        this.sync();
      },
      onJob(job) {
        if (pendingSince === null || job.running || job.kind !== 'update' || job.title !== proxy.name ||
            job.started < pendingSince) return;
        pendingSince = null;
        if (job.ok) {
          loadBridgeEditor(proxy, host);
          return;
        }
        this.busy = false;
        notice.textContent = '';
        setError('Build or upload failed. See the task log for details.');
        this.syncMode(setEditor.mode);
        if (managed?.settings) setEditor.render();
      },
      syncMode(mode) {
        if (mode === 'yaml' && !yaml.firstChild) this.renderYaml();
        visual.hidden = mode === 'yaml';
        yaml.hidden = !visual.hidden;
        yaml.inert = this.busy;
        for (const input of visual.querySelectorAll('input')) input.disabled = visual.hidden || this.busy;
        this.sync();
      }
    };
    bridgeEditor = editor;
    if (managed?.settings) setEditor.render();
    editor.syncMode(managed?.settings ? setEditor.mode : 'visual');
    form.oninput = () => { setError(''); editor.sync(); };
    copy.onclick = async () => {
      if (copy.disabled || copy.hidden) return;
      savingCopy = true;
      editor.sync();
      copyStatus.hidden = true;
      setError('');
      try {
        const values = read();
        const name = await actionDialog(t('saveConfig'), t('octoSaveCopyHelp'), t('save'), `${proxy.name.slice(0, 25).trimEnd()} config`);
        if (!name || !page.isConnected) return;
        const device = {app: 'octo_bridge', board: 'esp32-c6', version: build.version, packetDefaults,
          packets: Object.fromEntries(commandKeys.map(key => [key, values[key]]))};
        const text = specYaml(JSON.stringify(name), [], [], [], [], null, device);
        const saved = await api('api/specs', {text, create_only: true});
        if (saved.error) throw new Error(saved.error);
        invalidateSpecs();
        copyStatus.textContent = `${t('configSaved', saved.spec.name)} ${t('octoSavedCopyHint')}`;
        copyStatus.hidden = false;
      } catch (e) { setError(e.message); }
      finally { savingCopy = false; editor.sync(); }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled || savingCopy) return;
      let next;
      try { next = read(); }
      catch (e) { setError(e.message); return; }
      const {keepalive_ms, light_enabled, ...nextPackets} = next;
      const changes = changed(next);
      const names = Object.fromEntries(packetInputs.map(input => [input.dataset.packet, input.labels[0].textContent]));
      const labels = {keepalive_ms: 'Connection keep-alive', light_enabled: 'Under-bed light enabled', ...names};
      editor.busy = editor.submitting = true;
      editor.syncMode(setEditor.mode);
      setEditor.render();
      try {
        const summary = changes.map(key => labels[key]).join(', ');
        if (!await confirmAction(`Build & upload to ${proxy.name}?`,
          `Changes: ${summary}. The device restarts after upload.`, 'Build & upload')) return;
        if (!page.isConnected) return;
        const startedAfter = Date.now() / 1000 - 5;
        const response = await api(endpoint, {base: build, keepalive_ms, light_enabled, ...(packets && {packets: nextPackets})});
        if (!response.started) throw new Error(response.error || 'Another job is running.');
        pendingSince = startedAfter;
        editor.submitting = false;
        editor.syncMode(setEditor.mode);
        notice.textContent = 'Build and upload started. Follow progress in the task bar.';
        await refresh();
        await loadJob();
        return;
      } catch (e) { setError(e.message); }
      finally {
        if (editor.submitting) editor.busy = editor.submitting = false;
        editor.sync();
        if (page.isConnected) {
          editor.syncMode(setEditor.mode);
          if (managed?.settings) setEditor.render();
        }
      }
    };
  } catch (e) {
    if (page.isConnected) {
      page.querySelector('p').textContent = e.message;
      const retry = document.createElement('button');
      retry.textContent = 'Retry';
      retry.onclick = () => loadBridgeEditor(proxy, host);
      page.append(retry);
      if (managed?.settings) setEditor.render();
    }
  }
}

function showDeviceConfiguration() {
  setDtab('connections');
  if ($('#deviceDlg').open) openDevicePage();
  renderDevicePanel();
}
$$('[data-dtab]').forEach(b => { b.onclick = () => {
  if (b.dataset.dtab === 'connections') return showDeviceConfiguration();
  setDtab(b.dataset.dtab);
  renderDevicePanel();
}; });

// ---------------------------------------------------------------- network health
// The add-on asks every device how its network is doing every 5 minutes
// (server.py, "network health"); here per link, with a day of answers
let health = {id: null, data: null};
async function loadHealth(id, now) {
  if (!id) return;
  if (health.id !== id) health = {id, data: null};
  drawHealth();
  try {
    const data = now ? await api(`api/proxy/${id}/health?lang=${language}`, {}) : await api(`api/proxy/${id}/health?lang=${language}`);
    if (health.id === id) { health.data = data; drawHealth(); }
  } catch (e) {}
}
function drawHealth() {
  const box = $('#dNetwork'), d = health.data;
  if (!d) { setHtml(box, `<div class="sub" style="margin-top:14px">${t('checking')}</div>`); return; }
  const v = d.verdict, samples = d.samples || [];
  const healthLabels = {ok: 'OK', warn: t('hWarning'), bad: t('hProblem'), unknown: t('hUnknown')};
  const rows = v.links.map(l => `<div class="row hrow"><span class="hdot ${l.state}" aria-hidden="true"></span><div class="label">${esc(l.name)}
    <div class="sub">${esc(l.text)}${l.note ? ' ' + esc(l.note) : ''}</div></div><span class="chip health-status ${l.state}">${healthLabels[l.state] || healthLabels.unknown}</span></div>`).join('');
  // One bar per check over the last day: green answered, red did not
  const end = Date.now() / 1000, start = end - 86400, width = 288;
  const bars = samples.map(x => `<rect class="${x.ok ? 'ok' : 'bad'}" x="${Math.max(0, (x.t - start) / 86400 * width - 0.5).toFixed(1)}" y="${x.ok ? 8 : 0}" width="1" height="${x.ok ? 28 : 36}" rx="0.5"/>`).join('');
  const last = samples.length ? new Date(samples[samples.length - 1].t * 1000).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
  setHtml(box, `<section class="device-settings-card health-panel"><h3>${t('networkTab')}</h3>
    <div class="health ${v.state}" role="status">${esc(v.summary)}</div>
    <p class="sub">${t('hHelp')}</p>
    <div>${rows}</div></section>
    <section class="device-settings-card health-panel">
    ${samples.length ? `<h3>${t('last24')}</h3>
      <svg class="hbars" viewBox="0 0 ${width} 36" preserveAspectRatio="none" role="img" aria-label="${t('last24')}">${bars}</svg>
      <div class="hscale sub"><span>${t('hAgo')}</span><span>${t('hNow')}</span></div>` : ''}
    ${diagnosticRows(samples)}
    <div class="actions"><span class="sub">${t('hEvery', Math.round((d.every || 300) / 60), last)}</span><span class="grow"></span>
      <button onclick="loadHealth('${health.id}', true)">${t('checkNow')}</button></div></section>`);
}

function renderDevicePanel() {
  const p = state.proxies.find(x => x.id === openId);
  if (!p) return;
  const s = statuses[p.id], r = running(s);
  $('#dName').textContent = p.name;
  // What it runs; the address is on the Info tab
  $('#dHost').textContent = r ? `${appTitle(r.app)} ${r.version}${netName(r) ? ' · ' + netName(r) : ''}` : p.host;
  $('#dHost').classList.toggle('mono', !r);
  setHtml($('#dIcon'), appIcon(r ? r.app : p.app));
  setHtml($('#dChip'), statusChip(s));
  const target = $('#configTarget');
  const fw = r?.app || p.app;
  const firmware = [fw && appTitle(fw), r?.version].filter(Boolean).join(' · ');
  if (pageTask?.content?.contains($('#dConnections'))) {
    $('#taskTitle').textContent = p.name;
    $('#taskSubtitle').textContent = firmware;
    $('#taskSubtitle').hidden = !firmware;
  }
  if (dtab === 'connections') mountBridgeEditor();
  const hasConfiguration = !!(managed?.io || managed?.settings);
  target.hidden = !hasConfiguration;
  if (hasConfiguration) setHtml(target, `<h3>${t('configOnDevice')}</h3>
    <div class="row"><p class="label sub" style="margin:0">${t(managed.io?.changed ? 'configDraftOnDevice' : 'configRunning')}</p>${statusChip(s)}</div>`);
  const loading = $('#configLoading');
  loading.hidden = hasConfiguration || !!(managed && r && !deviceBusy);
  loading.textContent = t(deviceBusy ? 'checking' : 'configUnavailable');
  $('#noIo').hidden = !(managed && !managed.io && (managed.settings || r));
  if (managed && managed.io) {
    const live = s?.ok && !s.stale && s.io ? s.io.slots : null;
    const irLast = s && s.io ? s.io.ir_last : undefined;
    if (JSON.stringify([live, irLast]) !== devEditor.liveKey) {
      devEditor.liveKey = JSON.stringify([live, irLast]);
      devEditor.irLast = irLast;
      devEditor.setLive(live, (slot, on) => testOutput(p.id, slot, on));
    }
  }
  if (managed && !managed.io && managed.settings) {
    if (!setEditor.host || !$('#noIo').contains(setEditor.host)) { $('#noIo').innerHTML = '<div></div>'; setEditor.host = $('#noIo').firstChild; }
    setEditor.device = {name: p.name, app: fw || '', version: r?.version || ''};
    setEditor.proxy = p.id;
    setEditor.page = portalUrl(p);
    if (!setEditor.dirty) setEditor.yaml = setEditor.toYaml();
    if (!setEditor.host.contains(document.activeElement) && (!setEditor.dirty || !setEditor.host.firstChild)) setEditor.render();
  } else if (managed && !managed.io) {
    const yaml = ['device:', `  name: ${p.name}`, `  app: ${r ? r.app : p.app || ''}`, `  version: ${r ? r.version : ''}`];
    const lines = connectedText(s);
    if (lines) yaml.push('# connected: ' + lines);
    setHtml($('#noIo'), `<p class="sub">${t('readOnlyYaml')}</p>${yamlEditor(yaml.join('\n'), '', '120px')}
      <div class="actions"><a class="button text" href="${esc(portalUrl(p))}">${t('openPage')} ${icon('open')}</a></div>`);
  }
  $('#ioEditor').hidden = !(managed && managed.io);
  const files = firmwareFiles(r ? r.app : p.app).sort((a, b) => newer(fileVersion(a), fileVersion(b)) ? -1 : 1);
  setHtml($('#dFirmware'), `<h3>${t('firmware')}</h3><div class="row" style="margin-top:8px"><div class="label">${t('running')}</div><div>${r ? esc(appTitle(r.app) + ' ' + r.version) : '–'}</div></div>
    ${files.length ? `<div class="row"><label class="field" style="flex:1"><span>${t('installFile')}</span><select id="fwPick">${files.map(f => `<option>${esc(f)}</option>`).join('')}</select></label>
      <button class="pri" onclick="updateProxy('${p.id}', $('#fwPick').value, true)" ${state.job.running ? 'disabled' : ''}>${t('install')}</button></div>`
      : `<div class="sub" style="margin-top:12px">${t('noFirmware')}</div>`}
    <div class="row"><div class="label">${t('nightUpdates')}<div class="sub">${t('nightUpdatesHelp', String(state.settings.night_hour ?? 3).padStart(2, '0'))}</div></div>
      <label class="switch"><input type="checkbox" aria-label="${t('nightUpdates')}" ${p.auto_update ? 'checked' : ''} onchange="setAutoUpdate('${p.id}', this.checked)"></label></div>`);
  const token = shownTokens[p.id];
  setHtml($('#dInfo'), `<h3>${t('info')}</h3><div class="row" style="margin-top:8px"><div class="label">${t('address')}<div class="sub mono">${esc(p.host)}</div></div>
      <a class="button text" href="${esc(portalUrl(p))}">${t('openPage')} ${icon('open')}</a></div>
    ${r ? `<div class="row"><div class="label">${t('network')}<div class="sub">${esc(r.net)}</div></div></div>` : ''}
    ${s && !s.ok && !s.auth ? `<div class="row"><div class="label">${t('notReachable')}<div class="sub mono">${esc(s.error || '')}</div></div></div>` : ''}
    ${s && s.auth ? `<div class="row"><div class="label warnText">${t('keyRefusedText')}</div><button class="pri" onclick="relinkDevice('${esc(p.host)}')">${t('linkAgain')}</button></div>` : ''}
    <div class="row"><div class="label">${t('key')}<div class="sub mono">${token ? esc(token) : '••••••••••••••••'}</div></div>
      <button class="text" onclick="toggleToken('${p.id}')">${token ? t('hide') : t('show')}</button>
      ${token ? `<button class="text" onclick="copyToken('${p.id}')">${t('copy')}</button>` : ''}</div>
    ${s && s.io && s.io.ble_pairing !== undefined && s.io.bluetooth !== 'none' ? `<div class="row"><div class="label">${t('blePairing')}<div class="sub">${t('blePairingHelp')}</div></div>
      <label class="switch"><input type="checkbox" aria-label="${t('blePairing')}" ${blePairingShown(p.id, s.io) ? 'checked' : ''} onchange="setBlePairing('${p.id}', this.checked)"></label></div>
      <div class="row"><div class="label">Bluetooth</div><div class="sub">${esc(s.io.ble_pairing ? t('blePairingOn') + ' · ' : '')}${esc(t('ble_' + s.io.bluetooth) || s.io.bluetooth)}</div></div>` : ''}
    ${s && s.io && s.io.model !== undefined ? `<div class="row"><div class="label">${t('model')}<div class="sub">${esc(s.io.model || t('modelUnset'))}</div><div class="sub">${t('modelHelp')}</div></div>
      <button class="text" onclick="setModel('${p.id}')">${t('change')}</button></div>` : ''}
    ${r ? `<div class="row"><div class="label">${t('shareDevice').replace('…', '')}<div class="sub">${t('shareIntro')}</div></div>
      <button onclick="shareDevice('${p.id}')">${t('shareDevice')}</button></div>` : ''}
    ${r && !state.standalone ? `<div class="row"><div class="label">${t('addToHa')}<div class="sub">${t('addToHaHelp')}</div></div>
      <button onclick="addToHa('${p.id}')" ${state.job.running ? 'disabled' : ''}>${t('addToHaBtn')}</button></div>` : ''}
    <div class="actions"><button class="plain" onclick="renameProxy('${p.id}')">${t('rename')}</button><span class="grow"></span>
      <button class="warn" onclick="forgetProxy('${p.id}')">${t('forget')}</button></div>`);
}

// Pairing over Bluetooth on the device; it restarts to use it
// Chosen here, in effect after the restart: kept until the device runs with it
// (firmware from before 0.1.37 reports only how it runs, not what was chosen)
const blePairingWanted = {};
async function setBlePairing(id, on) {
  if (!await confirmAction('Change Bluetooth pairing?', t('confirmBlePairing', on), on ? 'Enable pairing' : 'Disable pairing')) { render(); return; }
  let reply = '';
  try { reply = await proxyCommand(id, `pairing ble ${on ? 'on' : 'off'}`); } catch (e) { reply = e.message; }
  if (!reply.startsWith('ok')) { toast(reply.trim() || t('notReachable')); render(); return; }
  blePairingWanted[id] = on;
  render();
  try { await proxyCommand(id, 'reboot'); } catch (e) {}
  for (const wait of [15000, 45000, 90000]) setTimeout(loadStatuses, wait);
}
function blePairingShown(id, io) {
  if (blePairingWanted[id] !== undefined && !!io.ble_pairing === blePairingWanted[id]) delete blePairingWanted[id];
  return !!(io.ble_pairing_saved ?? blePairingWanted[id] ?? io.ble_pairing);
}

// Sharing a device with another app: the device makes a one-time code
// ("matter share", valid 10 minutes) and opens a window for it. Apple Home
// cannot be started with a code from a web page: copy it, then open Home.
let shareId = null, shareTimer = 0, shareData = null, toastTimer = 0;
function toast(text) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); }
  // Inside an open dialog, or it sits behind its backdrop
  const host = $('dialog[open]') || document.body;
  if (el.parentNode !== host) host.appendChild(el);
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
}
const isApple = () => /iPhone|iPad|Macintosh/.test(navigator.userAgent);
function copyPlain(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;opacity:0';
  const host = $('#shareDlg').open ? $('#shareDlg') : document.body;
  host.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) {}
  host.removeChild(area);
  if (!ok && navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
}
async function shareDevice(id) {
  $$('details.more').forEach(d => { d.open = false; });
  const p = state.proxies.find(x => x.id === id);
  shareId = id; shareData = null;
  $('#shareTitle').textContent = t('shareTitle', p ? p.name : '');
  setHtml($('#shareBody'), `<p class="sub">${t('shareIntro')}</p><div class="cardwork"><div class="sub">${t('shareMaking')}</div><div class="track indef"><i></i></div></div>`);
  if (!$('#shareDlg').open) $('#shareDlg').showModal();
  let reply = '';
  try { reply = (await proxyCommand(id, 'matter share')).trim(); } catch (e) { reply = 'error: ' + e.message; }
  if (shareId !== id) return;
  if (!reply.startsWith('{')) {
    const old = /unknown command|usage/i.test(reply);
    setHtml($('#shareBody'), `<p class="sub">${t('shareIntro')}</p><p class="warnText">${esc(old ? t('shareOld') : reply.replace(/^error: /, ''))}</p>`);
    return;
  }
  shareData = JSON.parse(reply);
  // The controllers it has now: one more once the code is used
  try { shareData.fabricsBefore = (JSON.parse(await proxyCommand(id, 'matter json')).fabrics || []).length; } catch (e) {}
  if (shareId !== id) return;
  renderShareDlg();
}
function renderShareDlg() {
  const s = shareData, n = s.qr_size;
  const code = s.manual.replace(/^(\d{4})(\d{3})(\d{4})$/, '$1-$2-$3');
  setHtml($('#shareBody'), `<p class="sub">${t('shareIntro')}</p>
    <div class="sharebox">${n ? `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" role="img" aria-label="${esc(s.qr)}"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path fill="#000" d="${s.qr_path}"/></svg>` : ''}
      <div><div class="sub">${t('shareCodeLabel')}</div><div class="sharecode">${esc(code)}</div><div class="sub" id="shareLeftTxt"></div></div></div>
    <p class="sub">${t('shareHowApple')}</p>
    <div class="actions"><button class="text" onclick="stopShare()">${t('shareStopBtn')}</button><span class="grow"></span>
      ${canShareApp() ? `<button onclick="shareApple()">${t(shareAppLabel())}</button>` : ''}
      <button class="pri" onclick="copyPlain(shareData.manual);toast(t('shareCopiedToast'))">${t('shareCopyBtn')}</button></div>`);
  let left = s.left;
  clearInterval(shareTimer);
  const tick = () => {
    const el = $('#shareLeftTxt');
    if (el) el.textContent = t('shareLeftLabel', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
    if (left <= 0) { clearInterval(shareTimer); shareEnded(); return; }
    if (left % 3 === 0 && left < s.left) checkShare();
    left--;
  };
  tick();
  shareTimer = setInterval(tick, 1000);
}
// Paired meanwhile, or ran out: the device no longer reports the code
async function checkShare() {
  const id = shareId;
  try {
    const m = JSON.parse(await proxyCommand(id, 'matter json'));
    if (shareId !== id || m.share) return;
    clearInterval(shareTimer);
    const added = shareData && shareData.fabricsBefore !== undefined && (m.fabrics || []).length > shareData.fabricsBefore;
    if (added) {
      // Paired with the code: nothing left to do here
      const p = state.proxies.find(x => x.id === id);
      $('#shareDlg').close();
      toast(t('shareAdded', p ? p.name : ''));
      loadStatuses();
    } else shareEnded();
  } catch (e) {}
}
function shareEnded() {
  setHtml($('#shareBody'), `<p class="sub">${t('shareGone')}</p><div class="actions"><span class="grow"></span>
    <button class="pri" onclick="shareDevice('${shareId}')">${t('shareNew')}</button></div>`);
  loadStatuses();
}
// The Home Assistant app around this page (iOS or Android): the page is on
// Home Assistant's own address, so its frontend can hand the code to the app,
// which shows Apple Home's own window (Android: a chooser of apps), as Home
// Assistant's "Share device" does. null in a plain browser.
function haApp() {
  try {
    const ha = window.top.document.querySelector('home-assistant');
    const ext = ha && ha.hass && ha.hass.auth && ha.hass.auth.external;
    const c = ext && ext.config;
    if (!c) return null;
    if (c.canShareMatterDeviceToAppleHome) return {ext, target: 'apple_home'};
    if (c.canShareMatterDeviceToOtherApps) return {ext, target: 'app_chooser'};
  } catch (e) {}
  return null;
}
// The passcode of the one-time code: from the firmware, or (older firmware)
// out of the 11-digit code, where it sits in digits 2-6 and 7-10
function sharePasscode(s) {
  if (s.passcode) return s.passcode;
  const d = s.manual.replace(/\D/g, '');
  return parseInt(d.slice(6, 10), 10) * 16384 + (parseInt(d.slice(1, 6), 10) % 16384);
}
async function shareToApp(s, name, onCopy) {
  const app = haApp();
  if (app && (app.target === 'apple_home' || s.discriminator != null)) {
    const payload = {setup_qr_code: s.qr, setup_pin_code: sharePasscode(s), device_name: name, remaining_seconds: s.left};
    if (s.discriminator != null) payload.discriminator = s.discriminator;
    try { await app.ext.sendMessage({type: 'matter/share_device', payload}); }
    catch (e) { if (!e || e.code !== 'canceled') toast((e && e.message) || String(e)); }
    return;
  }
  onCopy();  // a plain browser: copy the code, and on an Apple device open Home
  if (/iPhone|iPad|Macintosh/.test(navigator.userAgent)) setTimeout(() => { location.href = 'com.apple.home://'; }, 600);
}
const shareAppLabel = () => { const app = haApp(); return app && app.target === 'app_chooser' ? 'shareOtherBtn' : 'shareAppleBtn'; };
const canShareApp = () => !!haApp() || /iPhone|iPad|Macintosh/.test(navigator.userAgent);
function shareApple() {
  const p = state.proxies.find(x => x.id === shareId);
  shareToApp(shareData, p ? p.name : '', () => { copyPlain(shareData.manual); toast(t('shareAppleToast')); });
}
async function stopShare() {
  try { await proxyCommand(shareId, 'matter close'); } catch (e) {}
  closeShare();
}
function closeShare() {
  clearInterval(shareTimer);
  shareId = null;
  $('#shareDlg').close();
}
$('#shareDlg').addEventListener('close', () => { clearInterval(shareTimer); shareId = null; });

// Not in any Matter app yet (no controller): it works only from here and its page
const notInMatter = s => !!(s && s.ok && s.device && s.device.fabrics === 0 && !running(s)?.config);

// Adding a device to Matter: Home Assistant in one go from here, or the
// pairing code for Apple Home, Google Home or another app. Offered when a
// new device is linked and on every card of a device no app controls yet.
function openMatterWizard(id) {
  $$('details.more').forEach(d => { d.open = false; });
  const p = state.proxies.find(x => x.id === id);
  clearInterval(shareTimer);
  shareId = id; shareData = null;
  $('#shareTitle').textContent = t('matterTitle', p ? p.name : '');
  setHtml($('#shareBody'), `<p class="sub">${t('matterIntro')}</p><div class="choices">
    ${state.standalone ? '' : choice(false, 'link', t('matterHa'), t('matterHaHelp'), `matterToHa('${id}')`, state.job.running ? 'disabled' : '')}
    ${choice(false, 'share', t('matterOther'), t('matterOtherHelp'), `matterCode('${id}')`)}</div>`);
  if (!$('#shareDlg').open) $('#shareDlg').showModal();
}
async function matterToHa(id) {
  closeShare();
  await addToHa(id, true);
  toast(t('matterStarted'));
}
async function matterCode(id) {
  setHtml($('#shareBody'), `<div class="cardwork"><div class="sub">${t('shareMaking')}</div><div class="track indef"><i></i></div></div>`);
  let m = null;
  try { m = JSON.parse(await proxyCommand(id, 'matter json')); } catch (e) {}
  if (shareId !== id) return;
  if (!m || !m.manual) { setHtml($('#shareBody'), `<p class="warnText">${t('matterCodeNone')}</p>`); return; }
  shareData = {qr: m.qr, manual: m.manual, qr_size: m.qr_size, qr_path: m.qr_path};
  const n = m.qr_size, code = m.manual.replace(/^(\d{4})(\d{3})(\d{4})$/, '$1-$2-$3');
  setHtml($('#shareBody'), `<p class="sub">${t('matterCodeHow')}</p>
    <div class="sharebox">${n ? `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" role="img" aria-label="${esc(m.qr)}"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path fill="#000" d="${m.qr_path}"/></svg>` : ''}
      <div><div class="sub">${t('matterCodeLabel')}</div><div class="sharecode">${esc(code)}</div></div></div>
    <div class="actions"><button class="plain" onclick="openMatterWizard('${id}')">${t('back')}</button><span class="grow"></span>
      ${canShareApp() ? `<button onclick="shareApple()">${t(shareAppLabel())}</button>` : ''}
      <button class="pri" onclick="copyPlain(shareData.manual);toast(t('shareCopiedToast'))">${t('shareCopyBtn')}</button></div>`);
}

// Into Home Assistant's Matter fabric, next to Apple Home or another controller
async function addToHa(id, confirmed = false) {
  if (!confirmed && !await confirmAction('Add to Home Assistant?', t('confirmAddToHa'), 'Add device')) return;
  await api(`api/proxy/${id}/add_to_ha`, {});
  logOpen = true;
  refresh();
}

// Switch an output now, to find out what is on which pin
async function testOutput(id, slot, on) {
  try { await proxyCommand(id, `io test ${slot} ${on ? 'on' : 'off'}`); } catch (e) { toast(e.message); return; }
  try { statuses[id] = await api(`api/proxy/${id}/status`); } catch (e) {}
  render();
}

async function setAutoUpdate(id, on) {
  await api(`api/proxy/${encodeURIComponent(id)}/auto`, {on});
  refresh();
}

async function toggleToken(id) {
  if (shownTokens[id]) delete shownTokens[id];
  else shownTokens[id] = (await api(`api/proxy/${id}/token`)).token;
  render();
}
async function copyToken(id) {
  try { await navigator.clipboard.writeText(shownTokens[id]); } catch (e) {}
}

function rowsFromIo(io, connections = io.draft) {
  return connections.filter(d => d.type !== 'none')
    .map(d => ({slot: d.index, type: d.type, pin: isBle(d.type) ? 0 : d.pin, pin2: d.pin2, inverted: d.inverted, name: d.name,
      code: d.code || '', mac: d.mac || '', number: d.number || 0, number2: d.number2 || 0, power: d.power || 'off', off_after: d.off_after || 0,
      controls: d.controls === undefined ? null : d.controls,
      group: d.group ? ((io.groups || [])[d.group - 1] || `Group ${d.group}`) : ''}));
}
// Groups in the order the firmware numbers them: by their first connection
const groupNames = rows => [...new Set([...rows].sort((a, b) => a.slot - b.slot).map(r => r.group).filter(Boolean))];
const MIN_GROUPS = '0.1.13';

// One YAML format everywhere (device, config, recipe, wizard): the spec of
// tools/mb_generate.py, checked by the add-on with the generator itself
function specYaml(name, rows, components = [], drivers = [], rules = [], ble = null, device = null) {
  const lines = ['device:', `  name: ${name}`, `  app: ${device?.app || 'generic'}`];
  if (device) lines.push(`  board: ${device.board}`, `  version: ${device.version}`);
  if (device?.app === 'octo_bridge' && device.packetDefaults) {
    const edits = Object.entries(device.packets).map(([key, value]) => [key, packetHex(value)])
      .filter(([key, value]) => value !== device.packetDefaults[key]);
    if (edits.length) lines.push('', 'octo_packets:', ...edits.map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`));
  }
  lines.push('', 'connections:');
  for (const r of rows) {
    const d = connectionDriver(r.type, drivers);
    lines.push(`  - slot: ${r.slot}`, `    type: ${r.type}`);
    if (isBle(r.type)) lines.push(`    mac: ${r.mac}`); else if (!d || d.pins > 0) lines.push(`    pin: ${r.pin}`);
    if (r.type === 'sht4x') lines.push(`    scl: ${r.pin2}`);
    if (d && d.pins === 2) lines.push(`    pin2: ${r.pin2}`);
    if (d?.number) lines.push(`    number: ${r.number || 0}`);
    if (d?.number2) lines.push(`    number2: ${r.number2 || 0}`);
    if (isIr(r.type)) lines.push(`    code: ${r.code}`);
    if (r.inverted) lines.push('    inverted: true');
    if (optOutput(r.type, d) && r.power && r.power !== 'off') lines.push(`    power: ${r.power}`);
    if (optOutput(r.type, d) && r.off_after) lines.push(`    off_after: ${r.off_after}`);
    if (optControl(r.type, d) && r.controls !== null && r.controls !== undefined) lines.push(`    controls: ${r.controls}`);
    if (r.group) lines.push(`    group: ${r.group}`);
    lines.push(`    name: ${r.name || (d ? d.title : TEXT.types[r.type])}`);
  }
  if (components.length) lines.push('', 'components:', ...components.map(c => `  - source: ${c.source}`));
  if (ble) {
    lines.push('', 'bluetooth_device:');
    if (ble.address) lines.push(`  address: ${ble.address}`, ...(ble.address_type === 'random' ? ['  address_type: random'] : []));
    lines.push(`  service: ${ble.service}`, `  characteristic: ${ble.characteristic}`, `  write: ${ble.write}`, `  idle: ${ble.idle}`);
    if (ble.setup?.length) {
      lines.push('  setup:');
      for (const {type, ...fields} of ble.setup) {
        lines.push(`    - type: ${type}`);
        for (const [key, value] of Object.entries(fields)) lines.push(`      ${key}: ${JSON.stringify(value)}`);
      }
    } else if (ble.pair) lines.push('  pair: true');
    lines.push('  commands:');
    for (const c of ble.commands) {
      lines.push(`    - label: ${c.label}`, `      bytes: "${c.bytes}"`);
      if (c.times > 1) lines.push(`      times: ${c.times}`, `      gap: ${c.gap}`);
      if (c.finish) lines.push(`      finish: "${c.finish}"`, `      finish_gap: ${c.finish_gap || 0}`);
    }
  }
  lines.push(...rulesYaml(rules));
  return lines.join('\n') + '\n';
}

async function parseSpec(text) {
  const r = await api('api/specs', {text, check_only: true});
  if (!r.spec) throw new Error(r.error || 'not valid');
  return {name: r.spec.name, device: {app: r.spec.app, board: r.spec.board, version: r.spec.version,
    packets: r.spec.firmware_packets, packetDefaults: r.spec.firmware_defaults, packetBuild: r.spec.packet_build}, rows: rowsOf(r.spec.connections), components: (r.spec.components || []).map(c => ({source: c.source})),
    drivers: r.spec.drivers || [], rules: r.spec.rules || [], ble: r.spec.bluetooth_device || null};
}

// ---------------------------------------------------------------- Bluetooth device
// A Bluetooth LE device the ESP32 sends commands to (firmware "bledev"): a
// bed, a fan, a blind. Where to write and up to 8 commands are the same for
// everyone with that device, so they are part of a config or recipe; each
// command can be a connection ("Bluetooth command"). The first message after
// connecting (a PIN) is set on the device's own page, never here.
const BLE_COMMANDS_MAX = 8;
const bleUuidIs = (value, short) => [short, `0000${short}-0000-1000-8000-00805F9B34FB`].includes(value);
const BLE_STEP_TYPES = {pair: 'Pair and encrypt', discover: 'Discover main characteristic', delay: 'Wait a fixed time',
  subscribe: 'Subscribe', write: 'Write', read: 'Read', wait: 'Wait for notification'};
const OCTO_BLE_SETUP = [
  {type:'discover', ms:5000},
  {type:'subscribe', ms:5000},
  {type:'write', ms:3000, bytes:'20430004', secret:'bed_pin', encoding:'digits',
    frame:'40', checksum:'negative-sum8', escape_byte:'3C', escapes:'40013C024F034104'},
  {type:'wait', ms:4000, expect:'40214300011A0140', reject:'40214300011B0040'},
];
const bleHex = v => String(v).replace(/[\s:-]/g, '').toUpperCase();
const groupHex = value => value.match(/.{1,2}/g)?.join(' ') || '';
const packetHex = value => value.replace(/\s/g, '').toUpperCase();
function formatHexInput(input, normalize, event) {
  const raw = input.value;
  if (event.isComposing) return raw;
  const value = groupHex(normalize(raw));
  if (value !== raw) {
    // Keep the caret next to the same byte when spacing changes.
    const position = index => {
      const count = normalize(raw.slice(0, index)).length;
      return count + Math.floor(Math.max(0, count - 1) / 2);
    };
    const start = position(input.selectionStart), end = position(input.selectionEnd);
    input.value = value;
    input.setSelectionRange(start, end);
  }
  return value;
}
const hexOfText = text => Array.from(new TextEncoder().encode(text), b => b.toString(16).padStart(2, '0')).join('');
// Octo beds: the remote's packets, framed and checksummed
function octoPacket(c0, c1, data = []) {
  const summed = [0x40, c0, c1, (data.length >> 8) & 255, data.length & 255, ...data, 0x40];
  const checksum = (((summed.reduce((a, b) => a + b, 0) & 255) ^ 0xFF) + 1) & 255;
  const escape = {0x40: 1, 0x3C: 2, 0x4F: 3, 0x41: 4}, out = [0x40];
  for (const b of [c0, c1, summed[3], summed[4], checksum, ...data]) { if (b in escape) out.push(0x3C, escape[b]); else out.push(b); }
  out.push(0x40);
  return out.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}
const BLE_TEMPLATES = {
  octo: {title: 'Octo bed', icon: icon('bed'), description: 'bleOctoPreset', service: 'FFE0', characteristic: 'FFE1', write: 'no-response', idle: 25,
    commands: [['Head up', octoPacket(2, 0x70, [2]), 8, 375], ['Head down', octoPacket(2, 0x71, [2]), 8, 375],
      ['Legs up', octoPacket(2, 0x70, [4]), 8, 375], ['Legs down', octoPacket(2, 0x71, [4]), 8, 375],
      ['Both up', octoPacket(2, 0x70, [6]), 8, 375], ['Both down', octoPacket(2, 0x71, [6]), 8, 375],
      ['Stop', octoPacket(2, 0x73), 1, 0], ['Light on', octoPacket(0x20, 0x72, [0, 1, 2, 1, 1, 1, 1, 1]), 1, 0]]},
  // SwitchBot LED Strip Light BLE API (W1701100), command 0x570F4901.
  switchbotStrip: {
    title: 'SwitchBot LED Strip Light', icon: typeIcon('led'), description: 'bleSwitchBotStripPreset',
    service: 'CBA20D00-224D-11E6-9FB8-0002A5D5C51B', characteristic: 'CBA20002-224D-11E6-9FB8-0002A5D5C51B',
    write: 'no-response', idle: 8,
    commands: [
      ['Turn on', '570F490101', 1, 0],
      ['Turn off', '570F490102', 1, 0],
      ['Red', '570F490116FF0000', 1, 0],
      ['Green', '570F49011600FF00', 1, 0],
      ['Blue', '570F4901160000FF', 1, 0],
      ['Brightness 50%', '570F49011432', 1, 0],
    ],
  },
};
const bleEmpty = () => ({address: '', address_type: 'public', service: '', characteristic: '', write: 'response', idle: 30, commands: []});
// From the device ("bledev json"): null when nothing is set
function bleFromDevice(d) {
  let last = -1;
  d.commands.forEach((c, i) => { if (c.bytes) last = i; });
  if (!d.service && !d.characteristic && !d.mac && last < 0) return null;
  return {address: d.mac || '', address_type: d.random ? 'random' : 'public', service: d.service, characteristic: d.characteristic,
    write: d.no_response ? 'no-response' : 'response', idle: d.idle, ...(d.pair ? {pair: true} : {}), ...(d.setup?.length ? {setup: d.setup} : {}),
    commands: d.commands.slice(0, last + 1).map(c => ({label: c.label, bytes: c.bytes, times: c.times || 1, gap: c.gap || 0,
      ...(c.finish ? {finish: c.finish, finish_gap: c.finish_gap || 0} : {})}))};
}
// The commands that turn the device's Bluetooth device into this one
function requireBedFirmware(deviceBle, configuredBle) {
  if (configuredBle?.setup?.length && !Array.isArray(deviceBle?.setup)) {
    throw new Error('Update the generic ESP32-C6 firmware to use Bluetooth connection steps.');
  }
  if ((configuredBle?.pair || configuredBle?.commands.some(c => c.finish)) && typeof deviceBle?.pair !== 'boolean') {
    throw new Error('Update the generic ESP32-C6 firmware to use this Bluetooth configuration.');
  }
}

function bleLines(before, after) {
  if (!after) return [];
  const b = before || bleEmpty(), lines = [];
  if (after.service !== b.service) lines.push(`bledev service ${after.service}`);
  if (after.characteristic !== b.characteristic) lines.push(`bledev characteristic ${after.characteristic}`);
  if (after.write !== b.write) lines.push(`bledev write ${after.write}`);
  if (after.idle !== b.idle) lines.push(`bledev idle ${after.idle}`);
  if (JSON.stringify(after.setup || []) !== JSON.stringify(b.setup || [])) lines.push(`bledev setup ${JSON.stringify(after.setup || [])}`);
  if (Boolean(after.pair) !== Boolean(b.pair)) lines.push(`bledev pair ${after.pair ? 'on' : 'off'}`);
  if (after.address && (after.address !== b.address || after.address_type !== b.address_type)) lines.push(`bledev target ${after.address} ${after.address_type}`);
  after.commands.forEach((c, i) => {
    const finish = c.finish ? ` ${c.finish} ${c.finish_gap || 0}` : '';
    if (JSON.stringify(c) !== JSON.stringify(b.commands[i])) lines.push(`bledev cmd ${i} ${c.bytes} ${c.times} ${c.gap} ${hexOfText(c.label)}${finish}`);
  });
  for (let i = after.commands.length; i < b.commands.length; i++) if (b.commands[i].bytes) lines.push(`bledev clear ${i}`);
  return lines;
}

function connectionPins(row, drivers) {
  const count = connectionDriver(row.type, drivers)?.pins ?? (isBle(row.type) ? 0 : row.type === 'sht4x' ? 2 : 1);
  return [row.pin, row.pin2].slice(0, count);
}

function sameConnectionPins(before, after, drivers) {
  return connectionPins(before, drivers).join(',') === connectionPins(after, drivers).join(',');
}

function sameConnection(before, after, drivers) {
  return sameConnectionPins(before, after, drivers) &&
    ['type', 'name', 'inverted', 'code', 'mac', 'number', 'power', 'off_after', 'controls', 'group']
      .every(key => before[key] === after[key]) && (before.number2 || 0) === (after.number2 || 0);
}

function configurationReview(io, rows, name, drivers, connections, bluetooth = [], rules = []) {
  const before = rowsFromIo(io, io.slots || io.draft);
  const after = new Map(rows.map(r => [r.slot, r]));
  const previous = new Map(before.map(r => [r.slot, r]));
  const label = r => r.name || drivers.find(d => d.type === r.type)?.title || TEXT.types[r.type] || r.type;
  const pins = r => connectionPins(r, drivers).map(pin => `GPIO ${pin}`).join(' and ');
  const changes = [];
  for (const row of rows) {
    const old = previous.get(row.slot);
    const where = pins(row);
    if (!old) changes.push(`Add ${label(row)}${where ? ` on ${where}` : ''}`);
    else if (old.type !== row.type) changes.push(`Replace ${label(old)} with ${label(row)}${where ? ` on ${where}` : ''}`);
    else {
      if (!sameConnectionPins(old, row, drivers)) changes.push(`Move ${label(old)} from ${pins(old)} to ${where}`);
      if (old.name !== row.name) changes.push(`Rename ${label(old)} to ${label(row)}`);
      if (!sameConnection({...old, pin: row.pin, pin2: row.pin2, name: row.name}, row, drivers)) changes.push(`Update settings for ${label(row)}`);
    }
  }
  for (const old of before) if (!after.has(old.slot)) changes.push(`Remove ${label(old)}`);
  const pending = connections.some(line => line.startsWith('io '));
  const restart = pending && io.slots ? changes.length > 0 : io.changed || pending;
  if (!changes.length && (pending || restart)) {
    changes.push(restart ? 'Apply saved connection changes' : 'Update the saved draft to match the running connections');
  }
  if (name && name !== io.name) changes.push(`Rename device to ${name}`);
  if (bluetooth.length) changes.push('Update Bluetooth device settings or commands');
  if (rules.length) changes.push('Update automation rules');
  return {changes, restart};
}

function reviewConfiguration(name, changes, restart) {
  const message = restart
    ? t('restartHelp')
    : t('directHelp');
  return actionDialog(t('applyConfigTitle', name), message, t('applyDevice'), null, changes);
}

// The commands that turn a device's draft into these connections and name
function diffLines(io, rows, name, drivers = []) {
  const before = new Map(rowsFromIo(io).map(r => [r.slot, r]));
  const lines = [], groups = groupNames(rows);
  const after = new Map(rows.map(r => [r.slot, r]));
  for (const [slot, old] of before) {
    const next = after.get(slot);
    if (!next || old.type !== next.type || !sameConnectionPins(old, next, drivers)) lines.push(`io clear ${slot}`);
  }
  for (const r of rows) {
    const old = before.get(r.slot);
    if (old && sameConnection(old, r, drivers)) continue;
    const d = connectionDriver(r.type, drivers);
    const where = d ? [d.pins > 0 ? r.pin : null, d.pins > 1 ? r.pin2 : null, d.number ? `n=${r.number || 0}` : null,
      d.number2 ? `n2=${r.number2 || 0}` : null].filter(x => x !== null).join(' ')
      : isBle(r.type) ? r.mac : r.type === 'sht4x' ? `${r.pin} ${r.pin2}` : isIr(r.type) ? `${r.pin} ${r.code}` : `${r.pin}`;
    const options = [optOutput(r.type, d) && r.power && r.power !== 'off' ? `power=${r.power}` : null,
      optOutput(r.type, d) && r.off_after ? `off_after=${r.off_after}` : null,
      optControl(r.type, d) && r.controls !== null && r.controls !== undefined ? `controls=${r.controls}` : null,
      r.group || (old && old.group) ? `group=${groups.indexOf(r.group) + 1}` : null].filter(Boolean);
    lines.push(`io set ${r.slot} ${r.type} ${where}${r.inverted && !isIr(r.type) && !isBle(r.type) ? ' inverted' : ''}${options.map(o => ' ' + o).join('')} ${(r.name || TEXT.types[r.type]).trim().replace(/\s+/g, ' ')}`);
  }
  groups.forEach((g, k) => { if ((io.groups || [])[k] !== g) lines.push(`io group ${k + 1} ${g}`); });
  if (name && name !== io.name) lines.push(`name ${name}`);
  return lines;
}
async function sendLines(id, lines) {
  for (const line of lines) {
    const reply = await proxyCommand(id, line);
    if (!reply.startsWith('ok')) throw new Error(reply.trim());
  }
}

function showManageState() {
  const io = managed.io;
  const editing = $('#mSave').classList.contains('pri');
  $('#mSave').disabled = io.trial > 0;
  $('#mBleTest').hidden = !managed.ble || !managed.bleTestSupported;
  $('#mBleTest').disabled = editing || deviceBusy || io.trial > 0;
  $('#mDeploy').hidden = !editing || io.trial > 0;
  $('#mApply').hidden = editing || !io.changed || io.trial > 0;
  $('#mConfirm').hidden = !(io.trial > 0);
  if (io.trial > 0) note(t('trialLeft', io.trial));
  else if (io.problem) note(io.problem);  // what the device could not use at start
}
function note(text) { $('#mNotice').textContent = text; $('#mNotice').hidden = false; }

async function saveManage() {
  if (deviceBusy || !managed?.io || managed.io.trial > 0) return;
  deviceBusy = true;
  try { return await saveManageNow(); }
  catch (e) { $('#mError').textContent = e.message; $('#mError').hidden = false; }
  finally { deviceBusy = false; }
}
async function saveManageNow(review = false) {
  $('#mError').hidden = true;
  let spec;
  try { spec = await devEditor.get(); }
  catch (e) { $('#mError').textContent = e.message; $('#mError').hidden = false; return; }
  const missing = missingType(spec.rows, managed.io.drivers);
  if (missing) { $('#mError').textContent = t('missingComponent', missing); $('#mError').hidden = false; return; }
  if (tooOld(running(statuses[managed.id]), spec.rows)) {
    $('#mError').textContent = t('firmwareTooOld', MIN_NEW_TYPES); $('#mError').hidden = false; return;
  }
  const fw = running(statuses[managed.id]);
  if (spec.rows.some(r => r.group) && fw && newer(MIN_GROUPS, fw.version)) {
    $('#mError').textContent = t('groupsTooOld', MIN_GROUPS); $('#mError').hidden = false; return;
  }
  if (spec.ble && managed.ble === undefined) { $('#mError').textContent = t('bleNotHere'); $('#mError').hidden = false; return; }
  // Refresh persisted values so a retry after a partially completed write only sends the remaining changes.
  managed.io = JSON.parse(await proxyCommand(managed.id, 'io json')).io;
  if (managed.io.trial > 0) { showManageState(); return; }
  if (managed.ble !== undefined) {
    const deviceBle = JSON.parse(await proxyCommand(managed.id, 'bledev json')).bledev;
    requireBedFirmware(deviceBle, spec.ble);
    managed.ble = bleFromDevice(deviceBle);
  }
  if (managed.rules) managed.rules = JSON.parse(await proxyCommand(managed.id, 'rule json'));
  // The Bluetooth device first: its commands must be there for the connections that use them
  const io = managed.io, drivers = devEditor.drivers;
  const bluetooth = bleLines(managed.ble, spec.ble);
  const connections = diffLines(io, spec.rows, spec.name, drivers);
  const rules = managed.rules ? ruleLines(managed.rules.rules, spec.rules || []) : [];
  const lines = [...bluetooth, ...connections, ...rules];
  if (review && (lines.length || io.changed)) {
    const name = state.proxies.find(p => p.id === managed.id)?.name || io.name;
    const {changes, restart} = configurationReview(io, spec.rows, spec.name, drivers, connections, bluetooth, rules);
    if (!await reviewConfiguration(name, changes, restart)) return;
  }
  try { await sendLines(managed.id, lines); }
  catch (e) { $('#mError').textContent = e.message; $('#mError').hidden = false; return; }
  managed.io = JSON.parse(await proxyCommand(managed.id, 'io json')).io;
  if (managed.ble !== undefined) managed.ble = bleFromDevice(JSON.parse(await proxyCommand(managed.id, 'bledev json')).bledev);
  if (managed.rules) try { managed.rules = JSON.parse(await proxyCommand(managed.id, 'rule json')); } catch (e) {}
  devEditor.clock = managed.rules ? managed.rules.clock : null;
  devEditor.load(managed.io.name, rowsFromIo(managed.io), managed.io.pins, managed.rules ? managed.rules.rules : [], managed.ble);
  $('#mSave').classList.remove('pri');
  clearDraft(devEditor);
  $('#recipeNotice').hidden = true;
  showManageState();
  note(lines.length ? t('saved') : t('unchanged'));
  renderDevicePanel();
  return true;
}

async function saveAsConfig(clone = false) {
  $('#mError').hidden = true;
  try {
    const spec = await devEditor.get();
    let name = spec.name;
    if (clone) {
      name = await actionDialog(t('cloneTitle'), t('cloneHelp'), t('next'), `${name.slice(0, 16).trim()} ${t('cloneSuffix')}`);
      if (!name) return null;
    }
    const app = running(statuses[openId])?.app;
    const board = {esp32: 'esp32', esp32c3: 'esp32-c3'}[chipOfFile(app)];
    const device = board ? {board, version: '0.1.0'} : null;
    const text = recipeHeader(devEditor.originalYaml) + specYaml(name, spec.rows, [], devEditor.drivers, spec.rules || [], spec.ble, device);
    const r = await api('api/specs', {text, create_only: clone});
    if (r.error) throw new Error(clone && r.error.includes('already exists') ? t('cloneBusy') : r.error);
    note(t('configSaved', r.spec.name));
    invalidateSpecs();
    return r.spec.slug;
  } catch (e) { $('#mError').textContent = t('yamlError', e.message); $('#mError').hidden = false; }
  return null;
}
// The same connections on another ESP32: saved as a recipe, then its install
async function copyToNewBoard() {
  if (!pageTask) return;
  const slug = await saveAsConfig(true);
  if (!slug || !await canLeaveTask()) return;
  completeWizard(() => useConfig(slug, false, true));
}

// A recipe in one go: into the draft, then a restart with it on trial
async function saveAndApply() {
  if (deviceBusy || !managed?.io || managed.io.trial > 0) return;
  deviceBusy = true;
  try {
    if (!await saveManageNow(true)) return;
    if (managed.io.changed) await applyManageNow();
    else { note(t('configSent')); if (managed.waitingRecipe) recipeDone(managed.id); }
  } catch (e) { $('#mError').textContent = e.message; $('#mError').hidden = false; }
  finally { deviceBusy = false; if (managed?.io) showManageState(); }
}

// After "apply" the device restarts: wait until it answers, then show the trial
async function applyManage() {
  if (deviceBusy || !managed?.io) return;
  deviceBusy = true;
  try {
    const io = JSON.parse(await proxyCommand(managed.id, 'io json')).io;
    if (io.trial > 0 || !io.changed) { managed.io = io; showManageState(); return; }
    const name = state.proxies.find(p => p.id === managed.id)?.name || io.name;
    const {changes} = configurationReview(io, rowsFromIo(io), io.name, io.drivers || [], []);
    if (await reviewConfiguration(name, changes, true)) await applyManageNow();
  } catch (e) { $('#mError').textContent = e.message; $('#mError').hidden = false; }
  finally { deviceBusy = false; }
}
async function applyManageNow() {
  $('#mError').hidden = true;
  try {
    const reply = await proxyCommand(managed.id, 'io apply');
    if (/^error/i.test(reply.trim())) {
      $('#mError').textContent = reply.trim();
      $('#mError').hidden = false;
      return;
    }
  } catch (e) { /* The device can restart before its reply reaches the add-on. */ }
  note(t('applying'));
  $('#mApply').hidden = true;
  for (let i = 0; i < 40 && managed; i++) {
    await new Promise(r => setTimeout(r, 3000));
    try {
      managed.io = JSON.parse(await proxyCommand(managed.id, 'io json')).io;
      if (managed.io.trial > 0) { showManageState(); return; }
    } catch (e) {}
  }
  showManageState();
  $('#mNotice').hidden = true;
  $('#mError').textContent = t('applyTrialMissing');
  $('#mError').hidden = false;
}

$('#mSave').onclick = saveManage;
$('#mBleTest').onclick = async () => {
  if (!managed || deviceBusy) return;
  const id = managed.id, button = $('#mBleTest');
  deviceBusy = true;
  button.disabled = true;
  $('#mError').hidden = true;
  try {
    await sendLines(id, ['bledev test']);
    note('Testing the saved Bluetooth connection…');
    for (let attempt = 0; attempt < 80; ++attempt) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (managed?.id !== id || !$('#deviceDlg').open) return;
      const status = JSON.parse(await proxyCommand(id, 'bledev json')).bledev;
      if (status.test === 'passed') { note('Bluetooth connection passed.'); return; }
      if (status.test === 'failed') throw new Error(status.test_error || 'Bluetooth connection failed.');
    }
    throw new Error('The Bluetooth connection test is still pending.');
  } catch (error) {
    if (managed?.id === id) { $('#mNotice').hidden = true; $('#mError').textContent = error.message; $('#mError').hidden = false; }
  } finally {
    deviceBusy = false;
    if (managed?.id === id) showManageState();
  }
};
$('#mDeploy').onclick = saveAndApply;
$('#mSaveConfig').onclick = () => saveAsConfig();
$('#mCopyBoard').onclick = copyToNewBoard;
$('#mApply').onclick = applyManage;
$('#mConfirm').onclick = async () => {
  if (deviceBusy || !managed?.io) return;
  deviceBusy = true;
  try {
    const reply = await proxyCommand(managed.id, 'io confirm');
    if (!reply.startsWith('ok')) throw new Error(reply.trim());
    managed.io = JSON.parse(await proxyCommand(managed.id, 'io json')).io;
    showManageState();
    renderDevicePanel();
    note(t('kept'));
    if (managed.waitingRecipe) recipeDone(managed.id);
  } catch (e) {
    $('#mError').textContent = e.message;
    $('#mError').hidden = false;
  } finally { deviceBusy = false; }
};

// ---------------------------------------------------------------- settings
function renderSettings() {
  const dev = state.settings.dev_mode;
  $('#devMode').checked = dev;
  if (!$('#defaultEditor').disabled) setEditorChoice();
  renderSettingsToc();
  renderDefaultWifi();
  if (document.activeElement !== $('#nightHour')) $('#nightHour').value = String(state.settings.night_hour ?? 3);
  $('#devSettings').hidden = !dev;
  setHtml($('#sourceList'), (state.sources || []).map(s => `<div class="row"><div class="label">${esc(s.repo)}
      <div class="sub">${s.error ? esc(s.error) : s.release ? t('signedRelease', esc(s.release)) : t('noReleases')}</div></div>
      ${s.official ? `<span class="chip accent">${t('official')}</span>` : `<button class="warn" onclick="removeSource('${esc(s.repo)}')">${t('remove')}</button>`}</div>`).join(''));
  const ignored = state.ignored || [];
  $('#ignoredSection').hidden = !ignored.length;
  setHtml($('#ignoredList'), ignored.map(d => `<div class="row"><div class="label">${esc(d.app ? appTitle(d.app) : d.id)}
      <div class="sub mono">${esc(d.host || d.id)}</div></div><button onclick="ignoreFound('${esc(d.id)}', false)">${t('showAgain')}</button></div>`).join(''));
  const sys = state.system;
  $('#system').textContent = `${sys.cores} ${t('cores')} · ${gb(sys.memory)} ${t('memory')} · ${gb(sys.disk_free)} ${t('disk')}`;
  $('#systemAdvice').textContent = t('fewCores');
  $('#systemAdvice').hidden = sys.cores >= 4 && sys.memory >= 6 * 2 ** 30;
  $('#toolchainText').textContent = state.toolchain ? t('toolchainReady') : t('toolchainMissing');
  $('#toolchainBtn').hidden = state.toolchain;
  $('#toolchainBtn').disabled = state.job.running;
}
$('#settingsBtn').onclick = () => openTask({title: t('settings'), content: $('#settingsPage'),
  cleanup: () => { $('#bulkWifi').reset(); $('#bulkRows').textContent = ''; $('#pOld').value = ''; $('#pNew').value = ''; }});
let wifiDefaultBusy = false;
function renderDefaultWifi() {
  const saved = state.wifi_default;
  $('#wifiDefaultState').textContent = saved ? `Saved network · ${saved}` : 'No default network saved.';
  $('#wifiDefaultSave').disabled = wifiDefaultBusy;
  $('#wifiDefaultApply').disabled = wifiDefaultBusy || !saved || !state.proxies.length;
  $('#wifiDefaultRemove').hidden = !saved;
  $('#wifiDefaultRemove').disabled = wifiDefaultBusy;
}
async function updateDefaultWifi(action, fields = {}) {
  if (wifiDefaultBusy) return;
  wifiDefaultBusy = true;
  renderDefaultWifi();
  const result = $('#bulkRows');
  result.textContent = action === 'apply' ? 'Sending Wi-Fi settings…' : '';
  try {
    const response = await api('api/wifi-default', {action, ...fields});
    if (response.error) throw new Error(response.error);
    if (action === 'apply') {
      setHtml(result, response.results.map(device => `<div class="row"><div class="label">${esc(device.name)}</div>
        <span class="chip ${device.ok ? 'ok' : 'bad'}">${device.ok ? 'Saved on device' : 'Could not save'}</span></div>`).join(''));
    } else {
      state.wifi_default = response.ssid;
      $('#bulkWifi').reset();
      result.textContent = action === 'save' ? 'Default Wi-Fi saved.' : 'Default Wi-Fi removed.';
    }
  } catch (e) { result.textContent = e.message; }
  finally { wifiDefaultBusy = false; renderDefaultWifi(); }
}
$('#bulkWifi').onsubmit = e => {
  e.preventDefault();
  const pass = $('#bPass');
  const password = pass.value;
  pass.value = '';
  updateDefaultWifi('save', {ssid: $('#bSsid').value, password});
};
$('#wifiDefaultApply').onclick = async () => {
  const ssid = state.wifi_default;
  const ids = state.proxies.map(p => p.id);
  if (await confirmAction('Apply default Wi-Fi?', `Save “${ssid}” on ${ids.length} linked devices. After a restart, Matter devices on Wi-Fi can switch to this network. Make sure it is reachable from Home Assistant.`, 'Apply to devices')) {
    await updateDefaultWifi('apply', {ssid, ids});
  }
};
$('#wifiDefaultRemove').onclick = async () => {
  if (await confirmAction('Remove default Wi-Fi?', 'Future links will stop receiving this network. Devices keep the Wi-Fi settings they already have.', 'Remove default')) {
    updateDefaultWifi('remove');
  }
};
function setEditorChoice() {
  $$('#defaultEditor input').forEach(input => { input.checked = input.value === defaultEditorMode(); });
}
$('#defaultEditor').onchange = async () => {
  const choices = $('#defaultEditor'), chosen = $('#defaultEditor input:checked');
  choices.disabled = true;
  try {
    const result = await api('api/settings', {editor_mode: chosen.value});
    if (result.error) throw new Error(result.error);
    state.settings.editor_mode = result.editor_mode;
  } catch (e) { toast(e.message); }
  finally { setEditorChoice(); choices.disabled = false; chosen.focus(); }
};
// The sections of Settings that are shown, as a list to jump from
const settingsSections = () => $$('#settingsPage .settings-section').filter(section => !section.hidden);
function renderSettingsToc() {
  const labels = settingsSections().map(section => section.querySelector('h3').textContent.trim());
  const toc = $('#settingsToc');
  if (toc.dataset.labels === labels.join('|')) return;
  toc.dataset.labels = labels.join('|');
  toc.hidden = labels.length < 3;
  toc.innerHTML = labels.map((label, i) => `<button type="button" data-section="${i}">${esc(label)}</button>`).join('');
}
$('#settingsToc').onclick = event => {
  const section = settingsSections()[event.target.closest('button')?.dataset.section];
  if (!section) return;
  const heading = section.querySelector('h3');
  heading.tabIndex = -1;
  section.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start'});
  heading.focus({preventScroll: true});
};
$('#checkReleases').onclick = async () => {
  const button = $('#checkReleases');
  button.disabled = true;
  try {
    await api('api/releases/check', {});
    catalogData = null;
    await refresh();
    toast(state.release_error || 'Checked for firmware updates.');
  } catch (e) { toast(e.message); }
  finally { button.disabled = false; }
};
$('#sourceForm').onsubmit = e => { e.preventDefault(); const repo = $('#sourceRepo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''); if (repo) addSourceFlow(repo); };
$('#nightHour').innerHTML = [...Array(24).keys()].map(h => `<option value="${h}">${String(h).padStart(2, '0')}:00</option>`).join('');
$('#nightHour').onchange = async () => { await api('api/settings', {night_hour: +$('#nightHour').value}); refresh(); };
$('#devMode').onchange = async () => { await api('api/settings', {dev_mode: $('#devMode').checked}); refresh(); };
$('#toolchainBtn').onclick = async () => { await api('api/toolchain', {}); refresh(); };

// A device's log, like ESPHome's Logs: what it keeps in RAM, then new lines
// every 2 s while the dialog is open (over Thread too: it is only text)
const logView = {id: null, from: 0, boot: '', text: '', paused: false, timer: 0, busy: false};
function openLogs(id) {
  const p = state.proxies.find(x => x.id === id);
  Object.assign(logView, {id, from: 0, boot: '', text: '', paused: false});
  $('#logTitle').textContent = t('logsOf', p ? p.name : id);
  $('#logText').textContent = t('logWaiting');
  $('#logPause').hidden = $('#logSave').hidden = false;
  renderLogHead();
  if (!$('#logDlg').open) {
    if (matchMedia('(max-width: 640px)').matches) $('#logDlg').showModal();
    else $('#logDlg').show();
  }
  pollLog();
}
function renderLogHead(error) {
  $('#logState').textContent = error || (logView.paused ? t('logPaused') : t('logLive'));
  $('#logPause').textContent = t(logView.paused ? 'logResume' : 'logPause');
  $('#logSave').textContent = t('logSave');
}
function renderLog() {
  const el = $('#logText'), atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
  const levels = $('#logLevel').value;
  el.innerHTML = logView.text.split('\n').filter(line => !levels || (/^[EW] \(/.test(line) && levels.includes(line[0]))).map(line => {
    const cls = /^E \(/.test(line) ? 'e' : /^W \(/.test(line) ? 'w' : '';
    return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
  }).join('\n');
  if (atEnd) el.scrollTop = el.scrollHeight;
}
async function pollLog() {
  clearTimeout(logView.timer);
  if (!$('#logDlg').open || logView.busy) return;
  if (!logView.paused) {
    logView.busy = true;
    const id = logView.id;
    try {
      const r = await api(`api/proxy/${encodeURIComponent(id)}/logs?from=${logView.from}&boot=${logView.boot}`);
      if (id !== logView.id) return void setTimeout(pollLog, 0);  // another device opened meanwhile
      if (r.unsupported) { $('#logText').textContent = t('logUnsupported'); $('#logState').textContent = ''; $('#logPause').hidden = $('#logSave').hidden = true; return; }
      if (r.error) renderLogHead(t('logError', r.error));
      else {
        let add = r.text.replace(/\x1b\[[0-9;]*m/g, '');
        if (r.restarted) add = t('logRestarted') + '\n' + add;
        else if (r.lost && logView.from) add = t('logLost') + '\n' + add;
        logView.text = (logView.text + add).slice(-200000);
        const more = r.next - logView.from >= 4096;  // a full piece: the rest right away
        Object.assign(logView, {from: r.next, boot: r.boot});
        renderLog(); renderLogHead();
        if (more) { logView.busy = false; return pollLog(); }
      }
    } catch (e) { renderLogHead(t('logError', e.message)); }
    finally { logView.busy = false; }
  }
  logView.timer = setTimeout(pollLog, 2000);
}
$('#logPause').onclick = () => { logView.paused = !logView.paused; renderLogHead(); if (!logView.paused) pollLog(); };
$('#logSave').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([logView.text], {type: 'text/plain'}));
  a.download = `${logView.id}-log.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('#logDlg').addEventListener('close', () => clearTimeout(logView.timer));

// Close menus and catalog tooltips when clicking elsewhere.
document.addEventListener('click', e => {
  $$('details.more[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
  $$('.catalog-tip-trigger[aria-expanded="true"]').forEach(button => showCatalogTip(button, false));
});

for (const [sel, ic] of [['#closeCatalogFilters', 'close'], ['#lClose', 'close'], ['#dClose', 'close'], ['#wClose', 'close'], ['#sClose', 'close'], ['#iClose', 'close'], ['#shClose', 'close'], ['#emptyIcon', 'chip']]) $(sel).innerHTML = icon(ic);
// Password fields can offer a reveal button. Submitting hides them again.
const EYE = 'M12,9A3,3 0 0,0 9,12A3,3 0 0,0 12,15A3,3 0 0,0 15,12A3,3 0 0,0 12,9M12,17A5,5 0 0,1 7,12A5,5 0 0,1 12,7A5,5 0 0,1 17,12A5,5 0 0,1 12,17M12,4.5C7,4.5 2.73,7.61 1,12C2.73,16.39 7,19.5 12,19.5C17,19.5 21.27,16.39 23,12C21.27,7.61 17,4.5 12,4.5Z';
const EYE_OFF = 'M11.83,9L15,12.16C15,12.11 15,12.05 15,12A3,3 0 0,0 12,9C11.94,9 11.89,9 11.83,9M7.53,9.8L9.08,11.35C9.03,11.56 9,11.77 9,12A3,3 0 0,0 12,15C12.22,15 12.44,14.97 12.65,14.92L14.2,16.47C13.53,16.8 12.79,17 12,17A5,5 0 0,1 7,12C7,11.21 7.2,10.47 7.53,9.8M2,4.27L4.28,6.55L4.73,7C3.08,8.3 1.78,10 1,12C2.73,16.39 7,19.5 12,19.5C13.55,19.5 15.03,19.2 16.38,18.66L16.81,19.08L19.73,22L21,20.73L3.27,3M12,7A5,5 0 0,1 17,12C17,12.64 16.87,13.26 16.64,13.82L19.57,16.75C21.07,15.5 22.27,13.86 23,12C21.27,7.61 17,4.5 12,4.5C10.6,4.5 9.26,4.75 8,5.2L10.17,7.35C10.74,7.13 11.35,7 12,7Z';
function addEye(input) {
  if (input.dataset.eye || input.hasAttribute('data-private')) return;
  input.dataset.eye = '1';
  const field = input.closest('.field') || input.parentElement;
  field.classList.add('has-eye');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'eye';
  const draw = () => {
    const shown = input.type === 'text';
    button.innerHTML = `<svg viewBox="0 0 24 24"><path d="${shown ? EYE_OFF : EYE}"/></svg>`;
    button.setAttribute('aria-label', shown ? t('hidePassword') : t('showPassword'));
  };
  input.redrawEye = draw;
  button.onmousedown = e => e.preventDefault();
  button.onclick = e => { e.preventDefault(); input.type = input.type === 'password' ? 'text' : 'password'; draw(); input.focus(); };
  draw();
  field.appendChild(button);
}
const errorWatcher = new MutationObserver(records => {
  for (const {target} of records) {
    const box = (target.nodeType === 1 ? target : target.parentElement)?.closest('.error');
    if (!box || box.hidden || !box.textContent.trim() || !box.getClientRects().length) continue;
    const rect = box.getBoundingClientRect();
    if (rect.top < 64 || rect.bottom > innerHeight) {
      box.scrollIntoView({block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'});
    }
  }
});
for (const id of ['mError', 'specError', 'authError']) {
  errorWatcher.observe($('#' + id), {attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true});
}
document.querySelectorAll('input[type=password]').forEach(addEye);
new MutationObserver(() => document.querySelectorAll('input[type=password]:not([data-eye],[data-private])').forEach(addEye))
  .observe(document.body, {childList: true, subtree: true});
document.addEventListener('submit', () => document.querySelectorAll('input[data-eye]').forEach(i => {
  if (i.type === 'text') { i.type = 'password'; i.redrawEye(); }
}), true);

$('#logoutBtn').onclick = async () => { await api('api/auth/logout', {}); location.reload(); };
$('#passwordForm').onsubmit = async e => {
  e.preventDefault();
  const r = await api('api/auth/password', {old: $('#pOld').value, password: $('#pNew').value});
  $('#passwordResult').className = 'sub' + (r.error ? ' warnText' : '');
  if (r.error) fieldError($('#pOld'), $('#passwordResult'), r.error);
  else { $('#passwordResult').hidden = false; $('#passwordResult').textContent = t('passwordChanged'); }
  if (!r.error) { $('#pOld').value = ''; $('#pNew').value = ''; }
};

applyTexts();
if (tabFromHash() === 'catalog') adoptCatalogAddress(false);
showTab(tabFromHash());
requestAnimationFrame(() => document.body.classList.add('ready'));  // texts in place: fade in
api('api/auth').then(a => {
  auth = a;
  if (a.standalone) standaloneSetup();
  if (!a.logged_in) return showAuth();
  refresh().then(loadStatuses);
}).catch(() => refresh().then(loadStatuses));
// Not behind the login screen: nothing to show there
setInterval(() => { if (!document.hidden && $('#authView').hidden) refresh(); }, 3000);
setInterval(() => { if (!document.hidden && $('#authView').hidden) loadStatuses(); }, 30000);
