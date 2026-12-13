// ---------------------------------------------------------------- new device
// start → firmware → method → install → setup → link → done. A recipe from the
// catalog rides along and fills in the connections once the device is linked.
let wiz = null;

// One choice per firmware and chip; the C6's Wi-Fi image rides along with its
// Thread one and is picked in the next step (network)
function factoryChoices() {
  const out = [];
  const all = state.release_factory || [];
  for (const f of all) {
    if (f.network === 'wifi' && f.chip === 'esp32c6') continue;
    const wifi = f.chip === 'esp32c6' && all.find(w => w.chip === 'esp32c6' && w.network === 'wifi' && w.version === f.version && baseApp(w.app) === baseApp(f.app) && w.app !== f.app);
    out.push({file: f.file, threadFile: f.file, wifiFile: wifi ? wifi.file : null, chip: f.chip || 'esp32c6',
      title: `${appTitle(baseApp(f.app))} ${f.version}`, sub: `${t('chipLabel', f.chip || 'esp32c6')} · ${t('official')}`});
  }
  if (state.settings.dev_mode) for (const sp of specs || []) for (const f of sp.factory) out.push({file: f, title: f.replace(/-factory\.bin$/, ''), sub: t('ownBuilds')});
  return out;
}

let catalogContext;
function restoreCatalogItem(selected, variant) {
  item = selected;
  renderItem();
  if (variant && $('#catalogVariant')) $('#catalogVariant').value = variant;
}
function startCatalogWizard(step, extra) {
  const selected = item, variant = $('#catalogVariant')?.value || extra.file || itemVariant;
  $('#itemDlg').close();
  openWizard(step, null, {...extra, catalogEntry: step,
    context: catalogContext,
    returnToItem: () => {
      restoreCatalogItem(selected, variant);
      $('#itemDlg').showModal();
      $('#catalogVariant')?.focus();
    }
  });
}
function openWizard(step, host, extra) {
  if (pageTask) return;
  wizEditor.mode = defaultEditorMode();
  $$('details.more').forEach(d => { d.open = false; });
  wiz = {step: step || 'start', host: host || '', file: null, method: 'browser', backup: true, status: '', configSpec: null, ...(extra || {})};
  if (wiz.step === 'method' && !wiz.file) wiz.step = 'board';
  wiz.keepFile = !!wiz.file;  // an own build or a catalog firmware: not replaced by the board's default
  renderWizard();
  openTask({title: $('#taskTitle').textContent, content: $('#wizardPage'),
    cleanup: () => { clearTimeout(wiz?.linkTimer); wiz = null; },
    blocked: () => wiz?.step === 'install' && !wiz.error || wiz?.apply?.state === 'applying',
    // The configuration goes with the installation: from then on nothing is unsaved
    dirty: () => !!wiz?.editorDirty && !['install', 'setup', 'arrive', 'link', 'done'].includes(wiz.step),
    after: extra?.returnToItem
  }, extra?.context);
  if (!specs) loadSpecs().then(renderWizard);
  if (!catalogData && !recipes) loadCatalog().then(renderWizard);
}
function installConfigOnNewBoard() {
  if (wiz.octoConfig) {
    if (!wiz.file) return;
    wiz.chip = 'esp32c6';
    go('board');
    return;
  }
  if (wiz.configNeedsBuild && !wiz.configFactory) {
    wiz.error = t('needsBuild');
    renderWizard();
    return;
  }
  wiz.file = wiz.configFactory || null;
  wiz.keepFile = !!wiz.file;
  wiz.choice = null;
  go('board');
}

function octoInstaller(file, version) {
  return {file, version, chip: 'esp32c6', title: `${appTitle('octo_bridge')} ${version}`};
}

function octoReleaseInstallers() {
  return (state.release_factory || []).filter(f => f.official && f.app === 'octo_bridge' &&
    f.chip === 'esp32c6' && f.network === 'thread' && f.file);
}

function exactOctoInstaller(device, saved) {
  if (chipKey(device.board) !== 'esp32c6') return null;
  const {version, packetBuild} = device;
  const suffix = packetBuild ? `_packets_${packetBuild}` : '';
  const built = saved && `${saved.slug.replaceAll('-', '_')}${suffix}-${version}-factory.bin`;
  if (saved?.factory.includes(built)) return octoInstaller(built, version);
  if (packetBuild) return null;
  const release = octoReleaseInstallers().find(f => f.version === version) || latestOctoRelease();
  return release ? octoInstaller(release.file, release.version) : null;
}

function octoInstallerIssue(saved, fromConfigs = false) {
  if (saved.error || saved.app !== 'octo_bridge') return '';
  const board = saved.board || 'esp32-c6';
  if (chipKey(board) !== 'esp32c6') return t('octoConfigBoard');
  if (exactOctoInstaller({...saved, board}, saved)) return '';
  const {action} = octoInstallerNextStep(saved.packetBuild);
  const guidance = fromConfigs ? t('octoInstallerFromConfigs', t('specUse'), action) : t('octoInstallerFromPicker', action);
  return `${t(saved.packetBuild ? 'octoCustomInstaller' : 'octoInstallerMissing', saved.version)} ${guidance}`;
}

function latestOctoRelease() {
  return octoReleaseInstallers().reduce((latest, release) =>
    !latest || newer(release.version, latest.version) ? release : latest, null);
}

function octoInstallerNextStep(packetBuild) {
  const release = latestOctoRelease();
  const canBuild = state.settings.dev_mode && state.toolchain;
  if (release && !packetBuild) return {release, canBuild, action: t('octoInstallerPick', release.version), guidance: 'octoInstallerUseOfficial'};
  if (canBuild) return {release, canBuild, action: t('octoInstallerBuild'), guidance: 'octoInstallerUseBuild'};
  return {release, canBuild, action: t('octoInstallerBuildSettings'), guidance: 'octoInstallerUseSettings'};
}

function continueWithOctoInstaller(installer) {
  wiz.choice = installer;
  wiz.file = installer.file;
  wiz.keepFile = true;
  if (wiz.step === 'recipeTarget') installConfigOnNewBoard();
  else go('configure');
}

function chooseOfficialOctoInstaller(button) {
  if (wiz.octoBuild) return;
  const {file, version} = button.dataset;
  if (octoReleaseInstallers().some(release => release.file === file && release.version === version)) {
    continueWithOctoInstaller({...octoInstaller(file, version), official: true});
  } else {
    wiz.error = t('octoInstallerChanged');
    renderWizard();
  }
}

function browseOctoInstallers() {
  completeWizard(() => {
    Object.assign(catalogFilters, defaultCatalogFilters, {type: 'firmware', source: 'official'});
    selectedBedFamily = '';
    catalogQuery = 'Octo';
    markCatalogFilters();
    goTab('catalog');
  });
}

function octoInstallerRecovery(device) {
  if (chipKey(device.board) !== 'esp32c6') {
    return `<p class="notice">${t('octoConfigBoard')}</p><div class="choices">
      ${choice(false, 'store', t('octoInstallerCatalog'), t('octoInstallerCatalogHelp'), 'browseOctoInstallers()')}</div>`;
  }
  const {release, canBuild, action, guidance} = octoInstallerNextStep(device.packetBuild);
  const official = release ? choice(false, 'chip', esc(t('octoInstallerPick', release.version)),
    t(device.packetBuild ? 'octoStockCommands' : 'octoInstallerStock'), 'chooseOfficialOctoInstaller(this)',
    `data-file="${esc(release.file)}" data-version="${esc(release.version)}" ${wiz.octoBuild ? 'disabled' : ''}`) : '';
  return `<p class="notice">${esc(t(device.packetBuild ? 'octoCustomInstaller' : 'octoInstallerMissing', device.version))}
      ${wiz.octoBuild ? '' : esc(t(guidance, action))}</p>
    <div class="choices">
      ${device.packetBuild ? '' : official}
      ${canBuild ? choice(false, 'chip', t(wiz.octoBuild ? 'octoInstallerBuilding' : 'octoInstallerBuild'),
        t('octoInstallerBuildHelp'), 'buildOctoInstaller()', wiz.octoBuild ? 'disabled' : '')
        : choice(false, 'chip', t('octoInstallerBuildSettings'), t('octoInstallerBuildSettingsHelp'), "completeWizard(() => $('#settingsBtn').click())")}
      ${device.packetBuild ? official : ''}
      ${choice(false, 'store', t('octoInstallerCatalog'), t('octoInstallerCatalogHelp'), 'browseOctoInstallers()')}
    </div>
    ${wiz.octoBuild ? `<p class="sub" role="status">${t('octoInstallerBuilding')}</p>` : ''}
    ${wiz.error ? `<p class="error" role="alert">${esc(wiz.error)}</p>` : ''}`;
}

