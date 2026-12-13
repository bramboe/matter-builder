// ---------------------------------------------------------------- catalog
// catalog.json from the project's GitHub Pages: the official source and every
// community source (tools/build_catalog.py). Without it, the official release
// and the example recipes. Firmware installs only from a source the user
// added, with its key pinned; a recipe is only connections, no code.
let catalogData = null, catalogError = null, catalogLoading = false;
const rowsOf = conns => (conns || []).map(x => ({slot: x.slot, type: x.type, pin: x.pin, pin2: x.scl, inverted: x.inverted, name: x.name,
  code: x.code || '', mac: x.mac || '', number: x.number || 0, number2: x.number2 || 0, power: x.power || 'off', off_after: x.off_after || 0,
  controls: x.controls === undefined ? null : x.controls, group: x.group || ''}));

function localCatalogVariants(app, version) {
  return (state.releases || []).filter(r => r.official && baseApp(r.app) === app && r.version === version).map(r => ({
    chip: r.chip, network: r.network,
    factory: (state.release_factory || []).find(f => f.official && f.app === r.app && f.version === r.version)?.file,
  }));
}
function localCatalog() {
  const items = [];
  const own = (state.sources || []).find(s => s.official) || {};
  const releases = state.releases.filter(r => r.official);
  for (const app of new Set(releases.map(r => baseApp(r.app)))) {
    const pkg = (state.packages || []).find(p => p.official && p.app === app) || {};
    const release = releases.filter(r => baseApp(r.app) === app).sort((a, b) => newer(a.version, b.version) ? -1 : 1)[0];
    items.push({kind: 'firmware', id: `${own.repo}/${app}`, source: own.repo, official: true, verified: true, app,
      title: appTitle(app), description: pkg.description, requires: pkg.requires,
      version: release.version, variants: localCatalogVariants(app, release.version)});
  }
  for (const r of recipes || []) items.push({kind: 'recipe', source: own.repo, official: true, verified: true, ...r});
  return items;
}
const catalogItems = () => catalogData ? catalogData.items : localCatalog();

const catalogBoardName = chip => BOARDS[chip]?.name || String(chip).toUpperCase();
// The chips of the linked devices: "My boards" in the catalog's board filter
function myBoardChips() {
  if (!state) return [];
  return [...new Set(state.proxies.map(p => {
    const app = running(statuses[p.id])?.app || p.app || '';
    if (isGenericApp(app)) { const variant = app.slice('mb_generic'.length + 1); return !variant || variant === 'wifi' ? 'esp32c6' : variant; }
    return app === 'octo_bridge' ? 'esp32c6' : '';
  }).filter(chip => BOARDS[chip]))].sort();
}
const catalogBleRequired = it => (it.requires || []).includes('bluetooth') ||
  (it.kind === 'recipe' && rowsNeed(rowsOf(it.connections)).includes('bluetooth'));

const measurementRecipe = it => it.kind === 'recipe' &&
  (it.connections || []).some(connection => ['scd4x', 'pulse_meter'].includes(connection.type));
// A recipe with a type of generic 0.1.38 (leak, blinds, thermostats …)
const extraTypesRecipe = it => it.kind === 'recipe' &&
  (it.connections || []).some(connection => FIRMWARE_DRIVERS.some(d => d.type === connection.type));
// The display's lines (setting 2): [bit, label] in their order on the screen; bit 0 is
// upside down and bit 10 °F (tools/mb_generate.py DISPLAY_ITEMS, firmware display.cpp)
const DISPLAY_LINES = [[1, 'Clock'], [2, 'Date'], [3, 'CO2'], [12, 'PM0.3'], [11, 'PM1.0'], [4, 'PM2.5'], [13, 'AQI'], [5, 'PM10'],
  [6, 'Temperature'], [7, 'Humidity'], [8, 'VOC'], [9, 'NOx']];
// What a type's numeric settings mean, for a control that says so instead of a bare
// number: options (a choice), connection (another connection of these types, by
// slot), unit and scale (the value in a unit), placeholder (0 means this default)
const NUMBER_UI = {
  oled: {number: {label: 'Controller', options: [[0, 'SH1106 (AirGradient ONE)'], [1, 'SSD1306']]}},
  thermostat: {number: {label: 'Temperature from', connection: ['sht4x', 'scd4x', 'bme280', 'ble_sensor']},
    number2: {label: 'Margin', unit: '°C', scale: 10, placeholder: '0.5'}},
  cover: {number: {label: 'Travel time', unit: 's', placeholder: '20'}},
  pms5003: {number: {label: 'PM2.5 correction', options: [[0, 'None (as measured)'], [1, 'US EPA 2021 (needs a humidity sensor)']]}},
  soil_moisture: {number: {label: 'Reading when dry', placeholder: '2800'}, number2: {label: 'Reading in water', placeholder: '1200'}},
  ble_command: {number: {label: 'Command', options: [1, 2, 3, 4, 5, 6, 7, 8].map(n => [n, `Command ${n}`])}},
};
// A recipe with the AirGradient types (S8, PMS5003, SGP41, display …) needs generic 0.1.42
const airTypesRecipe = it => it.kind === 'recipe' &&
  (it.connections || []).some(connection => ['senseair_s8', 'pms5003', 'hw_watchdog', 'sgp41', 'oled'].includes(connection.type));
// Fan, valve and thermostat do not fit the ESP32-C3's firmware
const NOT_ON_C3 = ['fan', 'fan_speed', 'valve', 'thermostat'];

function catalogVariants(it) {
  if (it.kind === 'firmware') return it.variants || (it.official ? localCatalogVariants(it.app, it.version) : []);
  if (it.custom_build) return [];
  const generic = catalogItems().find(x => x.official && x.kind === 'firmware' && x.app === 'mb_generic');
  if (measurementRecipe(it) && (!generic || newer('0.1.31', generic.version))) return [];
  if (extraTypesRecipe(it) && (!generic || newer('0.1.38', generic.version))) return [];
  if (airTypesRecipe(it) && (!generic || newer('0.1.42', generic.version))) return [];
  const c3Less = (it.connections || []).some(connection => NOT_ON_C3.includes(connection.type));
  // A recipe that names a board other than the default (device: board: esp32-c3, the
  // AirGradient ONE) is made for that board's hardware: it fits only that chip
  const board = it.board && it.board !== 'esp32-c6' ? String(it.board).replace(/-/g, '') : null;
  return (generic ? catalogVariants(generic) : []).filter(v => (!catalogBleRequired(it) || BOARDS[v.chip]?.bluetooth) &&
    !(c3Less && v.chip === 'esp32c3') && (!board || v.chip === board));
}