async function buildOctoInstaller() {
  if (wiz.octoBuild || wiz.file) return;
  const current = wiz, slug = current.configSlug, device = current.octoConfig.device;
  const attempt = {};
  const matches = () => wiz === current && current.octoBuild === attempt;
  current.octoBuild = attempt;
  current.error = '';
  renderWizard();
  try {
    const result = await api(`api/specs/${encodeURIComponent(slug)}/build`, {});
    if (result.error) throw new Error(result.error);
    while (matches()) {
      const job = await api('api/job');
      if (!matches()) return;
      if (job.kind === 'build' && job.title === `spec:${slug}`) {
        if (!job.running) {
          if (!job.ok) throw new Error(t('octoInstallerBuildFailed'));
          break;
        }
      } else {
        if (!result.started) throw new Error(t('octoInstallerBuildBusy'));
        break; // The global activity slot can be taken by another task.
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    if (!matches()) return;
    invalidateSpecs();
    await loadSpecs();
    if (!matches()) return;
    const installer = exactOctoInstaller(device, specs.find(sp => sp.slug === slug));
    if (!installer) throw new Error(t('octoInstallerBuildMissing'));
    current.octoBuild = null;
    current.choice = installer;
    current.file = installer.file;
    current.keepFile = true;
    renderWizard();
    if (['recipeTarget', 'configure'].includes(current.step)) $('#taskTitle').focus();
  } catch (error) {
    if (!matches()) return;
    current.octoBuild = null;
    current.error = error.message;
    renderWizard();
  }
}
function closeWizard() { return leaveTask(); }
function completeWizard(next) {
  if (!pageTask) return;
  finishTask(false);
  afterTaskBack = next || null;
  history.back();
}
function go(step) {
  wiz.step = step; wiz.error = ''; renderWizard();
  window.scrollTo(0, 0);
  if (step !== 'link') $('#taskTitle').focus();
}

const serialOk = () => 'serial' in navigator && window.isSecureContext;

// Every ESP32 a user may plug in: whether there is firmware for it, how sure
// that is (tested on a real board, or built from the documentation only), the
// flash it needs, and what does and does not work on it
const BOARDS = {
  esp32c6: {short: 'Thread or Wi-Fi · Bluetooth · 8 MB of flash', bluetooth: true, name: 'ESP32-C6', support: 'tested', flash: 8,
    works: ['Thread or Wi-Fi (your choice)', 'Bluetooth devices', 'Updates over the network', 'All connection types, 22 Matter endpoints'], not: []},
  esp32: {short: 'Wi-Fi · no Bluetooth · 4 MB of flash', bluetooth: false, name: 'Classic ESP32', support: 'tested', flash: 4,
    works: ['Wi-Fi', 'Updates over the network', 'All wired connection types, 22 Matter endpoints'],
    not: ['Thread (the chip has no Thread radio)', 'Bluetooth devices (not enough memory next to Matter and Wi-Fi)']},
  esp32s3: {short: 'Wi-Fi · Bluetooth · 8 MB of flash', bluetooth: true, name: 'ESP32-S3', support: 'experimental', flash: 8,
    works: ['Wi-Fi', 'Bluetooth devices', 'Updates over the network', 'All connection types, 22 Matter endpoints'],
    not: ['Thread (the chip has no Thread radio)']},
  esp32c3: {short: 'Wi-Fi · no Bluetooth · 4 MB of flash', bluetooth: false, name: 'ESP32-C3', support: 'experimental', flash: 4,
    works: ['Wi-Fi', 'Updates over the network', 'All wired connection types (8 usable pins)'],
    not: ['Thread (the chip has no Thread radio)', 'Bluetooth devices (does not fit 4 MB of flash next to Matter)']},
  esp32c5: {short: 'Wi-Fi, 2.4 and 5 GHz · Bluetooth · 8 MB of flash', bluetooth: true, name: 'ESP32-C5', support: 'experimental', flash: 8,
    works: ['Wi-Fi, 2.4 and 5 GHz', 'Bluetooth devices', 'Updates over the network', 'All connection types (10 usable pins)'],
    not: ['Thread (the chip has the radio; the firmware does not use it yet)']},
  esp32h2: {name: 'ESP32-H2', support: 'no', why: 'It has Thread and Bluetooth but no Wi-Fi, and 4 MB of flash at most: the Thread firmware does not fit twice (one running, one for an update), and setup and fast updates use Wi-Fi.'},
  esp32s2: {name: 'ESP32-S2', support: 'no', why: 'It has no Bluetooth and Espressif’s Matter SDK has no configuration for it.'},
  esp32c2: {name: 'ESP32-C2 (ESP8684)', support: 'no', why: 'Too little memory (272 KB) and flash (2 or 4 MB) for this firmware.'},
  esp32c61: {name: 'ESP32-C61', support: 'no', why: 'Not built yet. It is close to the ESP32-C6 without Thread; ask for it on GitHub if you have one.'},
  esp32p4: {name: 'ESP32-P4', support: 'no', why: 'It has no radio of its own: Wi-Fi comes from a second chip on the board, which this firmware does not drive.'},
  esp32h4: {name: 'ESP32-H4', support: 'no', why: 'Not built yet, and without Wi-Fi like the ESP32-H2.'},
};
// esptool's name for a chip as the firmware's; the classic ESP32 reports its
// die (ESP32-D0WD-V3, ESP32-PICO-…, ESP32-U4WDH)
const CHIP_PREFIXES = [['ESP32-C61', 'esp32c61'], ['ESP32-C6', 'esp32c6'], ['ESP32-C5', 'esp32c5'], ['ESP32-C3', 'esp32c3'], ['ESP8685', 'esp32c3'],
  ['ESP32-C2', 'esp32c2'], ['ESP8684', 'esp32c2'], ['ESP32-H2', 'esp32h2'], ['ESP32-H4', 'esp32h4'], ['ESP32-S3', 'esp32s3'], ['ESP32-S2', 'esp32s2'],
  ['ESP32-P4', 'esp32p4'], ['ESP32', 'esp32']];
const chipKey = name => (CHIP_PREFIXES.find(([prefix]) => String(name || '').toUpperCase().startsWith(prefix)) || [])[1] || '';
const supportChip = b => `<span class="chip ${b.support === 'tested' ? 'ok' : b.support === 'experimental' ? 'warn' : 'bad'}">${t(b.support === 'tested' ? 'boardTested' : b.support === 'experimental' ? 'boardExperimental' : 'boardNo')}</span>`;
const boardFacts = b => b.support === 'no' ? `<div class="sub">${esc(b.why)}</div>`
  : `<div class="sub"><b>${t('boardWorks')}:</b> ${b.works.map(esc).join(' · ')}</div>${b.not.length ? `<div class="sub"><b>${t('boardNot')}:</b> ${b.not.map(esc).join(' · ')}</div>` : ''}`;

// What the wizard says about the board it recognised
function boardCard() {
  const d = wiz.board;
  if (!d) return '';
  if (d.busy) return `<div class="board"><div class="sub">${t('boardDetecting')}</div></div>`;
  if (d.error) return `<div class="board"><div class="error" role="alert" style="margin:0">${esc(d.error)}</div></div>`;
  const b = BOARDS[d.chip];
  if (!b) return `<div class="board"><div>${esc(t('boardUnknown', d.name))}</div></div>`;
  const small = b.support !== 'no' && d.flash_mb && d.flash_mb < b.flash;
  const has = factoryChoices().some(c => c.chip === d.chip);
  return `<div class="board"><div class="row" style="gap:8px;flex-wrap:wrap"><b class="grow">${esc(t('boardFound', d.name, d.flash_mb))}</b>${supportChip(b)}</div>
    ${b.support === 'experimental' ? `<div class="sub">${t('boardExperimentalHelp')}</div>` : ''}
    ${boardFacts(b)}
    ${small ? `<div class="error" role="alert" style="margin:6px 0 0">${esc(t('boardFlashShort', d.flash_mb, b.flash))}</div>` : ''}
    ${b.support !== 'no' && !small && !has ? `<div class="sub">${t('boardNoFirmware')}</div>` : ''}</div>`;
}

// Recognise the board: over Web Serial on this computer, or by esptool on the
// machine Matter Builder runs on (the port is then kept for the install)
async function detectBoard(port) {
  wiz.board = {busy: true};
  renderWizard();
  let found = null, transport = null;
  try {
    if (port) {
      const r = await api('api/board', {port});
      if (r.error) throw new Error(r.error);
      if (r.board) found = r.board;
    } else {
      const {ESPLoader, Transport} = await import('./esptool.js');
      transport = new Transport(await navigator.serial.requestPort(), false);
      const loader = new ESPLoader({transport, baudrate: 115200, terminal: {clean() {}, writeLine() {}, write() {}}});
      const name = (await loader.main()).split(' ')[0];
      let mb = 0;
      try { mb = parseInt(await loader.detectFlashSize(), 10) || 0; } catch (e) {}
      await loader.after('hard_reset');
      found = {name, chip: chipKey(name), flash_mb: mb};
    }
    if (!wiz) return;
    wiz.board = found || {error: t('boardNone')};
    if (found && port) { wiz.port = port; wiz.method = 'host'; }
  } catch (e) {
    if (wiz) wiz.board = /No port selected|cancel/i.test(e.message || '') ? null : {error: port ? (e.message || String(e)) : t('boardNone')};
  } finally {
    if (transport) try { await transport.disconnect(); } catch (e) {}
  }
  if (!wiz) return;
  const d = wiz.board;
  if (d && d.chip) wiz.chip = BOARDS[d.chip] && BOARDS[d.chip].support !== 'no' ? d.chip : null;
  renderWizard();
}

async function detectOnHost() {
  wiz.boardHost = true;
  await loadPorts();
}

// The board step looks by itself: the USB ports of the Home Assistant
// machine, again every few seconds until a board is plugged in, and a port
// that is Espressif's own USB is recognised at once. Any other port is left
// alone until the user picks it (it may be a Zigbee or Z-Wave stick, which
// esptool must not reset). In the browser Web Serial needs a click, so that
// stays a button.
async function autoDetectBoard(current) {
  current.boardHost = true;
  const until = Date.now() + 3 * 60 * 1000;
  while (wiz === current && current.step === 'board' && !current.board && Date.now() < until) {
    let ports = null;
    try { ports = (await api('api/serial')).ports || []; } catch (e) {}
    if (wiz !== current || current.step !== 'board' || current.board) return;
    if (ports) {
      ports.sort((a, b) => isEspressif(b) - isEspressif(a));
      if (JSON.stringify(ports) !== JSON.stringify(current.ports)) { current.ports = ports; renderWizard(); }
      const espressif = ports.filter(isEspressif);
      if (espressif.length === 1) { current.port = espressif[0].path; await detectBoard(espressif[0].path); return; }
      if (espressif.length > 1) return;  // more than one ESP32: the user picks
    }
    await new Promise(r => setTimeout(r, 3000));
  }
}
// The steps of this run: a configuration brought along (a recipe, a config)
// skips "how to start", only the ESP32-C6 has a network to choose, and only
// the generic firmware is configured
function wizFlow() {
  const generic = !wiz.octoConfig && (!wiz.file || isGenericFile(wiz.file));
  // Before the board is confirmed its firmware is not chosen yet: count the
  // network step it will have, so the step count does not grow on the way
  const choice = wiz.choice || (wiz.step === 'board' || wiz.step === 'start' ? factoryChoices().find(x => x.chip === (wiz.chip || 'esp32c6') && isGenericFile(x.file)) : null);
  return ['board', ...(wiz.configText || wiz.recipe ? [] : ['how']), ...(generic && choice && choice.wifiFile ? ['network'] : []),
    ...(generic || wiz.octoConfig ? ['configure'] : []), 'method', 'install',
    // Installed over USB, the board is set up and linked by the add-on: it only has to show up
    ...((wiz.provision ? wiz.provision.provisioned : wiz.method !== 'download') ? ['arrive'] : ['setup', 'link']), 'done'];
}
function wizNext() { const f = wizFlow(); go(f[f.indexOf(wiz.step) + 1]); }
function wizPrev() { const f = wizFlow(), i = f.indexOf(wiz.step); if (wiz.step === wiz.catalogEntry) return closeWizard(); go(i > 0 ? f[i - 1] : 'start'); }

// The board is chosen: its firmware (the newest generic one for the chip, on
// Thread where it can; the network step may change that)
function boardNext() {
  if (wiz.configText && wiz.octoConfig) {
    if (wiz.chip === 'esp32c6') wizNext();
    return;
  }
  if (!wiz.keepFile) {
    const c = factoryChoices().find(x => x.chip === wiz.chip && isGenericFile(x.file));
    if (!c) return;
    wiz.choice = c; wiz.file = c.file;
  }
  wizEditor.board = wiz.chip;
  wizNext();
}

// How to start: from scratch, a recipe, a saved config, or ready-made firmware
async function startWith(kind, value) {
  const current = wiz;
  let spec, text;
  if (kind === 'config') {
    try {
      const config = await api(`api/specs/${value}`);
      if (config.error) throw new Error(config.error);
      text = config.text;
      spec = await parseSpec(text);
    } catch (e) { if (wiz === current) toast(e.message); return; }
    if (wiz !== current || wiz.step !== 'how' || wiz.how !== 'config') return;
    if (spec.device.app === 'octo_bridge') {
      if (wiz.chip !== 'esp32c6') return;
      wiz.octoConfig = spec;
      wiz.configSlug = value;
      wiz.octoBuild = null;
      wiz.choice = exactOctoInstaller(spec.device, (specs || []).find(sp => sp.slug === value));
      wiz.file = wiz.choice?.file || null;
      wiz.keepFile = false;
      wiz.configSpec = null;
      wiz.setupText = text;
      wizNext();
      return;
    }
  }
  if (wiz.octoConfig) {
    Object.assign(wiz, {octoConfig: null, octoBuild: null, configSlug: null, choice: null, file: null, keepFile: false});
  }
  const c = factoryChoices().find(x => x.chip === wiz.chip && isGenericFile(x.file));
  if (kind === 'firmware') { wiz.choice = factoryChoices().find(x => x.file === value) || null; wiz.file = value; wiz.editorReady = false; wizNext(); return; }
  if (!wiz.keepFile && c) { wiz.choice = c; wiz.file = c.file; }
  wizEditor.host = null; wizEditor.board = wiz.chip;
  wiz.setupText = '';
  if (kind === 'scratch') { wizEditor.load('', [], wizPins()); wizEditor.picking = true; }
  else if (kind === 'config') {
    wiz.setupText = text;
    await wizEditor.loadText(wiz.setupText, spec);
  }
  else {
    const r = catalogItems().filter(i => i.kind === 'recipe')[+value];
    wiz.setupText = r.text || '';
    if (r.text) await wizEditor.loadText(r.text); else wizEditor.load(r.title, rowsOf(r.connections), wizPins());
  }
  wizEditor.pins = wizPins();
  wiz.editorReady = true; wiz.how = null;
  wizNext();
}

const choice = (on, ic, title, sub, click, attrs = '') =>
  `<button class="choice ${on ? 'on' : ''}" ${on ? 'aria-current="true"' : ''} onclick="${click}" ${attrs}><span class="ico">${icon(ic)}</span><span><b>${title}</b><span class="sub">${sub}</span></span></button>`;

function renderWizard() {
  if (!wiz) return;
  const flow = wizFlow();
  const first = wiz.catalogEntry === 'method' ? flow.indexOf('method') : 0;
  const n = flow.indexOf(wiz.step);
  const progress = n >= first && !wiz.linkOnly ? t('stepOf', n - first + 1, flow.length - first) : '';
  $('#wStep').textContent = progress;
  $('#taskBack').disabled = wiz.step === 'install' && !wiz.error || wiz.apply?.state === 'applying';
  let title = '', body = '';
  if (wiz.step === 'start') {
    title = t('wStart');
    body = `<div class="choices">${choice(false, 'usb', t('wNewEsp'), t('wNewEspHelp'), "go('board')")}
      ${choice(false, 'link', t('wExisting'), t('wExistingHelp'), "wiz.linkOnly = true; go('link')")}
      ${choice(false, 'store', t('wCatalog'), t('wCatalogHelp'), "completeWizard(() => goTab('catalog'))")}</div>`;
  } else if (wiz.step === 'recipeTarget') {
    title = t(wiz.replacing ? 'replaceBoard' : wiz.configSlug ? 'specTarget' : 'wRecipeTarget');
    const generic = wiz.octoConfig || wiz.replacing ? [] : state.proxies.filter(p => { const r = running(statuses[p.id]); return r && isGenericApp(r.app); });
    if (!wiz.configText) wiz.configText = wiz.recipe.text || specYaml(wiz.recipe.title, wiz.recipe.rows);
    if (wiz.octoConfig && !wiz.file) {
      title = t('octoInstallerTitle');
      body = `<h3>${esc(wiz.recipe.title)}</h3>${octoInstallerRecovery(wiz.octoConfig.device)}
        <div class="actions end"><button class="plain" onclick="closeWizard()">${t('back')}</button></div>`;
    } else body = `<div class="sub">${esc(wiz.recipe.title)}</div><div class="choices">
      ${wiz.deviceOnly ? '' : choice(false, 'usb', t(wiz.configSlug ? 'specNewBoard' : 'recipeNew'), wiz.octoConfig ? esc(wiz.choice.title) : wiz.configSlug ? '' : t('recipeNewHelp'),
        wiz.configSlug ? 'installConfigOnNewBoard()' : "go('board')")}
      ${generic.map(p => choice(false, 'chip', t(wiz.configSlug ? 'specExisting' : 'recipeOn', esc(p.name)), t('recipeOnHelp'), `const r = wiz.recipe; completeWizard(() => openDevice('${p.id}', 'connections', r))`)).join('')}</div>
      ${!wiz.replacing && !wiz.octoConfig && (wiz.deviceOnly || wiz.configSlug) && !generic.length ? `<p class="sub">${t('noGeneric')}</p>` : ''}
      ${wiz.error ? `<p class="error" role="alert">${esc(wiz.error)}</p>` : ''}`;
  } else if (wiz.step === 'board') {
    title = t('wBoard');
    if (!wiz.autoBoard) { wiz.autoBoard = true; autoDetectBoard(wiz); }
    const busy = wiz.board && wiz.board.busy;
    const have = k => factoryChoices().some(c => c.chip === k && isGenericFile(c.file));
    const found = wiz.board && wiz.board.chip ? wiz.board : null;
    const small = found && BOARDS[found.chip] && BOARDS[found.chip].support !== 'no' && found.flash_mb && found.flash_mb < BOARDS[found.chip].flash;
    const chosen = BOARDS[wiz.chip];
    const octo = wiz.configText && wiz.octoConfig;
    const boards = Object.entries(BOARDS).filter(([k, b]) => octo ? k === 'esp32c6' : b.support !== 'no');
    const ok = octo ? wiz.chip === 'esp32c6' && (!found || found.chip === 'esp32c6' && !small)
      : wiz.keepFile ? !!wiz.chip : chosen && have(wiz.chip) && !(found && found.chip === wiz.chip && small);
    body = `<div class="sub">${t('boardHelp')}</div><div class="actions" style="margin-top:8px;flex-wrap:wrap;justify-content:flex-start">
        ${serialOk() ? `<button onclick="detectBoard()" ${busy ? 'disabled' : ''}>${icon('usb')} ${t('boardDetect')}</button>` : ''}
        ${wiz.boardHost ? '' : `<button class="${serialOk() ? 'plain' : ''}" onclick="detectOnHost()" ${busy ? 'disabled' : ''}>${t(serialOk() ? 'boardDetectHost' : 'boardDetect')}</button>`}</div>
      ${wiz.boardHost ? (wiz.ports && wiz.ports.length
        ? `<div class="row"><label class="field" style="flex:1"><span>${t('usbPort')}</span><select id="wBoardPort">
              ${wiz.ports.map(p => `<option value="${esc(p.path)}" ${p.path === wiz.port ? 'selected' : ''}>${esc(p.name)}${isEspressif(p) ? ' (ESP32)' : ''}</option>`).join('')}</select></label>
            <button class="plain" onclick="detectBoard($('#wBoardPort').value)" ${busy ? 'disabled' : ''}>${t('boardDetect')}</button></div>`
        : `<div class="row"><div class="label sub">${wiz.ports ? t('noPorts') : t('checking')}</div><button class="plain" onclick="loadPorts()">${t('refresh')}</button></div>`) : ''}
      ${boardCard()}
      <div class="choices">${boards.map(([k, b]) =>
        choice(wiz.chip === k, 'chip', `${esc(b.name)} ${supportChip(b)}`, esc(octo ? t('octoConfigBoard') : have(k) || wiz.keepFile ? b.short : t('boardNoRelease')), `wiz.chip = '${k}'; renderWizard()`, octo || have(k) || wiz.keepFile ? '' : 'disabled')).join('')}</div>
      ${chosen && !(found && found.chip === wiz.chip) ? `<div class="board">${chosen.support === 'experimental' ? `<div class="sub">${t('boardExperimentalHelp')}</div>` : ''}${boardFacts(chosen)}</div>` : ''}
      <details class="boards"><summary class="sub">${t('boardOthers')} (${Object.values(BOARDS).filter(b => b.support === 'no').length})</summary>${Object.values(BOARDS).filter(b => b.support === 'no').map(b =>
        `<div class="board"><div class="row" style="gap:8px"><b class="grow">${esc(b.name)}</b>${supportChip(b)}</div>${boardFacts(b)}</div>`).join('')}</details>
      <div class="actions end"><button class="plain" onclick="go(wiz.recipe ? 'recipeTarget' : 'start')">${t('back')}</button><button class="pri" ${ok ? '' : 'disabled'} onclick="boardNext()">${t('next')}</button></div>`;
  } else if (wiz.step === 'how') {
    title = t('wHow');
    const b = BOARDS[wiz.chip] || {name: '', bluetooth: true};
    const recipeList = catalogItems().filter(i => i.kind === 'recipe');
    const ready = factoryChoices().filter(c => c.chip === wiz.chip && !isGenericFile(c.file));
    const own = state.settings.dev_mode ? factoryChoices().filter(c => !c.chip) : [];
    if (wiz.how === 'template') {
      title = t('howPickTemplate');
      body = `<div class="choices">${recipeList.map((r, i) => { const no = !b.bluetooth && (r.requires || rowsNeed(rowsOf(r.connections))).includes('bluetooth');
          return choice(false, 'recipe', esc(r.title), no ? `<span class="warnText">${esc(t('howNeedsBluetooth', b.name))}</span>` : esc(r.description || rowsOf(r.connections).map(c => c.name).join(', ')), `startWith('recipe', ${i})`, no ? 'disabled' : ''); }).join('') || `<p class="sub">${t('howNone')}</p>`}</div>
        <div class="actions end"><button class="plain" onclick="wiz.how = null; renderWizard()">${t('back')}</button></div>`;
    } else if (wiz.how === 'config') {
      title = t('howPickConfig');
      body = `<div class="choices">${(specs || []).map(sp => {
        const incompatible = sp.app === 'octo_bridge' && wiz.chip !== 'esp32c6';
        return choice(false, 'recipe', esc(sp.name), esc(incompatible ? t('octoConfigBoard') : sp.error || octoInstallerIssue(sp) || sp.slug), `startWith('config', '${esc(sp.slug)}')`, incompatible || sp.error ? 'disabled' : '');
      }).join('')}</div>
        <div class="actions end"><button class="plain" onclick="wiz.how = null; renderWizard()">${t('back')}</button></div>`;
    } else {
      body = `<div class="choices">${choice(false, 'plus', t('howScratch'), t('howScratchHelp'), "startWith('scratch')")}
        ${recipeList.length ? choice(false, 'store', t('howTemplate'), t('howTemplateHelp'), "wiz.how = 'template'; renderWizard()") : ''}
        ${(specs || []).length ? choice(false, 'recipe', t('howConfig'), t('howConfigHelp'), "wiz.how = 'config'; renderWizard()") : ''}
        ${ready.map(c => choice(false, appIconName(c.file), esc(c.title), t('howReady'), `startWith('firmware', '${esc(c.file)}')`)).join('')}
        ${own.map(c => choice(false, 'chip', esc(c.title), t('howOwn'), `startWith('firmware', '${esc(c.file)}')`)).join('')}</div>
        <div class="actions end"><button class="plain" onclick="wizPrev()">${t('back')}</button></div>`;
    }
  } else if (wiz.step === 'network') {
    title = t('wNetwork');
    const c = wiz.choice, onWifi = wiz.file === c.wifiFile;
    body = `<div class="sub">${t('networkHelp')}</div><div class="choices">
      ${choice(!onWifi, 'chip', t('netThread'), t('netThreadHelp'), `wiz.file = wiz.choice.threadFile; renderWizard()`)}
      ${choice(onWifi, 'chip', t('netWifi'), t('netWifiHelp'), `wiz.file = wiz.choice.wifiFile; renderWizard()`)}</div>
      <div class="actions end"><button class="plain" onclick="wizPrev()">${t('back')}</button><button class="pri" onclick="wizNext()">${t('next')}</button></div>`;
  } else if (wiz.step === 'configure' && wiz.octoConfig) {
    const spec = wiz.octoConfig;
    title = t(wiz.file ? 'octoConfigReview' : 'octoInstallerTitle');
    const selectedVersion = wiz.choice?.version;
    const installerDetails = selectedVersion && selectedVersion !== spec.device.version
      ? `<p class="notice">${esc(t('octoInstallerSelected', spec.device.version, selectedVersion))}</p>` : '';
    const usesStock = wiz.choice?.official && spec.device.packetBuild;
    const reviewed = {...spec.device, version: selectedVersion, packets: usesStock ? spec.device.packetDefaults : spec.device.packets};
    body = `<h3>${esc(spec.name)}</h3>
      ${wiz.file ? installerDetails + (usesStock ? `<p class="notice">${t('octoStockCommands')}</p>` : '') +
        savedOctoCommands(reviewed) : octoInstallerRecovery(spec.device)}
      <div class="actions end"><button class="plain" onclick="wizPrev()">${t('back')}</button>
        ${wiz.file ? `<button class="pri" onclick="wizNext()">${t('next')}</button>` : ''}</div>`;
  } else if (wiz.step === 'configure') {
    title = t('wConfigure');
    const cb = BOARDS[wiz.chip];
    body = `<div class="sub">${t('configureHelp')}</div>
      ${recipeSetupHtml(wiz.configText || wiz.recipe?.text || wiz.setupText)}
      ${cb && cb.not.length ? `<div class="sub warnText" style="margin-top:4px">${esc(t('boardLimits', cb.name, cb.not.join(' · ')))}</div>` : ''}
      <div id="wizEditor"></div>
      <label class="check"><input type="checkbox" ${wiz.saveConfig ? 'checked' : ''} onchange="wiz.saveConfig = this.checked" aria-describedby="wSaveConfigHelp">${t('saveToConfigs')}</label>
      <p class="sub" id="wSaveConfigHelp" style="margin:4px 0 12px">${t('saveToConfigsHelp')}</p>
      ${wiz.configOk ? `<div class="notice" role="status">${esc(wiz.configOk)}</div>` : ''}
      ${wiz.error ? `<div class="error" role="alert" id="wError">${esc(wiz.error)}</div>` : ''}
      <div class="actions end"><button class="plain" onclick="wizPrev()">${t('back')}</button><span class="grow"></span>
        <button class="plain" onclick="wiz.configSpec = null; wiz.pendingRecipe = null; go('method')">${t('skipConfiguration')}</button>
        <button class="pri" onclick="configureNext()">${t('next')}</button></div>`;
  } else if (wiz.step === 'method') {
    title = t('wMethod');
    if (wiz.provisionInfo === undefined) loadProvisionInfo();
    if (!serialOk() && wiz.method === 'browser') { wiz.method = 'host'; if (!wiz.ports) loadPorts(); }
    // The board recognised on the Home Assistant machine in the first step: its port, not a second choice
    const hostBoard = wiz.method === 'host' && wiz.boardHost && wiz.port && wiz.board?.chip && !wiz.pickPort
      ? (wiz.ports || []).find(x => x.path === wiz.port) : null;
    // Web Serial exists only on secure pages: over plain http even Chrome has no navigator.serial
    const browserNo = !window.isSecureContext ? t('mBrowserNoHttps', location.host) : t('mBrowserNoBrowser');
    body = `<p class="sub">${esc(wiz.choice?.title || (isGenericFile(wiz.file) ? appTitle('mb_generic') : 'Selected firmware'))}</p>
      <details><summary class="sub">Firmware file</summary><p class="sub mono">${esc(wiz.file)}</p></details><div class="choices">
      ${choice(wiz.method === 'host', 'chip', t('mHost'), hostBoard ? esc(t('hostBoard', (BOARDS[wiz.board.chip] || {name: wiz.board.name}).name, hostBoard.name)) : t('mHostHelp'), "wiz.method = 'host'; if (!wiz.ports) loadPorts(); renderWizard()")}
      ${serialOk() || !hostBoard ? choice(wiz.method === 'browser', 'usb', t('mBrowser'), serialOk() ? t('mBrowserHelp') : esc(browserNo), "wiz.method = 'browser'; renderWizard()", serialOk() ? '' : 'disabled') : ''}
      ${choice(wiz.method === 'download', 'download', t('mDownload'), t('mDownloadHelp'), "wiz.method = 'download'; renderWizard()")}</div>
      ${hostBoard ? `<div class="actions" style="justify-content:flex-start;margin-top:0"><button class="text" onclick="wiz.pickPort = true; renderWizard()">${t('otherPort')}</button></div>`
        : wiz.method === 'host' ? (wiz.ports && wiz.ports.length
        ? `<div class="row"><label class="field" style="flex:1"><span>${t('usbPort')}</span><select required onchange="wiz.port = this.value || null; renderWizard()">
              <option value="">${t('choosePort')}</option>${wiz.ports.map(p => `<option value="${esc(p.path)}" ${p.path === wiz.port ? 'selected' : ''}>${esc(p.name)}${isEspressif(p) ? ' (ESP32)' : ''}</option>`).join('')}</select></label>
            <button class="plain" onclick="loadPorts()">${t('refresh')}</button></div>
          <div class="sub warnText">${t('portWarning')}</div>`
        : `<div class="row"><div class="label sub">${wiz.ports ? t('noPorts') : t('checking')}</div><button class="plain" onclick="loadPorts()">${t('refresh')}</button></div>`) : ''}
      ${provisionChoices()}
      ${wiz.method === 'download' && wiz.giveWifi && wiz.provisionInfo?.wifi_ssid ? `<p class="sub">${esc(t('downloadWifiNote'))}</p>` : ''}
      ${wiz.method !== 'download' ? `<label class="check sub"><input type="checkbox" ${wiz.backup ? 'checked' : ''} onchange="wiz.backup = this.checked">${t('backupFirst')}</label>` : ''}
      ${needsDeviceName() ? `<label class="field"><span>${t('deviceName')}</span><input id="wDeviceName" maxlength="32" autocomplete="off" placeholder="${esc(t('deviceNameExample'))}" value="${esc(wiz.deviceName || '')}" oninput="wiz.deviceName = this.value; this.removeAttribute('aria-invalid')" ${wiz.error ? 'aria-invalid="true" aria-describedby="wMethodError"' : ''}></label>` : ''}
      ${wiz.error ? `<p class="error" role="alert" id="wMethodError">${esc(wiz.error)}</p>` : ''}
      <div class="actions end"><button class="plain" onclick="wizPrev()">${t('back')}</button><button class="pri" onclick="startInstall()" ${wiz.method === 'host' && !wiz.port ? 'disabled' : ''}>${wiz.method === 'download' ? t('download') : t('install')}</button></div>`;
  } else if (wiz.step === 'arrive') {
    title = t('wArrive');
    const pv = wiz.provision || {};
    const threadFirmware = chipAndNetworkOf(wiz.file) === 'thread';
    const needsAp = threadFirmware ? !pv.thread : !pv.wifi;
    body = `${pv.download ? `<p class="sub">${esc(t('downloadedSetUp'))}</p>` : ''}<p class="sub">${esc(t('arriveGot', pv.thread, pv.wifi))}</p>
      <p class="notice" role="status">${esc(!needsAp ? t('arriveWait') : threadFirmware ? t('arriveNoThread') : t('arriveNoWifi'))}</p>
      ${pv.wifi && !threadFirmware ? `<p class="sub">${esc(t('arriveNoAp', pv.wifi))}</p>` : ''}
      ${wiz.slow ? `<p class="sub warnText">${esc(t('arriveSlow'))}</p>` : ''}
      <div class="actions end"><button class="plain" onclick="closeWizard()">${t('close')}</button>
        <button class="${wiz.slow ? 'pri' : 'plain'}" onclick="go('link')">${t('linkByHand')}</button></div>`;
  } else if (wiz.step === 'install') {
    title = t('wInstalling');
    body = `<p id="wStatus" role="status">${esc(wiz.status)}</p>${wiz.progress !== undefined ? `<div class="progress" role="progressbar" aria-label="${esc(t('wInstalling'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${wiz.progress}"><i style="width:${wiz.progress}%"></i></div>` : ''}
      ${wiz.error ? `<div class="error" role="alert">${esc(wiz.error)}</div><div class="actions end"><button class="plain" onclick="go('method')">${t('back')}</button><button class="pri" onclick="startInstall()">${t('retry')}</button></div>` : ''}`;
  } else if (wiz.step === 'setup') {
    title = t('wSetup');
    body = `${wiz.status ? `<p class="notice" role="status">${esc(wiz.status)}</p>` : ''}<ol class="steps">${TEXT.wSetupSteps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      <div class="actions end"><button class="plain" onclick="closeWizard()">${t('close')}</button><button class="pri" onclick="go('link')">${t('linkNow')}</button></div>`;
  } else if (wiz.step === 'link') {
    title = t('wLink');
    const found = state.found;
    const linkBad = id => wiz.error && wiz.errorField === id ? 'aria-invalid="true" aria-describedby="wLinkError"' : '';
    body = `<div class="sub">${t('linkHelp')}</div>
      ${found.length && !wiz.host ? `<div class="choices">${found.map(d => choice(false, 'chip', esc(appTitle(d.app)) + ' ' + esc(d.version || ''), esc(d.host), `wiz.host = '${esc(d.address)}'; renderWizard()`)).join('')}</div>` : ''}
      <form class="form" onsubmit="event.preventDefault(); startLink()">
        <label class="field"><span>${t('address')}</span><input id="wHost" required autocomplete="off" spellcheck="false" placeholder="1A2B3C4D5E6F7081.local" value="${esc(wiz.host)}" oninput="wiz.host = this.value; this.removeAttribute('aria-invalid')" ${linkBad('wHost')} ${wiz.waiting ? 'disabled' : ''}></label>
        <label class="field"><span>${t('pagePassword')}</span><input id="wPass" type="password" autocomplete="off" value="${esc(wiz.pass || '')}" oninput="wiz.pass = this.value; this.removeAttribute('aria-invalid')" ${linkBad('wPass')} ${wiz.waiting ? 'disabled' : ''}></label>
        ${wiz.waiting ? `<div class="notice">${esc(wiz.status)}</div>` : ''}
        ${wiz.error ? `<div class="error" role="alert" id="wLinkError" style="margin:0">${esc(wiz.error)}</div>` : ''}
        <div class="actions end" style="margin-top:0"><button type="button" class="plain" onclick="closeWizard()">${t('close')}</button>
          <button class="pri" type="submit" ${wiz.waiting ? 'disabled' : ''}>${t('link')}</button></div></form>`;
  } else if (wiz.step === 'done') {
    title = t('wLinked');
    const a = wiz.apply || {};
    const octo = wiz.stockOcto || wiz.octoConfig || state.proxies.some(p => p.id === wiz.linkedId && p.app === 'octo_bridge');
    body = `<p>${esc(wiz.configSpec || wiz.recipeStartedName ? t('linkedName', wiz.linkedName || '') : t('linkedText', wiz.linkedName || ''))}</p>
      ${wiz.defaultWifi === true ? '<p class="sub">The default Wi-Fi was saved on this device. If it uses Matter over Wi-Fi, it can switch to this network after a restart.</p>' : ''}
      ${wiz.defaultWifi === false ? '<p class="error" role="alert">Could not save the default configuration Wi-Fi. You can retry from Settings.</p>' : ''}
      ${wiz.recipeName && a.state !== 'error' ? `<p class="sub">${esc(t('recipeFromInstall', wiz.recipeName))}</p>` : ''}
      ${wiz.recipeStartedName ? `<p class="notice" role="status">${esc(t('recipeStarted', wiz.recipeStartedName))}</p>` : ''}
      ${a.state === 'applying' ? `<p class="notice" role="status">${t('applyingConfig')}</p>` : ''}
      ${a.state === 'review' ? '<p class="sub">Review your configuration before sending it to the linked device.</p>' : ''}
      ${a.state === 'trial' ? `<p class="notice" role="status">${t('configOnTrial', a.trial)}</p>` : ''}
      ${a.state === 'kept' ? `<p class="notice" role="status">${t('configKept')}</p>` : ''}
      ${a.state === 'applied' ? '<p class="notice" role="status">Configuration applied. The device is ready.</p>' : ''}
      ${a.state === 'error' ? `<div class="error" role="alert">${esc(t('configFailed', a.error))}</div>` : ''}
      ${wiz.linkedId && notInMatter(statuses[wiz.linkedId]) && !['applying', 'trial', 'review'].includes(a.state)
        ? `<p class="notice">${t('matterDoneStep')}</p><div class="actions" style="justify-content:flex-start"><button class="pri" onclick="const id = wiz.linkedId; completeWizard(() => openMatterWizard(id))">${t('addToMatter')}</button></div>` : ''}
      <div class="actions end">${a.state === 'trial' ? `<button class="pri" onclick="keepConfig()">${t('keep')}</button>` : `<button class="plain" onclick="completeWizard()" ${a.state === 'applying' ? 'disabled' : ''}>${t('done')}</button>`}
        ${a.state === 'review' ? `<button class="pri" id="wReviewChanges" onclick="applyConfig()">${t('reviewNow')}</button>` : ''}
        ${wiz.linkedId && a.state !== 'trial' && a.state !== 'applying' && a.state !== 'review' ? `<button class="${['kept', 'applied'].includes(a.state) ? 'plain' : 'pri'}" onclick="const w = wiz; completeWizard(() => openDevice(w.linkedId, 'connections'))">${octo ? t('setUpBeds') : t(['kept', 'applied'].includes(a.state) ? 'openDevice' : 'setUpConnections')}</button>` : ''}</div>`;
  }
  $('#wTitle').textContent = title;
  $('#taskTitle').textContent = progress ? `${title} · ${progress}` : title;
  const active = document.activeElement;
  const held = !$('#wBody').contains(active) ? null : active.id ? '#' + CSS.escape(active.id)
    : active.getAttribute('onclick') ? `[onclick="${CSS.escape(active.getAttribute('onclick'))}"]` : null;
  $('#wBody').innerHTML = (progress ? `<progress class="setup-steps" aria-label="${esc(progress)}" value="${n-first+1}" max="${flow.length-first}"></progress>` : '') + body;
  if (held && !$('#wBody').contains(document.activeElement)) $('#wBody').querySelector(held)?.focus({preventScroll: true});
  if (wiz.step === 'link' && wiz.error && wiz.focusError) { wiz.focusError = false; $('#' + wiz.errorField)?.focus(); }
  if (wiz.step === 'configure' && !wiz.octoConfig) {
    if (!wiz.editorReady) {
      wiz.editorReady = true;
      wizEditor.host = null;
      if (wiz.configText) wizEditor.loadText(wiz.configText);
      else { wizEditor.load('', [], wizPins()); wizEditor.picking = true; }
      wizEditor.board = wiz.chip || null; wizEditor.pins = wizPins();
    }
    wizEditor.mount($('#wizEditor'));
  }
  const pass = $('#wPass');
  if (pass && !wiz.waiting) (wiz.host ? pass : $('#wHost')).focus();
}

// The chip an image is for, from its name (tools/release_manifest.py)
function chipOfFile(file) {
  const app = (file || '').replace(/-factory\.bin$/, '').replace(/-[^-]*$/, '');
  if (/_wifi$/.test(app)) return 'esp32c6';
  const m = app.match(/_(esp32c6|esp32h2|esp32s3|esp32c3|esp32c5|esp32)$/);
  return m ? m[1] : 'esp32c6';
}

// Generic firmware takes a configuration: the release's or an own build of a config
function isGenericFile(file) {
  const saved = (specs || []).find(sp => sp.factory.includes(file));
  return saved ? saved.app === 'generic' : /^mb_generic(_[a-z0-9]+)?-/.test(file);
}

const wizEditor = new ConfigEditor('wiz');
wizEditor.onChange = () => { if (wiz) wiz.editorDirty = true; };

async function configureNext() {
  try { wiz.configSpec = await wizEditor.get(); }
  catch (e) {
    wiz.error = wizEditor.mode === 'yaml' ? t('yamlError', e.message) : e.message;
    renderWizard();
    wizEditor.host?.querySelector('.pin-field select[aria-invalid="true"]')?.focus();
    return;
  }
  if (!(wiz.configSpec.name || '').trim()) { wiz.error = t('needDeviceName'); renderWizard(); return; }
  if (wizEditor.noBluetooth() && wizEditor.usesBluetooth()) { wiz.error = t('boardNoBluetooth', BOARDS[wiz.chip].name); renderWizard(); return; }
  // Components are code: only firmware built from a config has them
  if (wizEditor.components.length && !(specs || []).some(sp => sp.factory.includes(wiz.file))) {
    wiz.error = t('needsBuild'); renderWizard(); return;
  }
  if (wiz.saveConfig) {
    const r = await api('api/specs', {text: wizEditor.text()});
    if (r.error) { wiz.error = r.error; renderWizard(); return; }
    invalidateSpecs();
  }
  if (wiz.saveConfig) wiz.editorDirty = false;
  // Kept by the add-on under the board's MAC, so linking it later (another
  // day, another browser) still ends with this configuration on the device
  wiz.pendingRecipe = {text: wizEditor.text(), name: wiz.configSpec.name, slug: wiz.configSlug || '',
    lines: [...provisionLines(wiz.configSpec, wizEditor.drivers || []), ...modelLines(wiz.recipe?.title, wiz.file)]};
  go('method');
}

// What the device is (the recipe's own name, "AirGradient ONE"), which the
// firmware gives every connection as ProductName: Model in Apple Home.
// Generic firmware 0.1.47 and later know "model"
function modelLines(title, file) {
  const model = (title || '').trim().replace(/\s+/g, ' ').slice(0, 32);
  const v = (String(file || '').match(/-(\d+)\.(\d+)\.(\d+)(?:-factory)?\.bin$/) || []).slice(1).map(Number);
  const known = v.length === 3 && (v[0] > 0 || v[1] > 1 || (v[1] === 1 && v[2] >= 47));
  return model && known ? [`model ${model}`] : [];
}

// A configuration as the console lines that set it on a new device: what the
// firmware runs at its first start when the add-on installs it (server.py)
function provisionLines(spec, drivers) {
  const fresh = {name: '', draft: [], groups: []};
  return [...bleLines(null, spec.ble), ...diffLines(fresh, spec.rows, spec.name, spec.drivers || drivers),
    ...ruleLines([], spec.rules || [])];
}

// After linking: the configuration onto the device's draft, a restart with it
// on trial, then the user keeps it
async function applyConfig() {
  const id = wiz.linkedId, spec = wiz.configSpec;
  wiz.apply = {state: 'applying'};
  renderWizard();
  try {
    const io = JSON.parse(await proxyCommand(id, 'io json')).io;
    const st = await api(`api/proxy/${id}/status`);
    if (tooOld(running(st), spec.rows)) throw new Error(t('firmwareTooOld', MIN_NEW_TYPES));
    const missing = missingType(spec.rows, io.drivers);
    if (missing) throw new Error(t('missingComponent', missing));
    const drivers = (io.drivers || []).concat(spec.drivers || []);
    let bluetooth = [], rules = [];
    if (spec.ble) {
      const deviceBle = JSON.parse(await proxyCommand(id, 'bledev json')).bledev;
      requireBedFirmware(deviceBle, spec.ble);
      bluetooth = bleLines(bleFromDevice(deviceBle), spec.ble);
    }
    const connections = diffLines(io, spec.rows, spec.name, drivers);
    if (spec.rules && spec.rules.length) {
      let have = null;
      try { have = JSON.parse(await proxyCommand(id, 'rule json')).rules; } catch (e) {}
      if (have) rules = ruleLines(have, spec.rules);
    }
    if (io.trial > 0) throw new Error('Keep or revert the current connection changes on the device before applying this configuration.');
    const {changes, restart} = configurationReview(io, spec.rows, spec.name, drivers, connections, bluetooth, rules);
    const lines = [...bluetooth, ...connections, ...rules];
    if ((lines.length || io.changed) && !await reviewConfiguration(wiz.linkedName, changes, restart)) {
      wiz.apply = {state: 'review'};
      renderWizard();
      $('#wReviewChanges')?.focus();
      return;
    }
    await sendLines(id, lines);
    if (!JSON.parse(await proxyCommand(id, 'io json')).io.changed) {
      wiz.apply = {state: 'applied'}; renderWizard(); recipeDone(id); return;
    }
    try { await proxyCommand(id, 'io apply'); } catch (e) {}
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 3000));
      if (!wiz) return;
      try {
        const now = JSON.parse(await proxyCommand(id, 'io json')).io;
        if (now.trial > 0) { wiz.apply = {state: 'trial', trial: now.trial}; renderWizard(); return; }
      } catch (e) {}
    }
    throw new Error(t('notReachable'));
  } catch (e) {
    if (wiz) { wiz.apply = {state: 'error', error: e.message}; renderWizard(); }
  }
}
// The recipe that waited for this device is on it now (or set aside)
async function recipeDone(id) {
  if (!state.proxies.some(p => p.id === id && p.recipe)) return;
  try { await api(`api/proxy/${id}/recipe`, {}); } catch (e) {}
  refresh();
}
async function keepConfig() {
  try { await proxyCommand(wiz.linkedId, 'io confirm'); wiz.apply = {state: 'kept'}; recipeDone(wiz.linkedId); }
  catch (e) { wiz.apply = {state: 'error', error: e.message}; }
  renderWizard();
  loadStatuses();
}

// Install via USB in the browser (Web Serial, esptool-js 0.7.0 shipped with
// the add-on): optional full-flash backup first, then the factory image at 0
const isEspressif = p => /espressif|usb_jtag|esp32/i.test(p.path + p.name);

async function loadPorts() {
  if (wiz.portsLoading) return;
  wiz.portsLoading = true;
  wiz.ports = null;
  renderWizard();
  const r = await api('api/serial');
  if (!wiz) return;
  wiz.portsLoading = false;
  // Espressif's own USB first; nothing chosen for the user: other ports may be a
  // Zigbee stick or another device that must not be touched
  wiz.ports = (r.ports || []).sort((a, b) => isEspressif(b) - isEspressif(a));
  if (!wiz.ports.some(p => p.path === wiz.port)) wiz.port = null;
  renderWizard();
}

// On the Home Assistant machine: the add-on runs esptool as a job; follow it here
async function installOnHost() {
  const port = wiz.ports.find(p => p.path === wiz.port);
  if (!port || !await confirmAction('Install firmware?', t('confirmPort', port.name), 'Install firmware')) return;
  wiz.step = 'install'; wiz.error = ''; wiz.progress = 0; wiz.status = t('usbConnecting');
  renderWizard();
  const r = await api('api/flash', {port: wiz.port, file: wiz.file, backup: wiz.backup, recipe: wiz.pendingRecipe || null, wifi: !!wiz.giveWifi});
  if (!r.started) { wiz.error = r.error || t('jobBusy'); renderWizard(); return; }
  for (;;) {
    await new Promise(res => setTimeout(res, 1500));
    if (!wiz) return;
    const j = await api('api/job');
    const p = j.progress || {};
    wiz.status = p.phase || t('usbConnecting');
    wiz.progress = p.total ? Math.round(100 * p.done / p.total) : 0;
    if (!j.running) {
      if (j.ok) { wiz.status = ''; afterInstall(j.provision); }
      else { wiz.error = (j.log.trim().split('\n').filter(l => !l.startsWith('==')).pop() || t('jobFailed')); renderWizard(); }
      return;
    }
    renderWizard();
  }
}