function recipeHeader(text) {
  return (String(text || '').match(/^# (?:Summary|Setup):[^\r\n]*/gm) || [])
    .map(line => line + '\n').join('');
}

function recipeSetupHtml(text) {
  const steps = [...String(text || '').matchAll(/^# Setup:[ \t]*([^\r\n]+)/gm)]
    .map(([, step]) => step.trim()).filter(Boolean);
  if (!steps.length) return '';
  return `<details open style="margin:8px 0"><summary>${t('recipeSetup')}</summary>
    <ol class="steps">${steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol></details>`;
}

function catalogDescription(it) {
  const description = typeof it.description === 'string' ? it.description.trim() : '';
  const summary = description || String(it.text || '').match(/^# Summary:[ \t]*([^\r\n]+)/m)?.[1].trim();
  if (summary) return summary;
  const rows = rowsOf(it.connections);
  if (rows.length === 1 && TEXT.typeHelp[rows[0].type]) return TEXT.typeHelp[rows[0].type];
  const names = [...new Set(rows.map(r => r.name || TEXT.types[r.type] || r.type))];
  if (!names.length) return t('catalogNoDescription');
  const short = names.slice(0, 3);
  if (names.length > 3) short.push(t('catalogMoreConnections', names.length - 3));
  return t('catalogConnections', short.join(', '));
}

function catalogNetworks(it, variants) {
  const networks = variants.map(v => v.network).filter(Boolean);
  return [...new Set(networks.length ? networks : it.kind === 'firmware' ? [].concat(it.network || []) : [])];
}

function catalogBluetooth(it, variants) {
  if (catalogBleRequired(it)) return 'required';
  if (it.kind === 'firmware' && it.official && it.app === 'mb_generic' && variants.some(v => BOARDS[v.chip]?.bluetooth)) return 'optional';
  return null;
}

function catalogCompatibility(it, variants) {
  const labels = needs([], catalogNetworks(it, variants));
  const bluetooth = catalogBluetooth(it, variants);
  if (bluetooth) labels.push(t(bluetooth === 'required' ? 'catalogBle' : 'catalogBleOptional'));
  const chips = [...new Set(variants.map(v => v.chip))].filter(Boolean);
  const boards = chips.filter(chip => BOARDS[chip]?.support !== 'experimental').map(catalogBoardName);
  const experimental = chips.filter(chip => BOARDS[chip]?.support === 'experimental').map(catalogBoardName);
  return {labels, boards, experimental};
}

const catalogBoardNotice = it => `<div class="sub">${t(it.custom_build ? 'catalogCustomBuild'
  : measurementRecipe(it) ? 'recipeMeasurementsFirmware' : airTypesRecipe(it) ? 'recipeAirTypesFirmware'
  : extraTypesRecipe(it) ? 'recipeExtraTypesFirmware'
  : 'catalogBoardsUnknown')}</div>`;

function catalogBoardFacts(it, boards, experimental) {
  if (!boards.length && !experimental.length) return catalogBoardNotice(it);
  return `${boards.length ? `<div class="sub"><b>${t('catalogBoards')}</b> · ${esc(boards.join(', '))}</div>` : ''}
    ${experimental.length ? `<div class="sub"><b>${t('catalogExperimental')}</b> · ${esc(experimental.join(', '))}</div>` : ''}`;
}

function catalogCompatibilityHtml(it, {labels, boards, experimental}) {
  return `<h3>Compatibility</h3>${catalogBoardFacts(it, boards, experimental)}
    ${labels.length ? `<div class="sub">${esc(labels.join(' · '))}</div>` : ''}`;
}

function showCatalogTip(button, visible) {
  if (visible) $$('.catalog-tip-trigger[aria-expanded="true"]').forEach(open => {
    if (open !== button) open.setAttribute('aria-expanded', 'false');
  });
  button.setAttribute('aria-expanded', String(visible));
}

function catalogTip(id, glyph, label, description = label, style = '') {
  return `<span class="catalog-tip ${style}" onclick="event.stopPropagation()"
      onpointerenter="if (event.pointerType === 'mouse') showCatalogTip(this.firstElementChild, true)"
      onpointerleave="if (event.pointerType === 'mouse' && !this.firstElementChild.matches(':focus-visible')) showCatalogTip(this.firstElementChild, false)">
    <button class="catalog-tip-trigger ${style}" type="button" aria-label="${esc(label)}" ${description === label ? '' : `aria-describedby="${id}"`} aria-expanded="false"
      onfocus="if (this.matches(':focus-visible')) showCatalogTip(this, true)"
      onblur="showCatalogTip(this, false)" onclick="showCatalogTip(this, true)"
      onkeydown="if (event.key === 'Escape' && this.getAttribute('aria-expanded') === 'true') { event.preventDefault(); showCatalogTip(this, false); }">${icon(glyph)}</button>
    <span id="${id}" role="tooltip">${esc(description)}</span></span>`;
}

const PROTOCOL_ICONS = new Map([
  [NET_NAMES.wifi, {glyph: 'wifi'}],
  [NET_NAMES.thread, {glyph: 'thread'}],
  ['Bluetooth', {glyph: 'bluetooth', style: 'required'}],
  [t('catalogBle'), {glyph: 'bluetooth', style: 'required'}],
  [t('catalogBleOptional'), {glyph: 'bluetooth', style: 'optional'}],
]);

async function loadCatalog() {
  if (catalogLoading) return;
  catalogLoading = true;
  const r = await api('api/catalog').catch(e => ({error: e.message}));
  catalogData = r.catalog && Array.isArray(r.catalog.items) ? r.catalog : null;
  catalogError = r.error;
  if (!catalogData && !recipes) await loadRecipes();
  catalogLoading = false;
  render();
}

const sourceAdded = repo => (state.sources || []).some(s => s.repo === repo);
const badge = it => it.official ? `<span class="chip accent">${t('official')}</span>`
  : `<span class="chip">${t('community')}</span>${it.verified ? ` <span class="chip ok">${t('verified')}</span>` : ''}${it.liked ? ` <span class="chip ok">${t('liked')}</span>` : ''}`;

// What fits: the tested boards by name, the untested ones as a number
function catalogFit(boards, experimental) {
  if (boards.length) return boards.join(', ') + (experimental.length ? ` · +${experimental.length} untested` : '');
  return experimental.length ? `${experimental.join(', ')} (untested)` : '';
}
function protocolLabels(labels) {
  return labels.map(label => {
    const known = PROTOCOL_ICONS.get(label);
    return `<span class="chip proto ${known?.style || ''}">${known ? icon(known.glyph) : ''}${esc(label)}</span>`;
  }).join('');
}
function catalogCard(it, i) {
  const {labels, boards, experimental} = catalogCompatibility(it, catalogVariants(it));
  const sub = [it.kind === 'firmware' && it.version ? `v${it.version}` : '', catalogFit(boards, experimental)].filter(Boolean).join(' · ')
    || (it.kind === 'firmware' ? '' : t('recipe'));
  return `<div class="card" data-item="${esc(it.id || it.source + '/' + it.title)}"
    onclick="openItem(${i}, this.querySelector('.catalog-open'))">
    <div class="head"><span class="ico">${it.kind === 'firmware' ? appIcon(it.app) : icon('recipe')}</span>
      <div class="info"><h3><button type="button" class="catalog-open" aria-haspopup="dialog">${esc(it.title)}</button></h3><div class="sub">${esc(sub)}</div></div></div>
    <div class="meta catalog-description sub">${esc(catalogDescription(it))}</div>
    <div class="acts">${it.official ? '' : badge(it)}${protocolLabels(labels)}</div></div>`;
}

// Search: every word of the query has to be found, in any order. A word also
// counts through its synonyms and abbreviations. One or two letters match the
// start of a word, and an abbreviation such as "ir" only the whole word, so
// that it finds neither "air" nor "irrigation".
const SEARCH_SYNONYMS = [['ble', 'bluetooth'], ['ir', 'infrared'], ['pir', 'motion'], ['temp', 'temperature', 'thermometer'],
  ['wifi', 'wi-fi'], ['co2', 'air quality'], ['rgb', 'colour', 'color'], ['humidity', 'sht4x'], ['pwm', 'brightness', 'dimmable']];
const searchWords = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function wordFound(word, text, words) {
  if (word.includes(' ') || word.includes('-')) return text.includes(word);
  if (word.length >= 3) return text.includes(word);
  return words.includes(word) || (!SEARCH_SYNONYMS.flat().includes(word) && words.some(w => w.startsWith(word)));
}
function textMatches(text, query) {
  const words = searchWords(text);
  return searchWords(query).every(word => [word, ...SEARCH_SYNONYMS.filter(set => set.includes(word)).flat()]
    .some(option => wordFound(option, text, words)));
}
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}
// The query the catalog searches with: the typed one, or, when that finds nothing
// at all, the same query with an obvious misspelling put right
let searchFix = {typed: null, size: -1, used: ''};
function catalogSearchQuery() {
  const typed = catalogQuery.trim().toLowerCase(), items = catalogItems();
  if (searchFix.typed === typed && searchFix.size === items.length) return searchFix.used;
  let used = typed;
  if (typed && items.length && !items.some(it => textMatches(catalogSearchText(it), typed))) {
    const known = new Set(items.flatMap(it => searchWords(catalogSearchText(it))).concat(SEARCH_SYNONYMS.flat()));
    const fixed = searchWords(typed).map(word => {
      if (word.length < 5 || known.has(word) || [...known].some(w => w.startsWith(word))) return word;
      const limit = word.length >= 8 ? 2 : 1;
      return [...known].filter(w => w.length >= 4).map(w => [editDistance(word, w), w]).filter(([d]) => d <= limit).sort(([a], [b]) => a - b)[0]?.[1] || word;
    }).join(' ');
    if (fixed !== searchWords(typed).join(' ') && items.some(it => textMatches(catalogSearchText(it), fixed))) used = fixed;
  }
  searchFix = {typed, size: items.length, used};
  return used;
}
function catalogSearchText(it) {
  const {labels, boards, experimental} = catalogCompatibility(it, catalogVariants(it));
  const category = it.kind === 'recipe' ? recipeCategory(it) : '';
  const manufacturer = category === 'beds' ? bedRecipeFamilies.get(officialBedFamily(it)) : '';
  return [it.title, catalogDescription(it), it.maker, it.source, ...labels, ...boards, ...experimental, recipeCategories.get(category), manufacturer]
    .join(' ').toLowerCase();
}

const recipeCategories = new Map([
  ['lighting', 'Lighting'], ['sensors', 'Sensors'], ['climate', 'Climate'],
  ['energy', 'Energy'], ['access', 'Doors & access'], ['outdoors', 'Outdoors'],
  ['audio', 'Audio & video'], ['beds', 'Beds'], ['other', 'Other'],
]);
const officialRecipeCategories = new Map([
  ['led-strip', 'lighting'], ['light-switch', 'lighting'], ['motion-light', 'lighting'],
  ['mmwave-presence', 'sensors'], ['scd41-air-quality', 'sensors'], ['humidity-fan', 'climate'],
  ['energy-pulse-meter', 'energy'], ['garage-door-pulse', 'access'],
  ['shed', 'outdoors'], ['single-zone-irrigation', 'outdoors'], ['yamaha-receiver-ir', 'audio'],
  ['water-leak-alarm', 'sensors'], ['light-and-weather', 'sensors'], ['rain-and-frost', 'outdoors'],
  ['plant-watering', 'outdoors'], ['roller-blind', 'other'], ['fan-and-heater', 'climate'],
]);

const bedRecipeFamilies = new Map([
  ['keeson', 'Keeson'], ['leggett-platt', 'Leggett & Platt'], ['linak', 'Linak'],
  ['motosleep', 'MotoSleep'], ['octo', 'Octo'], ['okimat', 'OKIMAT'], ['reverie', 'Reverie'],
  ['richmat', 'Richmat'], ['solace', 'Solace'],
]);
const otherBedRecipes = 'other';

function officialBedFamily(item) {
  if (!item.official) return undefined;
  const slug = item.id?.split('/').at(-1) || '';
  return [...bedRecipeFamilies.keys()].find(key => key === 'octo'
    ? slug.startsWith('octo-bed-') : slug === key || slug.startsWith(key + '-'));
}

function recipeCategory(item) {
  const declared = String(item.text || '').match(/^# Category:[ \t]*([a-z]+)[ \t]*\r?$/im)?.[1].toLowerCase();
  if (recipeCategories.has(declared)) return declared;
  if (item.official) {
    const slug = item.id?.split('/').at(-1);
    if (officialBedFamily(item)) return 'beds';
    if (officialRecipeCategories.has(slug)) return officialRecipeCategories.get(slug);
  }
  const types = (item.connections || []).map(connection => connection.type).filter(type => type !== 'button');
  if (types.length && types.every(type => ['led', 'led_strip'].includes(type))) return 'lighting';
  if (types.length && types.every(type => ['motion', 'sht4x', 'scd4x', 'ble_sensor', 'ble_presence'].includes(type))) return 'sensors';
  if (types.length && types.every(type => type === 'pulse_meter')) return 'energy';
  return 'other';
}

const mobileCatalog = matchMedia('(max-width:759px)');
const defaultCatalogFilters = {sort: 'recommended', category: 'all', type: 'all', source: 'any',
  board: 'any', network: 'any', bluetooth: 'any'};
const catalogNetworkOptions = [['any', labelText('Any')], ['thread', 'Thread'], ['wifi', 'Wi-Fi']];
const catalogBluetoothOptions = [['any', labelText('Any')], ['required', labelText('Bluetooth required')], ['optional', labelText('Bluetooth optional')]];
const catalogFilterDialog = $('#catalogFilterDialog');
$('#openCatalogFilters').insertAdjacentHTML('beforeend', '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3,17V19H9V17H3M3,5V7H13V5H3M13,21V19H21V17H13V15H11V21H13M7,9V11H3V13H7V15H9V9H7M21,13V11H11V13H21M15,9H17V7H21V5H17V3H15V9Z"/></svg>');
let catalogFilters = {...defaultCatalogFilters}, draftCatalogFilters, selectedBedFamily = '';
const sortOptions = [
  ['recommended', labelText('Recommended')], ['newest', labelText('Newest')], ['downloads', labelText('Most downloads')], ['stars', labelText('Most GitHub stars')],
  ['az', labelText('Name A–Z')], ['za', labelText('Name Z–A')],
];

function matchesCatalogCompatibility(it, {board, network, bluetooth}) {
  if (board === 'any' && network === 'any' && bluetooth === 'any') return true;

  let variants = catalogVariants(it);
  if (board !== 'any') {
    const chosen = board.split(',');
    variants = variants.filter(variant => chosen.includes(variant.chip));
    if (!variants.length) return false;
  }
  if (network !== 'any') {
    if (variants.length) {
      variants = variants.filter(variant => variant.network === network);
      if (!variants.length) return false;
    } else if (!catalogNetworks(it, variants).includes(network)) {
      return false;
    }
  }
  return bluetooth === 'any' || catalogBluetooth(it, variants) === bluetooth;
}

function catalogMatches(items, filters, query) {
  const {type, source, category} = filters;
  return items.filter(it => (type === 'all' || it.kind === type) &&
    (source === 'any' || source !== 'mine' && (source === 'official') === !!it.official) &&
    (category === 'all' || (it.kind === 'recipe' && recipeCategory(it) === category)) &&
    matchesCatalogCompatibility(it, filters) &&
    (!query || textMatches(catalogSearchText(it), query)));
}

// The filters as lists of single choices, each with the number of items it leaves.
// Firmware, recipes and the recipe categories are one tree: what the item is.
const catalogKind = filters => filters.category !== 'all' ? 'cat:' + filters.category : filters.type;
function chooseCatalogFilter(filters, name, value, checked) {
  if (name === 'board' && value === 'mine') filters.board = checked ? myBoardChips().join(',') || 'any' : 'any';
  else if (name === 'board') {  // boards combine: any of the checked ones
    const chosen = new Set(filters.board === 'any' ? [] : filters.board.split(','));
    if (checked) chosen.add(value); else chosen.delete(value);
    filters.board = [...chosen].sort().join(',') || 'any';
  } else if (name !== 'kind') filters[name] = value;
  else if (value.startsWith('cat:')) Object.assign(filters, {type: 'all', category: value.slice(4)});
  else Object.assign(filters, {type: value, category: 'all'});
}
function catalogFilterGroups(filters, withSort) {
  const items = catalogItems(), query = catalogSearchQuery();
  const left = changes => catalogMatches(items, {...filters, ...changes}, query).length + myRecipes({...filters, ...changes}, query).length;
  const present = new Set(items.filter(it => it.kind === 'recipe').map(recipeCategory));
  const boards = new Set([...items.flatMap(it => catalogVariants(it).map(variant => variant.chip)),
    ...(specs || []).filter(sp => sp.app === 'generic' || sp.app === 'octo_bridge').map(sp => chipKey(sp.board || 'esp32-c6'))].filter(Boolean));
  const chosenBoards = filters.board === 'any' ? [] : filters.board.split(',');
  chosenBoards.forEach(chip => boards.add(chip));
  const untested = chip => BOARDS[chip]?.support === 'experimental';
  const boardOptions = [...boards].map(chip => [chip, catalogBoardName(chip)])
    .sort(([a, x], [b, y]) => Number(untested(a)) - Number(untested(b)) || x.localeCompare(y));
  const mine = myBoardChips();
  const options = (name, title, pairs) => ({name, title, options: pairs.map(([value, label]) =>
    ({value, label, count: left({[name]: value}), checked: filters[name] === value}))});
  const kind = catalogKind(filters);
  const kinds = [['all', t('filterAll'), {type: 'all', category: 'all'}], ['firmware', 'Firmware', {type: 'firmware', category: 'all'}],
    ['recipe', t('filterRecipes'), {type: 'recipe', category: 'all'}],
    ...[...recipeCategories].filter(([key]) => present.has(key) || filters.category === key)
      .map(([key, label]) => ['cat:' + key, label, {type: 'all', category: key}, true])];
  return [
    ...(withSort ? [{name: 'sort', title: labelText('Sort'), options: availableSorts().map(([value, label]) => ({value, label, checked: filters.sort === value}))}] : []),
    {name: 'kind', title: labelText('Category'), options: kinds.map(([value, label, changes, child]) =>
      ({value, label, child, count: left(changes), checked: kind === value}))},
    {name: 'board', title: labelText('Board'), multi: true, none: labelText('Any board'),
      help: 'Supported boards are tested on real hardware. Untested boards are built from the documentation and should work, but nobody has tried them yet.',
      options: [
        ...(mine.length ? [{value: 'mine', label: labelText('My boards'), note: mine.map(catalogBoardName).join(', '),
          count: left({board: mine.join(',')}), checked: filters.board === mine.join(',')}] : []),
        ...boardOptions.map(([value, label]) => ({value, label, note: untested(value) ? 'untested' : '',
          count: left({board: value}), checked: filters.board !== mine.join(',') && chosenBoards.includes(value)}))]},
    {...options('network', t('network'), catalogNetworkOptions),
      help: 'Wi-Fi uses your wireless network. Thread requires a Thread border router.'},
    {...options('bluetooth', 'Bluetooth', catalogBluetoothOptions),
      help: 'Required means Bluetooth is needed to talk to an accessory. Optional means it can be enabled for compatible accessories.'},
    {...options('source', t('source'), [['any', labelText('Any')], ['official', t('official')], ['community', 'Community'], ['mine', t('myConfigs')]]),
      options: [['any', labelText('Any')], ['official', t('official')], ['community', 'Community'], ['mine', t('myConfigs')]].map(([value, label]) => {
        const changed = {...filters, source: value};
        return {value, label, count: catalogMatches(items, changed, query).length + myRecipes(changed, query).length, checked: filters.source === value};
      })},
  ];
}
const filterOption = (group, option, prefix = '') => `<label class="${option.child ? 'child' : ''}">
  <input type="${group.multi ? 'checkbox' : 'radio'}" name="${prefix}${group.name}" value="${esc(option.value)}" ${option.checked ? 'checked' : ''}><span>${esc(option.label)}${option.note ? ` <span class="sub">· ${esc(option.note)}</span>` : ''}</span>
  ${option.count === undefined ? '' : `<span class="sub" data-count>${option.count}</span>`}</label>`;

// Desktop: the filters stay in view beside the list and apply at once
function renderCatalogSidebar() {
  const side = $('#catalogSidebar'), active = document.activeElement;
  const focused = side.contains(active) && active.name ? [active.name, active.value] : null;
  setHtml(side, catalogFilterGroups(catalogFilters, false).map(group => `<fieldset class="filter-group">
    <legend>${group.title}${group.help ? catalogTip(`filter-help-${group.name}`, 'help', `About ${group.title}`, group.help) : ''}</legend>
    ${group.options.map(option => filterOption(group, option, 'side-')).join('')}</fieldset>`).join(''));
  if (focused && !side.contains(document.activeElement)) {
    side.querySelector(`input[name="${focused[0]}"][value="${CSS.escape(focused[1])}"]`)?.focus({preventScroll: true});
  }
}
$('#catalogSidebar').onchange = ({target}) => {
  const next = {...catalogFilters};
  chooseCatalogFilter(next, target.name.slice(5), target.value, target.checked);
  setCatalogFilters(next);
};

function updateCatalogSheet() {
  const filters = draftCatalogFilters;
  for (const group of catalogFilterGroups(filters, true)) {
    const row = $(`#catalogFilterGroups details[data-group="${group.name}"]`);
    const options = new Map(group.options.map(option => [option.value, option]));
    for (const input of row.querySelectorAll('input')) {
      const option = options.get(input.value);
      input.checked = !!option?.checked;
      if (option?.checked) row.querySelector('[data-summary]').textContent = option.label;
      const count = input.parentElement.querySelector('[data-count]');
      if (count) count.textContent = option?.count ?? 0;
    }
    if (group.multi) {
      row.querySelector('[data-summary]').textContent = group.options.filter(option => option.checked).map(option => option.label).join(', ') || group.none;
    }
  }
  const count = catalogMatches(catalogItems(), filters, catalogSearchQuery()).length + myRecipes(filters, catalogSearchQuery()).length;
  $('#applyCatalogFilters').textContent = `View ${count} ${count === 1 ? 'result' : 'results'}`;
}

$('#openCatalogFilters').onclick = () => {
  if (!mobileCatalog.matches) return;
  draftCatalogFilters = {...catalogFilters};
  $('#catalogFilterGroups').innerHTML = catalogFilterGroups(draftCatalogFilters, true).map(group => `<details class="catalog-sheet-group" data-group="${group.name}">
    <summary><span><b>${group.title}</b><span class="sub" data-summary></span></span><span class="chev" aria-hidden="true"></span></summary>
    <div class="catalog-sheet-options" role="group" aria-label="${group.title}">
      ${group.help ? `<p class="sub filter-help">${esc(group.help)}</p>` : ''}
      ${group.options.map(option => filterOption(group, option)).join('')}
    </div></details>`).join('');
  updateCatalogSheet();
  catalogFilterDialog.showModal();
  $('#catalogFilterGroups').scrollTop = 0;
};
$('#closeCatalogFilters').onclick = () => catalogFilterDialog.close();
$('#catalogApplied').onclick = event => {
  const key = event.target.closest('button')?.dataset.clear;
  if (!key) return;
  if (key === 'family') { selectedBedFamily = ''; renderCatalog(); noteCatalogStep(); }
  else setCatalogFilters(key === 'all' ? {...defaultCatalogFilters} : {[key]: defaultCatalogFilters[key]});
  (mobileCatalog.matches ? $('#openCatalogFilters') : $('#catalogSidebar input:checked'))?.focus();
};
$('#clearCatalogFilters').onclick = () => {
  draftCatalogFilters = {...defaultCatalogFilters};
  updateCatalogSheet();
};
$('#catalogFilterForm').onchange = ({target}) => {
  chooseCatalogFilter(draftCatalogFilters, target.name, target.value, target.checked);
  updateCatalogSheet();
};
$('#catalogFilterForm').onsubmit = event => {
  event.preventDefault();
  catalogFilterDialog.close();
  setCatalogFilters(draftCatalogFilters);
};
mobileCatalog.addEventListener('change', () => {
  if (catalogFilterDialog.open) catalogFilterDialog.close();
  if (state && tab === 'catalog') renderCatalog();
});
$('#catalogBody').addEventListener('click', event => {
  const reset = event.target.closest('[data-catalog-reset]')?.dataset.catalogReset;
  if (reset === 'search') return clearSearch();
  if (reset === 'filters') {
    setCatalogFilters({...defaultCatalogFilters, sort: catalogFilters.sort});
    return $('#search').focus();
  }
  const familyButton = event.target.closest('[data-bed-family]');
  if (familyButton) {
    const previousFamily = selectedBedFamily;
    selectedBedFamily = familyButton.dataset.bedFamily;
    renderCatalog();
    noteCatalogStep();
    const target = selectedBedFamily ? $('#bedFamilyHeading') :
      $(`[data-bed-family="${CSS.escape(previousFamily)}"]`) || $('#bedFamilyHeading');
    target?.focus();
    return;
  }
  const button = event.target.closest('button[data-recipe-category]');
  if (!button || button.dataset.recipeCategory === catalogFilters.category) return;
  const fromGroup = button.matches('.bed-family-entry, .bed-family-back');
  setCatalogFilters({category: button.dataset.recipeCategory});
  if (fromGroup) ($('#bedFamilyHeading') || $('.bed-group button'))?.focus();
});

function renderBedRecipes(recipes, mobile) {
  const groups = new Map();
  for (const recipe of recipes) {
    const family = officialBedFamily(recipe.it) || otherBedRecipes;
    if (!groups.has(family)) groups.set(family, []);
    groups.get(family).push(recipe);
  }
  const families = [...bedRecipeFamilies, [otherBedRecipes, 'Other beds']].filter(([key]) => groups.has(key));
  const selected = families.find(([key]) => key === selectedBedFamily);
  const entry = (attrs, label, detail, detailClass = '') => `<button type="button" class="bed-family-entry" ${attrs}>
    <span class="ico" aria-hidden="true">${icon('bed')}</span>
    <span><b>${esc(label)}</b><span class="sub ${detailClass}">${esc(detail)}</span></span>
    <span class="chev" aria-hidden="true"></span></button>`;
  const count = n => `${n} ${n === 1 ? 'recipe' : 'recipes'}`;
  const models = selected && groups.get(selected[0]);
  const rows = models
    ? models.map(({it, i}) => mobile
      ? entry(`data-item="${esc(it.id || it.source + '/' + it.title)}" aria-haspopup="dialog" onclick="openItem(${i}, this)"`,
        it.title, catalogDescription(it), 'bed-recipe-summary')
      : catalogCard(it, i))
    : families.map(([key, label]) => entry(`data-bed-family="${key}"`, label, count(groups.get(key).length)));
  const details = selected ? count(models.length) : `${families.length} ${families.length === 1 ? 'family' : 'families'} · ${count(recipes.length)}`;
  return {count: models?.length ?? recipes.length, html: `<section class="bed-recipes" aria-labelledby="bedFamilyHeading">
    ${selected ? '<button type="button" class="text bed-family-back" data-bed-family="">← All bed families</button>'
      : '<button type="button" class="text bed-family-back" data-recipe-category="all">← All recipes</button>'}
    <h3 class="bed-family-title" id="bedFamilyHeading" tabindex="-1">${esc(selected?.[1] || 'Beds')}</h3>
    <p class="sub bed-family-meta">${esc(details)}</p>
    <div class="${models && !mobile ? 'grid' : 'bed-family-list'}">${rows.join('')}</div>
  </section>`};
}

let shownItems = [];
function renderCatalog() {
  if (!catalogData && !catalogLoading && !recipes) loadCatalog();
  if (!specs) loadSpecs();
  const q = catalogSearchQuery();
  const corrected = q !== catalogQuery.trim().toLowerCase();
  const items = catalogItems();
  const mobile = mobileCatalog.matches;
  const filters = catalogFilters;
  shownItems = catalogMatches(items, {...filters, category: 'all'}, q);
  const indexed = shownItems.map((it, i) => [it, i]);
  const fw = filters.category === 'all' ? indexed.filter(([it]) => it.kind === 'firmware') : [];
  const recipeRows = indexed.filter(([it]) => it.kind === 'recipe')
    .map(([it, i]) => ({it, i, category: recipeCategory(it)}))
    .sort((a, b) => Number(a.category === 'beds') - Number(b.category === 'beds') ||
      Number(!!b.it.official) - Number(!!a.it.official) || (b.it.stars || 0) - (a.it.stars || 0));
  const byName = (a, b) => a.title.localeCompare(b.title, 'en', {numeric: true});
  const sort = {
    az: byName, za: (a, b) => byName(b, a),
    stars: (a, b) => (b.stars || 0) - (a.stars || 0) || byName(a, b),
    newest: (a, b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0) || byName(a, b),
    downloads: (a, b) => (b.downloads || 0) - (a.downloads || 0) || byName(a, b),
  }[filters.sort];
  if (sort) {
    fw.sort(([a], [b]) => sort(a, b));
    recipeRows.sort((a, b) => sort(a.it, b.it));
  }
  const visibleRecipes = filters.category === 'all' ? recipeRows : recipeRows.filter(recipe => recipe.category === filters.category);
  const bedRecipes = filters.category === 'beds' && !q && visibleRecipes.length
    ? renderBedRecipes(visibleRecipes, mobile) : null;
  // Among all recipes the many bed models are one entry; a search still finds each model
  const bedCount = filters.category === 'all' && !q ? visibleRecipes.filter(recipe => recipe.category === 'beds').length : 0;
  const listedRecipes = bedCount > 1 ? visibleRecipes.filter(recipe => recipe.category !== 'beds') : visibleRecipes;
  const bedGroup = bedCount > 1 ? `<div class="bed-family-list bed-group"><button type="button" class="bed-family-entry" data-recipe-category="beds">
    <span class="ico" aria-hidden="true">${icon('bed')}</span>
    <span><b>Beds</b><span class="sub">${bedCount} recipes for adjustable beds, by brand</span></span>
    <span class="chev" aria-hidden="true"></span></button></div>` : '';
  const mine = myRecipes({...filters, ...(filters.category === 'all' ? {} : {category: filters.category})}, q);
  const resultCount = (bedRecipes?.count ?? fw.length + visibleRecipes.length) + mine.length;
  const shownCount = bedCount > 1 ? resultCount - bedCount : resultCount;
  const resultNoun = bedRecipes ? (resultCount === 1 ? 'recipe' : 'recipes') : t('resultCount', shownCount);
  const resultLabel = catalogLoading && !resultCount ? labelText('Loading catalog…')
    : `${shownCount} ${resultNoun}${bedCount > 1 ? `, plus ${bedCount} bed recipes under Beds` : ''}${q ? ` for “${corrected ? q : catalogQuery.trim()}”` : ''}${corrected ? `, shown instead of “${catalogQuery.trim()}”` : ''}`;
  if ($('#catalogResultCount').textContent !== resultLabel) $('#catalogResultCount').textContent = resultLabel;
  // No match is never a dead end: say what was looked for and offer the ways out
  const filtersOn = Object.keys(defaultCatalogFilters).some(key => key !== 'sort' && filters[key] !== defaultCatalogFilters[key]);
  const widerCount = q && filtersOn ? catalogMatches(items, defaultCatalogFilters, q).length + myRecipes(defaultCatalogFilters, q).length : 0;
  const noMatch = !catalogLoading && !resultCount && (q || filtersOn) && filters.source !== 'mine' ? `<div class="empty">
    <h2>${q ? `No results for “${esc(catalogQuery.trim())}”` : 'Nothing matches these filters'}</h2>
    <p class="sub">${q ? 'Check the spelling, or try a device type, a brand or a board.' : 'Remove a filter to see more of the catalog.'}</p>
    <div class="actions" style="justify-content:center">
      ${widerCount ? `<button type="button" class="pri" data-catalog-reset="filters">Search the whole catalog (${widerCount})</button>` : ''}
      ${filtersOn && !widerCount ? `<button type="button" class="${q ? '' : 'pri'}" data-catalog-reset="filters">Clear filters</button>` : ''}
      ${q ? '<button type="button" data-catalog-reset="search">Clear search</button>' : ''}
    </div></div>` : '';
  if (mobile) {
    const active = Object.keys(defaultCatalogFilters).filter(key => filters[key] !== defaultCatalogFilters[key]).length;
    $('#catalogFilterLabel').textContent = active ? `Filter and sort (${active})` : 'Filter and sort';
    if (catalogFilterDialog.open) updateCatalogSheet();
  } else renderCatalogSidebar();
  markCatalogFilters();
  {
    const applied = [
      ['sort', filters.sort !== 'recommended' && `Sort: ${sortOptions.find(([key]) => key === filters.sort)[1]}`],
      ['type', {firmware: 'Firmware', recipe: t('filterRecipes')}[filters.type]],
      ['source', {official: t('official'), community: 'Community', mine: t('myConfigs')}[filters.source]],
      ['category', recipeCategories.get(filters.category)],
      ['board', filters.board !== 'any' && (filters.board === myBoardChips().join(',') ? labelText('My boards') : filters.board.split(',').map(catalogBoardName).join(' or '))],
      ['network', filters.network !== 'any' && NET_NAMES[filters.network]],
      ['bluetooth', filters.bluetooth !== 'any' && catalogBluetoothOptions.find(([value]) => value === filters.bluetooth)?.[1]],
      ['family', selectedBedFamily && (bedRecipeFamilies.get(selectedBedFamily) || 'Other beds')],
    ].filter(([, text]) => text);
    $('#catalogApplied').hidden = !applied.length;
    setHtml($('#catalogApplied'), applied.map(([key, text]) => `<button type="button" class="applied-filter" data-clear="${key}"
      aria-label="Remove filter: ${esc(text)}">${esc(text)}<span aria-hidden="true">✕</span></button>`).join('') +
      (applied.length > 1 ? '<button type="button" class="text" data-clear="all">Clear all</button>' : ''));
  }
  const showRecipes = visibleRecipes.length > 0;
  const heading = showRecipes && filters.type === 'all' ? `<div class="section-head"><h2>${t('recipeSection')}</h2></div>` : '';
  setHtml($('#catalogBody'), (catalogData ? '' : `<p class="sub" style="margin:12px 2px">${t('catalogOffline')}</p>`) +
    myRecipesHtml(mine, filters, q) +
    (fw.length && filters.type === 'all' ? `<div class="section-head"><h2>${t('firmwareSection')}</h2></div>` : '') +
    (fw.length ? `<div class="grid">${fw.map(([it, i]) => catalogCard(it, i)).join('')}</div>` : '') +
    heading + (bedRecipes?.html ?? ((listedRecipes.length ? `<div class="grid">${listedRecipes.map(({it, i}) => catalogCard(it, i)).join('')}</div>` : '') + bedGroup)) +
    (noMatch || (showRecipes && !visibleRecipes.length ? '<p class="sub">No recipes match these filters.</p>' : '') +
    (!mine.length && !fw.length && !showRecipes && filters.source !== 'mine' ? `<div class="empty"><p class="sub">${catalogLoading ? t('checking') : t('noCatalog')}</p></div>` : '')));
}

// Example specs of the generic device, when the catalog is not reachable
async function loadRecipes() {
  const r = await api('api/specs');
  exampleTexts = r.examples || {};
  const out = [];
  for (const [id, text] of Object.entries(exampleTexts)) {
    const c = await api('api/specs', {text, check_only: true});
    if (c.spec && c.spec.app === 'generic') out.push({id, title: c.spec.name, text, connections: c.spec.connections || [],
      requires: c.spec.requires, custom_build: !!c.spec.components?.length, board: c.spec.board});
  }
  recipes = out;
  render();
}

// The details of a catalog item, like the Marketplace's project page
const itemDialog = $('#itemDlg');
if (!('closedBy' in itemDialog)) {
  // A click on the backdrop is delivered to the dialog itself.
  let pressedBackdrop = false;
  itemDialog.addEventListener('pointerdown', event => {
    pressedBackdrop = event.target === itemDialog;
  });
  itemDialog.addEventListener('click', event => {
    if (pressedBackdrop && event.target === itemDialog && itemDialog.getAttribute('closedby') === 'any') {
      itemDialog.close();
    }
    pressedBackdrop = false;
  });
}
let item = null, itemVariant;
function openItem(i, trigger) {
  trigger.focus({preventScroll: true});
  catalogContext = launchContext(trigger);
  item = shownItems[i];
  itemVariant = undefined;
  renderItem();
  if (!$('#itemDlg').open) $('#itemDlg').showModal();
}
// What to buy or have for a recipe, from its connection types
const PARTS = {relay: 'Relay module', led: 'LED or LED driver', button: 'Push button', contact: 'Contact or reed switch',
  motion: 'PIR motion sensor', sht4x: 'SHT4x temperature and humidity sensor (I²C)', scd4x: 'SCD4x CO₂ sensor (I²C)',
  led_strip: 'Addressable LED strip (WS2812B) with its own 5 V supply', led_strip_rgbw: 'RGBW LED strip (SK6812) with its own 5 V supply',
  ir_send: 'IR LED with a transistor', ir_receive: 'IR receiver (38 kHz)', pulse_meter: 'A pulse output (meter or opener)',
  ble_sensor: 'Bluetooth thermometer (BTHome, or Xiaomi with pvvx/ATC firmware)', ble_presence: 'Bluetooth tag with a fixed address',
  water_leak: 'Water leak probe or module', rain_sensor: 'Rain sensor module (digital output)', freeze_alarm: 'Frost thermostat or switch',
  bh1750: 'BH1750 light sensor (I²C)', bme280: 'BME280 or BMP280 sensor (I²C)', soil_moisture: 'Capacitive soil moisture sensor (v1.2)',
  cover: 'Two relays (or a blind motor relay module) for up and down', fan: 'Relay module for the fan',
  fan_speed: '4-pin PWM fan, or a fan with a MOSFET module', valve: 'Relay and a 12 V or 24 V water valve', thermostat: 'Relay for the heater'};
function recipeParts(it, boards, experimental) {
  const rows = rowsOf(it.connections);
  const parts = new Map();
  for (const r of rows) {
    const part = PARTS[r.type] || connectionDriver(r.type, [])?.title || TEXT.types[r.type] || r.type;
    parts.set(part, (parts.get(part) || 0) + 1);
  }
  const fit = catalogFit(boards, experimental);
  // Codes to send or receive share one LED or receiver; other parts are one each
  const shared = new Set([PARTS.ir_send, PARTS.ir_receive, PARTS.ble_sensor, PARTS.ble_presence, PARTS.pulse_meter]);
  const list = [`An ESP32 board${fit ? `: ${fit}` : ''}`, ...[...parts].map(([part, n]) => n > 1 && !shared.has(part) ? `${n} × ${part}` : part)];
  if (it.text && /^bluetooth_device:/m.test(it.text)) list.push('The bed or device itself, within Bluetooth range');
  return `<h3>What you need</h3><ul class="parts">${list.map(line => `<li>${esc(line)}</li>`).join('')}</ul>`;
}
function showOctoFirmware() {
  const firmware = catalogItems().find(x => x.kind === 'firmware' && x.official && x.app === 'octo_bridge');
  if (!firmware) return;
  item = firmware; itemVariant = undefined;
  renderItem();
}
function renderItem() {
  itemDialog.setAttribute('closedby', 'any');
  const it = item;
  const rows = rowsOf(it.connections);
  const facts = [
    [t('source'), `<a href="https://github.com/${esc(it.source)}" target="_blank" rel="noopener">${esc(it.source)}</a>`],
    it.version ? [t('version'), esc(it.version)] : null,
    it.stars !== undefined ? [t('stars'), esc(it.stars)] : null,
    it.downloads !== undefined ? [t('downloads'), esc(it.downloads)] : null,
    it.updated ? [t('updated'), esc(new Date(it.updated).toLocaleDateString(language, {dateStyle: 'medium'}))] : null,
    it.settings && Object.keys(it.settings).length ? [t('settingsLabel'), esc(Object.entries(it.settings).map(([k, f]) =>
      `${f.title || k}${f.type === 'int' ? ` (${f.min}–${f.max})` : ''}`).join(', '))] : null,
    it.key_sha256 ? [t('keyFingerprint'), `<span class="mono">${esc(it.key_sha256.slice(0, 16))}…</span>`] : null,
  ].filter(Boolean);
  const variants = catalogVariants(it);
  const installable = it.kind === 'firmware' ? variants.filter(v => v.factory) : [];
  const canInstall = installable.length || (it.kind === 'firmware' && it.factory);
  setHtml($('#itemBody'), `<div class="catalog-detail"><div class="head" style="display:flex;gap:10px;align-items:center"><span class="ico">${it.kind === 'firmware' ? appIcon(it.app) : icon('recipe')}</span>
      <div style="flex:1"><h2>${esc(it.title)}</h2><div class="sub">${esc(it.maker || '')}</div></div>${badge(it)}</div>
    <p>${esc(catalogDescription(it))}</p>
    ${officialBedFamily(it) === 'octo' && catalogItems().some(x => x.kind === 'firmware' && x.official && x.app === 'octo_bridge')
      ? `<div class="notice">This recipe makes simple Matter buttons on a generic ESP32-C6. The <b>Octo bed bridge</b> firmware instead shows the head and legs as covers and the light as a light in Home.
        <div class="actions" style="justify-content:flex-start"><button type="button" class="text" onclick="showOctoFirmware()">View Octo bed bridge</button></div></div>` : ''}
    ${it.kind === 'recipe' ? recipeParts(it, ...(({boards, experimental}) => [boards, experimental])(catalogCompatibility(it, variants))) : ''}
    ${it.kind === 'recipe' ? recipeSetupHtml(it.text) : ''}
    <div class="compatibility">${catalogCompatibilityHtml(it, catalogCompatibility(it, variants))}</div>
    ${it.kind === 'recipe' && variants.length && rows.some(r => connectionPins(r, []).length) ? `<p class="sub">${t('catalogCheckPins')}</p>` : ''}
    ${installable.length ? `<label class="field"><span>${t('catalogBoardNetwork')}</span><select id="catalogVariant">
      ${installable.map(v => `<option value="${esc(v.factory)}">${esc(catalogBoardName(v.chip))} · ${esc(NET_NAMES[v.network] || v.network)}</option>`).join('')}</select></label>` : ''}
    ${rows.length ? `<div>${rows.map(r => {
      const type = TEXT.types[r.type] || connectionDriver(r.type, [])?.title || r.type;
      const pins = connectionPins(r, []).filter(pin => pin != null);
      const label = pins.length ? `${type} · GPIO ${pins.join(' / ')}` : type;
      return `<div class="row"><div class="label">${esc(r.name)}</div><div class="sub">${esc(label)}</div></div>`;
    }).join('')}</div>` : ''}
    ${facts.length ? `<div>${facts.map(([k, v]) => `<div class="row"><div class="label sub">${k}</div><div>${v}</div></div>`).join('')}</div>` : ''}
    ${it.official ? '' : `<div class="banner" style="background:var(--warnchip)"><span class="grow sub" style="color:var(--fg)">${t('communityNotice')}</span></div>`}
    ${canInstall && it.official && it.app === 'octo_bridge' ? `<p class="sub">${t('octoCatalogInstallHelp')}</p>` : ''}
    ${it.kind === 'firmware' && !canInstall ? `<p class="sub">${t('updateOnly')}</p>` : ''}
    ${it.official || !it.url ? '' : `<div class="actions" style="justify-content:flex-start">
      <a class="button" href="${esc(it.url)}" target="_blank" rel="noopener">★ ${t('rate')}</a>
      <a class="text" href="https://github.com/${OFFICIAL_REPO}/issues/new?template=catalog-report.yml&title=${encodeURIComponent('Catalog report: ' + it.source)}&source=${encodeURIComponent(it.source)}&item=${encodeURIComponent(it.title)}" target="_blank" rel="noopener">${t('report')}</a>
      <span class="sub">${t('rateHelp')}</span></div>`}
    <div class="actions end"><button class="plain" onclick="$('#itemDlg').close()">${t('close')}</button>
      ${canInstall ? `<button class="pri" onclick="installItem()">${t('install')}</button>` : ''}
      ${it.kind === 'recipe' ? `<button class="pri" onclick="useItem()">${t('use')}</button>` : ''}</div></div>`);
}

// Community items need the user's consent once, like the Marketplace
function communityGate(then) {
  if (item.official || state.settings.community_ok) { then(); return; }
  const selected = item, variant = $('#catalogVariant')?.value;
  itemVariant = variant;
  setHtml($('#itemBody'), `<h2>${t('gateTitle')}</h2><ul class="steps">${TEXT.gateTips.map(x => `<li class="sub">${esc(x)}</li>`).join('')}</ul>
    <label class="check" style="margin-top:12px"><input type="checkbox" id="gateOk">${t('gateCheck')}</label>
    <div class="actions end"><button class="plain" id="gateBack">${t('back')}</button>
      <button class="pri" id="gateGo" disabled>${t('next')}</button></div>`);
  $('#gateBack').onclick = () => restoreCatalogItem(selected, variant);
  $('#gateOk').onchange = () => { $('#gateGo').disabled = !$('#gateOk').checked; };
  $('#gateGo').onclick = async () => {
    if (!$('#gateOk').checked) return;
    $('#gateGo').disabled = true;
    await api('api/settings', {community_ok: true});
    await refresh();
    if ($('#itemDlg').open && item === selected) then();
  };
}

function useItem() {
  communityGate(() => {
    const recipe = {id: item.id, title: item.title, rows: rowsOf(item.connections), text: item.text || ''};
    startCatalogWizard('recipeTarget', {recipe});
  });
}

function installItem(file = $('#catalogVariant')?.value || catalogVariants(item).find(v => v.factory)?.factory || item.factory) {
  communityGate(() => {
    if (!sourceAdded(item.source)) { addSourceFlow(item.source, item.key_sha256, () => installItem(file)); return; }
    const stockOcto = item.official && item.app === 'octo_bridge';
    const choice = stockOcto ? octoInstaller(file, item.version || fileVersion(file.replace(/-factory\.bin$/, '.bin'))) : null;
    startCatalogWizard('method', {file, choice, stockOcto});
  });
}

// Adding a source pins its key: the user sees the fingerprint first
async function addSourceFlow(repo, expected, then) {
  const dlgOpen = $('#itemDlg').open;
  const selected = item;
  const variant = $('#catalogVariant')?.value || itemVariant;
  const target = dlgOpen ? $('#itemBody') : $('#sourceResult');
  setHtml(target, `<p class="sub">${t('checking')}</p>`);
  const p = await api('api/sources/preview', {repo});
  if (dlgOpen && (!$('#itemDlg').open || item !== selected)) return;
  if (p.error) {
    setHtml(target, `<div class="error" role="alert">${esc(p.error)}</div>${dlgOpen ? `<div class="actions end"><button class="plain" onclick="renderItem()">${t('back')}</button></div>` : ''}`);
    return;
  }
  const mismatch = expected && expected !== p.fingerprint;
  setHtml(target, `<h2>${t('addSourceTitle', esc(p.repo))}</h2>
    <p class="sub">${esc(p.description)}</p>
    <div class="row"><div class="label sub">${t('maker')}</div><div>${esc(p.owner)}</div></div>
    <div class="row"><div class="label sub">${t('stars')}</div><div>${esc(p.stars)}</div></div>
    <details class="fingerprint-help">
      <summary>${t('keyFingerprint')} <span class="info-mark" aria-hidden="true">i</span></summary>
      <p class="sub">The fingerprint identifies this source’s public signing key. Compare it with the fingerprint published by the source. Matter Builder remembers the key and uses it to verify firmware signatures.</p>
    </details>
    <p class="mono">${esc(p.fingerprint.match(/.{1,16}/g).join(' '))}</p>
    ${mismatch ? `<div class="error" role="alert">${t('keyMismatch')}</div>` : `<p class="sub">${t('addSourceHelp')}</p>`}
    <div class="actions end"><button class="plain" id="srcCancel">${t('back')}</button>
      ${mismatch ? '' : `<button class="pri" id="srcAdd">${t('addSource')}</button>`}</div>`);
  $('#srcCancel').onclick = () => { if (dlgOpen) restoreCatalogItem(selected, variant); else setHtml(target, ''); };
  if (!mismatch) $('#srcAdd').onclick = async () => {
    setHtml(target, `<p class="sub">${t('checking')}</p>`);
    const r = await api('api/sources/add', {repo: p.repo, fingerprint: p.fingerprint});
    if (r.error) { setHtml(target, `<div class="error" role="alert">${esc(r.error)}</div>`); return; }
    await refresh();
    if (dlgOpen) { if ($('#itemDlg').open && item === selected) then?.(); } else setHtml(target, '');
  };
}
async function removeSource(repo) {
  if (!await confirmAction('Remove package source?', t('confirmRemoveSource', repo), 'Remove source')) return;
  await api('api/sources/remove', {repo});
  refresh();
}

// ---------------------------------------------------------------- share to the catalog
// A recipe gets into the catalog from its maker's own GitHub repository with
// the topic "matter-builder-package": nobody approves it, the catalog picks
// it up at night. This walks the user through it, with the YAML ready.
const OFFICIAL_REPO = 'bramboe/matter-builder', SHARE_TOPIC = 'matter-builder-package';
let share = null;
async function shareSpec(slug) {
  const r = await api(`api/specs/${slug}`);
  let user = '';
  try { user = localStorage.getItem('mbGithubUser') || ''; } catch (e) {}
  share = {slug, text: r.text || '', name: (state_specName(slug) || slug), user, repo: 'matter-builder-recipes', copied: false, flow: null};
  itemDialog.removeAttribute('closedby');
  renderShare();
  if (!$('#itemDlg').open) $('#itemDlg').showModal();
}
const state_specName = slug => { const sp = (specs || []).find(x => x.slug === slug); return sp ? sp.name : ''; };
function shareSet(key, value) {
  share[key] = value.trim().replace(/[^A-Za-z0-9._-]/g, '');
  if (key === 'user') { try { localStorage.setItem('mbGithubUser', share.user); } catch (e) {} }
  renderShare(true);
}
async function shareCopy() {
  try { await navigator.clipboard.writeText(share.text); share.copied = true; } catch (e) { share.copied = false; }
  renderShare(true);
}
// With GitHub's device flow the add-on does the three steps itself: it
// shows a code, the user allows it on github.com, the add-on publishes
async function sharePublish() {
  share.flow = {state: 'starting'};
  renderShare();
  const r = await api('api/share/start', {slug: share.slug, repo: share.repo});
  if (r.error) { share.flow = {state: 'failed', error: r.error}; renderShare(); return; }
  share.flow = {state: 'waiting', id: r.id, code: r.code, url: r.url};
  renderShare();
  clearInterval(share.timer);
  share.timer = setInterval(async () => {
    if (!share || !share.flow || share.flow.state !== 'waiting' || !$('#itemDlg').open) { clearInterval(share && share.timer); return; }
    const p = await api('api/share/poll', {id: share.flow.id});
    if (p.state === 'waiting') return;
    clearInterval(share.timer);
    share.flow = p.state === 'done' ? {state: 'done', ...p} : {state: 'failed', error: p.error || t('shareExpired')};
    renderShare();
  }, 3000);
}
async function shareCopyCode() { try { await navigator.clipboard.writeText(share.flow.code); share.flow.copied = true; renderShare(true); } catch (e) {} }
function renderShare(keepFocus) {
  const s = share, ready = s.user && s.repo, f = s.flow;
  const repoUrl = `https://github.com/${s.user}/${s.repo}`;
  const create = `https://github.com/new?name=${encodeURIComponent(s.repo)}&visibility=public&description=${encodeURIComponent('Recipes for Matter Builder')}`;
  // GitHub's "new file" page, with the path and the recipe filled in
  const add = `${repoUrl}/new/main?filename=${encodeURIComponent('recipes/' + s.slug + '.yaml')}&value=${encodeURIComponent(s.text)}`;
  const personal = /^\s*address\s*:/m.test(s.text);
  const focus = keepFocus && document.activeElement ? document.activeElement.id : '';
  const step = (n, title, body) => `<div class="share-step"><span class="chip accent">${n}</span><div class="label">${title}<div class="sub">${body}</div></div></div>`;
  const repoField = `<label class="field"><span>${t('shareRepo')}</span><input id="shareRepo" value="${esc(s.repo)}" autocomplete="off" spellcheck="false" autocapitalize="off" onchange="shareSet('repo', this.value)"></label>`;
  const manual = `<div class="form" style="grid-template-columns:1fr 1fr">
      <label class="field"><span>${t('shareUser')}</span><input id="shareUser" value="${esc(s.user)}" autocomplete="off" spellcheck="false" autocapitalize="off" onchange="shareSet('user', this.value)"></label>
      ${state.share_github ? '' : repoField}</div>
    ${personal ? `<div class="banner" style="background:var(--warnchip)"><span class="grow sub" style="color:var(--fg)">${t('sharePersonal')}</span></div>` : ''}
    ${step(1, t('shareStep1'), `${t('shareStep1Help')}<div class="actions"><a class="button" href="${create}" target="_blank" rel="noopener">${t('shareCreate')}</a></div>`)}
    ${step(2, t('shareStep2'), `${t('shareStep2Help')}<div class="actions">
        ${ready ? `<a class="button" href="${esc(add)}" target="_blank" rel="noopener">${t('shareAdd')}</a>` : `<button disabled>${t('shareAdd')}</button>`}
        <button class="plain" onclick="shareCopy()">${s.copied ? t('copied') : t('shareCopy')}</button></div>`)}
    ${step(3, t('shareStep3'), `${t('shareStep3Help', SHARE_TOPIC)}<div class="actions">
        ${ready ? `<a class="button" href="${esc(repoUrl)}" target="_blank" rel="noopener">${t('shareOpenRepo')}</a>` : `<button disabled>${t('shareOpenRepo')}</button>`}</div>`)}`;
  let main = manual;
  if (state.share_github) {
    const auto = !f ? `<div class="form">${repoField}</div><div class="sub">${t('shareAutoHelp')}</div>
          <div class="actions"><button class="pri" onclick="sharePublish()" ${s.repo ? '' : 'disabled'}>${icon('share')} ${t('sharePublish')}</button></div>`
      : f.state === 'starting' ? `<div class="sub">${t('checking')}…</div>`
      : f.state === 'waiting' ? `<div class="sub">${t('shareCodeHelp')}</div>
          <div class="share-code"><span class="mono">${esc(f.code)}</span><button class="plain" onclick="shareCopyCode()">${f.copied ? t('copied') : t('copy')}</button></div>
          <div class="actions"><a class="button pri" href="${esc(f.url)}" target="_blank" rel="noopener">${t('shareOpenGithub')}</a><span class="sub">${t('shareWaiting')}</span></div>`
      : f.state === 'done' ? `<div class="health ok" style="margin-top:0">${esc(t('shareDone', f.repo))}</div>
          <div class="actions"><a class="button" href="${esc(f.file)}" target="_blank" rel="noopener">${t('shareSeeRecipe')}</a><a class="text" href="${esc(f.url)}" target="_blank" rel="noopener">${t('shareOpenRepo')}</a></div>`
      : `<div class="error" role="alert">${esc(f.error)}</div><div class="actions"><button onclick="share.flow = null; renderShare()">${t('shareAgain')}</button></div>`;
    main = `<div class="share-auto">${auto}</div>
      <details class="share-manual"><summary class="sub">${t('shareByHand')}</summary>${manual}</details>`;
  }
  $('#itemBody').dataset.html = '';
  setHtml($('#itemBody'), `<h2>${t('shareTitle')}</h2><p class="sub" style="margin:6px 0 16px">${esc(t('shareHelp', s.name))}</p>
    ${main}
    <p class="sub" style="margin-top:16px">${t('shareAfter')}</p>
    <div class="actions end"><button class="${f && f.state === 'done' || !state.share_github ? 'pri' : 'plain'}" onclick="$('#itemDlg').close()">${t('done')}</button></div>`);
  if (focus && $('#' + focus)) $('#' + focus).focus();
}

// ---------------------------------------------------------------- developer
function specDownload(file, label) {
  return `<a class="button" href="api/download/${encodeURIComponent(file)}" title="${esc(file)}" download>${label}</a>`;
}

function specRow(sp) {
  const dev = state.settings.dev_mode;
  const facts = t('specSummary', sp.connections, sp.rules);
  const boardName = sp.app === 'generic' || sp.app === 'octo_bridge' ? BOARDS[chipKey(sp.board || 'esp32-c6')]?.name : '';
  const connectionNames = sp.connection_names || [];
  const repeatsName = connectionNames.length === 1 && connectionNames[0].trim().toLowerCase() === sp.name.trim().toLowerCase();
  if (sp.connections && connectionNames.length && !repeatsName) facts[0] = connectionNames.join(', ');
  if (sp.app === 'octo_bridge') facts.push(`${appTitle(sp.app)} · ${t('octoCommands')}`);
  else if (sp.ble_commands) facts.push(t('specBleCommands', sp.ble_commands));
  else if (sp.requires?.includes('bluetooth')) facts.push(t('bleTitle'));
  const summary = sp.error || facts.join(' · ') || t('noSpecConnections');
  const where = [boardName, NET_NAMES[sp.network]].filter(Boolean).join(' · ');
  const installerIssue = octoInstallerIssue(sp, true);
  return `<div class="card spec-card" data-config="${esc(sp.slug)}">
    <div class="head"><span class="ico" aria-hidden="true">${icon('recipe')}</span>
      <div class="info"><h3>${esc(sp.name)}</h3><div class="sub">${esc(where || t('myConfigs'))}</div></div>
      <details class="more"><summary aria-label="${t('more')} · ${esc(sp.name)}">${icon('dots')}</summary><div class="pop">
        <button onclick="recipeHistory('${sp.slug}')">${t('history')}</button>
        ${sp.error ? '' : `<button onclick="replacement('${sp.slug}')">${t('replaceBoard')}</button>`}
        <button onclick="editSpec('${sp.slug}')">${t('edit')}</button>
        ${sp.error ? '' : `<button onclick="shareSpec('${sp.slug}')">${t('share')}</button>`}
        ${dev ? `<button onclick="buildSpec('${sp.slug}')" ${sp.error || !state.toolchain || state.job.running ? 'disabled' : ''}>${t('build')}</button>` : ''}
        <button class="warn" onclick="deleteSpec('${sp.slug}')">${t('del')}</button></div></details></div>
    <div class="meta catalog-description sub ${sp.error ? 'warnText' : ''}">${esc(summary)}</div>
    ${installerIssue ? `<div class="sub warnText">${esc(installerIssue)}</div>` : ''}
    <div class="acts">
      ${sp.error ? '' : `<button class="spec-use" aria-label="${t('specUse')} · ${esc(sp.name)}" onclick="useConfig('${sp.slug}')">${t('specUse')}</button>`}</div></div>`;
}

// A config on a new ESP32 (wizard, configured) or on a linked generic device
async function useConfig(slug, replacing = false, cloning = false) {
  $$('details.more').forEach(d => { d.open = false; });
  try {
    const {text, error} = await api(`api/specs/${slug}`);
    if (error) throw new Error(error);
    const spec = await parseSpec(text);
    const saved = (specs || []).find(s => s.slug === slug);
    const octoConfig = spec.device.app === 'octo_bridge' ? spec : null;
    const choice = octoConfig ? exactOctoInstaller(spec.device, saved) : null;
    openWizard('recipeTarget', null, {replacing, recipe: {title: spec.name, rows: spec.rows, text}, configText: text, configSlug: slug, octoConfig,
      choice, file: choice?.file || null, configFactory: saved?.factory.at(-1), configNeedsBuild: spec.components.length > 0});
    if (cloning && wiz?.configSlug === slug) installConfigOnNewBoard();
  } catch (e) { toast(e.message); }
}

// The user's own recipes (saved configs) are a section of the catalog
function myRecipes(filters, query) {
  if (!specs) return [];
  const {type, source, category, board, network, bluetooth} = filters;
  if (type === 'firmware' || source === 'official' || source === 'community' || category !== 'all') return [];
  return specs.filter(sp => {
    const chip = sp.app === 'generic' || sp.app === 'octo_bridge' ? chipKey(sp.board || 'esp32-c6') : '';
    const needsBle = sp.app === 'octo_bridge' || sp.ble_commands > 0 || (sp.requires || []).includes('bluetooth');
    return (board === 'any' || board.split(',').includes(chip)) &&
      (network === 'any' || !sp.network || sp.network === network) &&
      (bluetooth === 'any' || (bluetooth === 'required') === needsBle) &&
      (!query || textMatches(`${sp.name} ${sp.slug} ${(sp.connection_names || []).join(' ')}`.toLowerCase(), query));
  });
}
function myRecipesHtml(found, filters, query) {
  if (!specs) return '';
  const onlyMine = filters.source === 'mine';
  if (!found.length && !onlyMine) return '';
  const head = `<div class="section-head"><h2>${t('myConfigs')}</h2></div>
    <p class="sub config-intro">${t('specHelp')}</p>`;
  const empty = specs.length ? `<p class="sub">${query ? esc(t('noConfigMatch', catalogQuery.trim())) : 'No recipes match these filters.'}</p>`
    : `<div class="empty"><h2>${t('noConfigsTitle')}</h2><p class="sub">${t('noConfigs')}</p>
      <div class="actions" style="justify-content:center"><button class="pri" onclick="newSpec()">${t('newSpec')}</button></div></div>`;
  return head + (found.length ? `<div class="grid">${found.map(specRow).join('')}</div>` : empty);
}
function renderBuilds() {
  const dev = state.settings.dev_mode;
  if (!dev) return;
  $('#buildGenericBtn').disabled = !state.toolchain || state.job.running;
  $('#buildHint').hidden = state.toolchain;
  $('#buildsTitle').textContent = `${t('otherFirmwareBuilds')} (${state.builds.length})`;
  setHtml($('#builds'), state.builds.length ? [...state.builds].sort((a, b) => (b.date || 0) - (a.date || 0)).map(b => {
    const app = b.file.slice(0, b.file.lastIndexOf('-'));
    const recipe = (specs || []).find(sp => sp.firmware.includes(b.file));
    return `<div class="row"><div class="label">${esc(recipe ? recipe.name : appTitle(app))} · ${esc(fileVersion(b.file))}
      <div class="sub">${date(b.date)} · ${(b.size / 2 ** 20).toFixed(2)} MB</div></div>${specDownload(b.file, t('download'))}</div>`;
  }).join('') : `<div class="sub">${t('noBuilds')}</div>`);
}

// The configs list; a load that started before a change is thrown away
let specsGen = 0, specsLoading = null;
function invalidateSpecs() { specs = null; specsGen++; }
function loadSpecs() {
  if (!specsLoading) specsLoading = loadSpecsNow().finally(() => { specsLoading = null; });
  return specsLoading;
}
async function loadSpecsNow() {
  const gen = specsGen;
  const r = await api('api/specs');
  if (gen !== specsGen) return loadSpecsNow();
  if (r.error) { toast(r.error); return; }
  specs = r.specs;
  if (!$('#specExample').options.length) {
    exampleTexts = r.examples;
    $('#specExample').innerHTML = `<option value="">${t('specExample')}</option>` + Object.keys(exampleTexts).map(n =>
      `<option value="${esc(n)}">${esc(n.replaceAll('-', ' ').replace(/^./, first => first.toUpperCase()))}</option>`).join('');
  }
  render();
}
function specMessage(error, notice) {
  $('#specError').hidden = !error; $('#specError').textContent = error || '';
  $('#specNotice').hidden = !notice; $('#specNotice').textContent = notice || '';
}
let specDirty = false;
function openSpecEditor(isNew, title = specEditor.name) {
  $('#specExampleField').hidden = !isNew;
  $('#specExample').value = '';
  $('#specTitle').textContent = isNew ? t('newSpec') : title;
  specMessage();
  specDirty = false;
  openTask({blocked: () => $('#specSave').disabled, dirty: () => specDirty});
  $('#specTitle').focus();
}
async function openOctoCommandConfig() {
  if (!pageTask || leavingTask || !await canLeaveTask()) return;
  const {service, characteristic, write, idle} = BLE_TEMPLATES.octo;
  const name = `${specEditor.name.trim().slice(0, 23)} actions`;
  completeWizard(() => newSpec({name, ble: {...bleEmpty(), service, characteristic, write, idle}}));
}

function newSpec(bluetooth = null) {
  if (pageTask) return;
  specEditor.mode = bluetooth ? 'visual' : defaultEditorMode();
  specEditor.specDevice = null;
  specEditor.board = null;
  specEditor.components = []; specEditor.drivers = [];
  specEditor.mount($('#specEditorHost'));
  specEditor.load(bluetooth?.name || labelText('My device'), [], SAFE_PINS, [], bluetooth?.ble);
  openSpecEditor(true);
  if (!bluetooth) startDraft(specEditor, 'new');
  else specEditor.draftKey = null;
  if (bluetooth) {
    $('#specTitle').textContent = t('octoAddAction');
    specEditor.bleAddCommand();
  }
}
async function postSpec(checkOnly) {
  $('#specCheck').disabled = $('#specSave').disabled = true;
  try {
    specEditor.checkPins();
    const text = specEditor.text();
    let r = await api('api/specs', {text, check_only: true, review: !checkOnly});
    if (!r.error && !checkOnly) {
      if (r.diff && !await actionDialog(t('reviewYaml'), r.spec.name, t('specSaveAction'), null, [], r.diff)) return;
      if (specEditor.text() !== text) return;
      const guard = r.expected ? {slug:r.spec.slug, expected:r.expected} : {create_only:true};
      r = await api('api/specs', {text, ...guard});
    }
    if (r.error) { specMessage(specEditor.serverError(r.error)); return; }
    specEditor.badField = null;
    specMessage(null, checkOnly ? t('specOk', r.spec) : t('specSaved'));
    if (!checkOnly) {
      specEditor.originalYaml = text;
      const editor = $('#specEditorHost > mb-yaml-editor');
      editor?.setOriginal?.(text);
      if (text === specEditor.text()) {
        specDirty = false;
        clearDraft(specEditor);
        startDraft(specEditor, 'recipe.' + r.spec.slug, false);
      }
      $('#specExampleField').hidden = true;
      invalidateSpecs();
    }
  } catch (e) { specMessage(e.message); }
  finally { $('#specCheck').disabled = $('#specSave').disabled = false; }
}
async function editSpec(slug) {
  $$('details.more[open]').forEach(d => { d.open = false; });
  try {
    const r = await api(`api/specs/${slug}`);
    if (r.error) { toast(r.error); return; }
    specEditor.grouping = false;
    specEditor.mode = defaultEditorMode();
    specEditor.mount($('#specEditorHost'));
    specEditor.draftKey = null;
    await specEditor.loadText(r.text);
    openSpecEditor(false, specs?.find(sp => sp.slug === slug)?.name || slug);
    startDraft(specEditor, 'recipe.' + slug);
  } catch (e) { toast(e.message); }
}
async function buildSpec(slug) { await api(`api/specs/${slug}/build`, {}); refresh(); }
async function deleteSpec(slug) {
  if (!await confirmAction('Delete configuration?', t('confirmDelete', specs?.find(sp => sp.slug === slug)?.name || slug), 'Delete config')) return;
  await api(`api/specs/${slug}/delete`, {});
  invalidateSpecs();
  loadSpecs();
}
const specEditor = new ConfigEditor('spec');
specEditor.onChange = () => {
  saveDraft(specEditor);
  specDirty = true;
  $('#specTitle').textContent = specEditor.name.trim() || t('newSpec');
};
$('#specBack').innerHTML = icon('back');
$('#specBack').onclick = () => leaveTask();
$('#specExample').onchange = async () => {
  const example = $('#specExample').value;
  if (!example) return;
  $('#specExample').disabled = true;
  try { await specEditor.loadText(exampleTexts[example]); specMessage(); }
  finally { $('#specExample').disabled = false; $('#specExample').value = ''; }
};
$('#specCheck').onclick = () => postSpec(true);
$('#specSave').onclick = () => postSpec(false);
$('#buildGenericBtn').onclick = async () => { await api('api/build', {app: 'generic'}); refresh(); };