// The network a firmware file runs on, from its name (tools/release_manifest.py)
function chipAndNetworkOf(file) {
  const app = (file || '').replace(/-factory\.bin$/, '').replace(/-[^-]*$/, '');
  if (/_wifi$/.test(app)) return 'wifi';
  return ['esp32c6', 'esp32h2'].includes(chipOfFile(file)) ? 'thread' : 'wifi';
}
// What the add-on gives a board it installs over USB: Thread from Home
// Assistant by itself, the Wi-Fi from Settings when chosen
function provisionChoices() {
  const info = wiz.provisionInfo;
  if (!info) return '';
  const thread = chipAndNetworkOf(wiz.file) === 'thread';
  return `${thread ? `<p class="sub">${esc(t(info.thread ? 'autoThread' : 'noAutoThread'))}</p>` : ''}
    ${info.wifi_ssid ? `<label class="check sub"><input type="checkbox" ${wiz.giveWifi ? 'checked' : ''} onchange="wiz.giveWifi = this.checked" aria-describedby="wGiveWifiHelp">${esc(t('giveWifi', info.wifi_ssid))}</label>
      <p class="sub" id="wGiveWifiHelp" style="margin:0 0 8px 24px">${esc(t('giveWifiHelp'))}</p>` : ''}`;
}

// Installed: a board the add-on set up waits to show up (already linked);
// any other goes through its setup network and Link
function afterInstall(provision) {
  wiz.provision = provision || {provisioned: false};
  if (!wiz.provision.provisioned) { go('setup'); return; }
  wiz.arriveSince = Date.now();
  go('arrive');
  waitForArrival(wiz);
}
async function waitForArrival(current) {
  while (wiz === current && current.step === 'arrive') {
    await new Promise(r => setTimeout(r, 4000));
    if (wiz !== current || current.step !== 'arrive') return;
    try { await refresh(); } catch (e) { continue; }
    const p = state.proxies.find(x => x.device_id === current.provision.board || (x.board && x.board === current.provision.board));
    if (p) { arrived(current, p); return; }
    if (!current.slow && Date.now() - current.arriveSince > 4 * 60 * 1000) { current.slow = true; renderWizard(); }
  }
}
async function arrived(current, p) {
  current.linkedId = p.id;
  current.linkedName = p.name;
  go('done');
  loadStatuses();
  if (p.recipe) {
    // Firmware from before the recipe ran at its first start: the normal Apply
    try {
      if (!current.configSpec) current.configSpec = await parseSpec(p.recipe.text);
      current.recipeName = p.recipe.name || current.configSpec.name;
      if (wiz === current) applyConfig();
    } catch (e) { if (wiz === current) { current.apply = {state: 'error', error: e.message}; renderWizard(); } }
  } else if (current.provision.recipe) {
    current.recipeStartedName = current.pendingRecipe?.name || '';
    current.apply = {state: 'applied'};
    renderWizard();
  }
}
async function loadProvisionInfo() {
  if (wiz.provisionInfo !== undefined) return;
  wiz.provisionInfo = null;
  try { wiz.provisionInfo = await api('api/provision-info'); } catch (e) { wiz.provisionInfo = {}; }
  if (wiz.provisionInfo?.wifi_ssid && wiz.giveWifi === undefined) wiz.giveWifi = true;
  renderWizard();
}

// Generic firmware installed without a configuration still gets the name
// the user gives it, never the firmware's "Matter Builder"
function needsDeviceName() {
  return !wiz.configSpec && !wiz.octoConfig && isGenericFile(wiz.file);
}

async function startInstall() {
  if (needsDeviceName()) {
    const name = (wiz.deviceName || '').trim().replace(/\s+/g, ' ');
    if (!name) { wiz.error = t('needDeviceName'); renderWizard(); $('#wDeviceName')?.focus(); return; }
    wiz.error = '';
    wiz.pendingRecipe = {text: specYaml(name, []), name, slug: '', lines: [`name ${name}`]};
  }
  if (wiz.method === 'host') { installOnHost(); return; }
  if (wiz.method === 'download') {
    // Set up like a board on USB (the add-on's key, the recipe, the Wi-Fi when
    // ticked), without a MAC: the add-on knows it by its key when it shows up
    let provision = null, data;
    try {
      const res = await fetch('api/provision', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({file: wiz.file, mac: '', wifi: !!wiz.giveWifi, recipe: wiz.pendingRecipe || null})});
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || t('jobFailed'));
      try { provision = JSON.parse(res.headers.get('X-MB-Provision') || 'null'); } catch (e) {}
      data = await res.blob();
    } catch (err) { wiz.error = err.message; renderWizard(); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data);
    a.download = wiz.file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    wiz.status = t(provision?.provisioned ? 'downloadedSetUp' : 'downloaded');
    afterInstall(provision);
    return;
  }
  wiz.step = 'install'; wiz.error = ''; wiz.progress = undefined;
  const say = (text, progress) => { if (!wiz) return; wiz.status = text; wiz.progress = progress; renderWizard(); };
  say(t('usbPick'));
  let transport = null;
  try {
    const {ESPLoader, Transport} = await import('./esptool.js');
    const port = await navigator.serial.requestPort();
    transport = new Transport(port, false);
    say(t('usbConnecting'));
    const quiet = {clean() {}, writeLine() {}, write() {}};
    const loader = new ESPLoader({transport, baudrate: 460800, terminal: quiet});
    const chip = await loader.main();
    // The board must be the firmware's chip (the classic ESP32 reports its die, e.g. ESP32-D0WD-V3)
    const want = (wiz.choice && wiz.choice.chip) || chipOfFile(wiz.file);
    const label = want === 'esp32' ? 'ESP32' : (BOARDS[want] || {name: want}).name;
    if (chipKey(chip) !== want) throw new Error(t('wrongChip', chip.split(' ')[0], label));
    let mac = '';
    try { mac = await loader.chip.readMac(loader); } catch (e) {}
    say(t('usbChip', chip));
    const flashMb = parseInt(await loader.detectFlashSize(), 10);
    const needMb = (BOARDS[want] || {flash: 8}).flash;  // two app slots: 1984 KB each with 4 MB, 3 MB each with 8
    if (flashMb && flashMb < needMb) throw new Error(t('smallFlash', flashMb, needMb));
    if (wiz.backup) {
      const size = loader.flashSizeBytes(flashMb ? `${flashMb}MB` : '8MB');
      const backup = await loader.readFlash(0, size, (_, got) => say(t('usbBackup', Math.round(100 * got / size)), Math.round(100 * got / size)));
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([backup]));
      link.download = `backup-${want}-${new Date().toISOString().slice(0, 10)}.bin`;
      link.click();
    }
    // The image set up for this board (its network, the add-on's key, the
    // recipe); the plain image when its MAC could not be read
    let data, provision = null;
    if (mac) {
      const res = await fetch('api/provision', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({file: wiz.file, mac, wifi: !!wiz.giveWifi, recipe: wiz.pendingRecipe || null})});
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || t('jobFailed'));
      try { provision = JSON.parse(res.headers.get('X-MB-Provision') || 'null'); } catch (e) {}
      data = new Uint8Array(await res.arrayBuffer());
    } else {
      data = new Uint8Array(await (await fetch(`api/download/${encodeURIComponent(wiz.file)}`)).arrayBuffer());
    }
    await loader.writeFlash({fileArray: [{data, address: 0}], flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
      eraseAll: false, compress: true, reportProgress: (_, written, total) => say(t('usbWriting', Math.round(100 * written / total)), Math.round(100 * written / total))});
    await loader.after('hard_reset');
    if (wiz?.pendingRecipe && !provision) {
      try { await api('api/pending-recipe', {mac, recipe: wiz.pendingRecipe}); } catch (e) {}
    }
    if (wiz) { wiz.status = ''; afterInstall(provision); }
  } catch (e) {
    if (wiz) { wiz.error = e.message || String(e); renderWizard(); }
  } finally {
    if (transport) try { await transport.disconnect(); } catch (e) {}
  }
}

// Linking: the password, then a press of the device's BOOT button
async function startLink() {
  const host = $('#wHost').value.trim(), password = $('#wPass').value;
  const fail = (field, text) => { wiz.error = text; wiz.errorField = field; wiz.focusError = true; renderWizard(); };
  if (!host) return fail('wHost', t('needAddress'));
  wiz.error = '';
  let r;
  try { r = await api('api/link', {host, password}); } catch (err) { r = {error: err.message}; }
  if (r.error) return r.error === 'wrong password' ? fail('wPass', t('wrongPassword')) : fail('wHost', r.error);
  wiz.waiting = true;
  const until = Date.now() + r.seconds * 1000;
  const poll = async () => {
    if (!wiz) return;
    const s = await api(`api/link/${r.link}`);
    if (s.state === 'linked') {
      await refresh();
      if (!wiz) return;
      const added = state.proxies.find(p => p.id === s.id);
      wiz.waiting = false;
      wiz.defaultWifi = s.default_wifi;
      wiz.linkedId = s.id;
      wiz.linkedName = added ? added.name : host;
      wiz.pass = '';
      // The recipe this board was installed with, kept by the add-on: also
      // when this wizard is not the one that installed it
      if (!wiz.configSpec && s.recipe) {
        try { wiz.configSpec = await parseSpec(s.recipe.text); wiz.recipeName = s.recipe.name || wiz.configSpec.name; }
        catch (e) { wiz.apply = {state: 'error', error: e.message}; }
      }
      go('done');
      loadStatuses();
      if (wiz.configSpec && wiz.linkedId) applyConfig();
      return;
    }
    if (s.state !== 'waiting') { wiz.waiting = false; wiz.error = t('notLinked'); renderWizard(); return; }
    wiz.status = t('pressBoot', Math.max(0, Math.round((until - Date.now()) / 1000)));
    renderWizard();
    wiz.linkTimer = setTimeout(poll, 2000);
  };
  poll();
}
