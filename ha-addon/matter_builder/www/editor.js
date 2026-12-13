// A draft stays in this tab. Never cache Bluetooth commands or credential fields.
function saveDraft(editor) {
  if (!editor.draftKey) return;
  try {
    const text = editor.text();
    if (text === editor.draftBase || editor.ble || /password|passphrase|token|secret|dataset|credential|private.key|bluetooth_device|passcode|setup_code|wifi|octo_packets|\b(?:key|pin_code|ble|bluetooth|ssid)\s*:/i.test(text)) {
      sessionStorage.removeItem(editor.draftKey);
    } else sessionStorage.setItem(editor.draftKey, text);
  } catch {}
}
function startDraft(editor, key, restore = true) {
  editor.draftKey = 'mb.edit.' + key;
  editor.draftBase = editor.text();
  let draft;
  try { draft = sessionStorage.getItem(editor.draftKey); } catch {}
  if (!restore || !draft || draft === editor.draftBase) return;
  const scope = editor.draftKey;
  actionDialog(t('draftTitle'), t('draftHelp'), t('draftRestore')).then(ok => {
    if (scope !== editor.draftKey || editor.text() !== editor.draftBase) return;
    if (ok) {
      editor.mode = 'yaml';
      editor.setYaml(draft);
      editor.render();
    } else {
      try { sessionStorage.removeItem(scope); } catch {}
    }
  });
}
function clearDraft(editor) {
  try { sessionStorage.removeItem(editor.draftKey); } catch {}
  editor.draftBase = editor.text();
}

// ---------------------------------------------------------------- configuration editor
// One editor for a generic device's configuration, after Home Assistant's
// automation editor: a visual mode with a card per connection (open it to
// change it; ⋮ to duplicate, edit that card in YAML or delete it; "Add
// connection" picks a type), and the whole configuration in YAML. Used in the
// device panel, the New device wizard and saved configurations.
const SAFE_PINS = [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 18, 19, 20, 21, 22, 23];
// The same per chip (firmware/generic/main/io.cpp), for a configuration made before the device is linked
const CHIP_PINS = {esp32c6: SAFE_PINS, esp32: [2, 4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33],
  esp32s3: [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 47, 48],
  esp32c3: [0, 1, 2, 3, 4, 5, 6, 7, 10, 20, 21], esp32c5: [0, 1, 4, 5, 6, 8, 9, 10, 23, 24]};
const wizPins = () => CHIP_PINS[chipOfFile(wiz.file)] || SAFE_PINS;
const TYPE_ICON = {
  relay: 'M17 7H7a5 5 0 0 0 0 10h10a5 5 0 0 0 0-10m0 8a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z',
  led: 'M12 2a7 7 0 0 0-4 12.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26A7 7 0 0 0 12 2M9 20h6v1a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-1Z',
  button: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16m0 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z',
  contact: 'M6 2h12v20h-2V4H8v18H6V2m7 9h2v2h-2v-2Z',
  motion: 'M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4M7.76 7.76l1.42 1.42a4 4 0 0 0 0 5.64l-1.42 1.42a6 6 0 0 1 0-8.48m8.48 0a6 6 0 0 1 0 8.48l-1.42-1.42a4 4 0 0 0 0-5.64l1.42-1.42M4.93 4.93l1.41 1.41a8 8 0 0 0 0 11.32l-1.41 1.41a10 10 0 0 1 0-14.14m14.14 0a10 10 0 0 1 0 14.14l-1.41-1.41a8 8 0 0 0 0-11.32l1.41-1.41Z',
  sht4x: 'M15 13V5a3 3 0 0 0-6 0v8a5 5 0 1 0 6 0m-3-9a1 1 0 0 1 1 1v3h-2V5a1 1 0 0 1 1-1Z',
  ir_send: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m0 2v16h8V4H8m4 1.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3M9.5 11h2v2h-2v-2m3 0h2v2h-2v-2m-3 3h2v2h-2v-2m3 0h2v2h-2v-2Z',
  ir_receive: 'M12 14a2 2 0 1 1 0 4 2 2 0 0 1 0-4M7.05 9.05l1.41 1.41a5 5 0 0 1 7.08 0l1.41-1.41a7 7 0 0 0-9.9 0M4.22 6.22l1.42 1.42a9 9 0 0 1 12.72 0l1.42-1.42a11 11 0 0 0-15.56 0Z',
  ble_sensor: 'M11 2h1l5 5-3.5 3.5L17 14l-5 5h-1v-6.5L7.5 16 6 14.5 10.5 10 6 5.5 7.5 4l3.5 3.5V2m2 3.8v3.4L14.7 7.5 13 5.8m0 7v3.4l1.7-1.7L13 12.8Z',
  ble_presence: 'M11 2h1l5 5-3.5 3.5L17 14l-5 5h-1v-6.5L7.5 16 6 14.5 10.5 10 6 5.5 7.5 4l3.5 3.5V2m2 3.8v3.4L14.7 7.5 13 5.8m0 7v3.4l1.7-1.7L13 12.8Z',
};
// The built-in Bluetooth command is available in recipes before a device supplies its driver list.
const BLE_COMMAND_DRIVER = {type: 'ble_command', title: 'Bluetooth command', pins: 0, matter: 'on_off', number: 'Command (1–8)'};
// The firmware's own types (tools/mb_generate.py EXTRA_DRIVERS from generic 0.1.38, AIR_DRIVERS
// from 0.1.42; test/addon/test_firmware_drivers.py keeps them the same): a new configuration
// may use them before any device lists them
const FIRMWARE_DRIVERS = [{"type": "water_leak", "title": "Water leak sensor", "matter": "leak", "pins": 1, "number": null, "description": "A probe or leak module that pulls the pin to ground when wet. Shown as a water leak detector."}, {"type": "rain_sensor", "title": "Rain sensor", "matter": "rain", "pins": 1, "number": null, "description": "A rain module's digital output (low when wet). Shown as a rain sensor."}, {"type": "freeze_alarm", "title": "Freeze alarm", "matter": "freeze", "pins": 1, "number": null, "description": "A frost thermostat or switch that closes to ground when cold. Shown as a water freeze detector."}, {"type": "bh1750", "title": "Light sensor (BH1750)", "matter": "light", "pins": 2, "number": null, "i2c": true, "description": "I2C light sensor in lux. Pin is SDA and pin2 is SCL."}, {"type": "bme280", "title": "Weather sensor (BME280)", "matter": "weather", "pins": 2, "number": null, "i2c": true, "description": "I2C temperature, humidity and air pressure (a BMP280 without humidity). Pin is SDA and pin2 is SCL."}, {"type": "soil_moisture", "title": "Soil moisture sensor", "matter": "soil", "pins": 1, "number": "Reading when dry", "number2": "Reading in water", "analog": true, "description": "A capacitive soil sensor on an analog (ADC1) pin. Defaults 2800 dry and 1200 in water."}, {"type": "cover", "title": "Blind or curtain", "matter": "cover", "pins": 2, "number": "Travel time (s)", "description": "A blind or curtain motor on two relays: pin opens (up), pin2 closes (down). Default travel time 20 s."}, {"type": "fan", "title": "Fan", "matter": "fan", "pins": 1, "number": null, "description": "A fan on a relay, on or off."}, {"type": "fan_speed", "title": "Fan with speed (PWM)", "matter": "fan", "pins": 1, "number": null, "description": "A fan's speed by 25 kHz PWM (a 4-pin PC fan, or a MOSFET)."}, {"type": "valve", "title": "Water valve", "matter": "valve", "pins": 1, "number": null, "description": "A water valve on a relay. Off after closes it by itself."}, {"type": "thermostat", "title": "Thermostat (heating)", "matter": "thermostat", "pins": 1, "number": "Temperature from connection", "number2": "Margin (0.1 °C)", "description": "A heater relay the device switches from another connection's temperature. Margin default 0.5 °C."}, {"type": "senseair_s8", "title": "SenseAir S8 CO2 sensor", "matter": "air_quality", "pins": 2, "number": null, "description": "UART CO2 sensor (Modbus, 9600 baud). Pin is the ESP32's TX, pin2 its RX."}, {"type": "pms5003", "title": "Particulate matter sensor (PMS5003)", "matter": "particulate", "pins": 2, "number": "PM2.5 correction (0 none, 1 EPA 2021)", "description": "UART PM2.5, PM10 and PM1.0 in µg/m³ (also PMS7003). Pin is the ESP32's TX, pin2 its RX. number: 1 corrects PM2.5 with the US EPA's 2021 formula, using another connection's humidity."}, {"type": "hw_watchdog", "title": "External watchdog (pulse)", "matter": "hidden", "pins": 1, "number": null, "description": "A short pulse every minute for a board's hardware watchdog (AirGradient ONE: GPIO 2)."}, {"type": "sgp41", "title": "VOC and NOx sensor (SGP41)", "matter": "voc", "pins": 2, "number": null, "i2c": true, "description": "I2C VOC and NOx index (1-500, after a minute of learning). Pin is SDA and pin2 is SCL; may share them."}, {"type": "oled", "title": "Display (OLED, SH1106 or SSD1306)", "matter": "dimmable", "pins": 2, "i2c": true, "number": "Controller (0 SH1106, 1 SSD1306)", "number2": "Upside down (bit 0), what it shows (bits 1-9, 11-13), °F (bit 10)", "description": "A 128x64 I2C display showing CO2, PM2.5, temperature, humidity, VOC and NOx; Matter switches it and sets its brightness (use power: on). shows: a list of clock, date, co2, pm03 (particles of 0.3 µm and up per 0.1 L), pm1, pm25, aqi (the US AQI of PM2.5), pm10, temperature, humidity, voc, nox, and fahrenheit for °F (none: CO2, PM2.5, climate, VOC, NOx); upside_down: true. Pin is SDA, pin2 SCL."}];
const connectionDriver = (type, drivers) => drivers.find(d => d.type === type) ||
  (type === BLE_COMMAND_DRIVER.type ? BLE_COMMAND_DRIVER : null) || FIRMWARE_DRIVERS.find(d => d.type === type) || null;
const MATTER_ICON = {on_off: 'relay', dimmable: 'led', color: 'led', button: 'button', contact: 'contact', occupancy: 'motion', climate: 'sht4x',
  weather: 'sht4x', thermostat: 'sht4x', fan: 'relay', valve: 'relay', cover: 'contact', leak: 'contact', rain: 'contact', freeze: 'contact',
  light: 'led', soil: 'sht4x'};
const typeIcon = (type, driver) => type === 'ble_command' ? icon('bluetooth') : `<svg viewBox="0 0 24 24"><path d="${TYPE_ICON[type] || (driver && TYPE_ICON[MATTER_ICON[driver.matter]]) || ICON.chip}"/></svg>`;
const isOutputType = type => type === 'relay' || type === 'led';
// The on-device options (power-on, off after, what an input switches): built-in
// types here, component types by what they are in Matter
const optOutput = (type, d) => isOutputType(type) || (d && ['on_off', 'dimmable', 'color', 'fan', 'valve'].includes(d.matter));
const optControl = (type, d) => ['button', 'contact', 'motion', 'ble_presence'].includes(type) ||
  (d && ['button', 'contact', 'occupancy', 'leak', 'rain', 'freeze'].includes(d.matter));
const ROW_OPTIONS = {power: 'off', off_after: 0, controls: null, group: ''};
const EDITORS = {};
const defaultEditorMode = () => state?.settings?.editor_mode === 'yaml' ? 'yaml' : 'visual';

// ---------------------------------------------------------------- rules
// Rules on the device (firmware rules.h): "when … only if … then …". One JSON
// shape everywhere ({index, name, enabled, matter, when, if, do}), the same
// as "rule json" and as tools/mb_generate.py checks the YAML.
const RULES_MAX = 12, RULE_STEPS = 6;
const TRIGGERS = ['press', 'long', 'active', 'inactive', 'on', 'off', 'above', 'below', 'humid_above', 'humid_below', 'time', 'boot'];
const CONDS = ['active', 'inactive', 'on', 'off', 'above', 'below', 'humid_above', 'humid_below', 'time'];
const STEP_KINDS = ['on', 'off', 'toggle', 'level', 'wait', 'enable', 'disable', 'toggle_rule'];
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const VALUE_KINDS = ['above', 'below', 'humid_above', 'humid_below'];
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minuteOf = text => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(text).trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
// What a connection can be in a rule
function roleOf(r, d) {
  if (optOutput(r.type, d) || r.type === 'ir_send') return 'output';
  if (r.type === 'button' || r.type === 'ir_receive' || (d && d.matter === 'button')) return 'button';
  if (['contact', 'motion', 'ble_presence'].includes(r.type) || (d && ['contact', 'occupancy', 'leak', 'rain', 'freeze'].includes(d.matter))) return 'input';
  if (r.type === 'sht4x' || r.type === 'ble_sensor' || (d && ['climate', 'air_quality', 'weather'].includes(d.matter))) return 'climate';
  return '';
}
const ROLE_OF_KIND = {press: 'button', long: 'button', active: 'input', inactive: 'input', on: 'output', off: 'output',
  above: 'climate', below: 'climate', humid_above: 'climate', humid_below: 'climate', toggle: 'output', level: 'output'};
// The firmware's "rule set" options (as rule_options() in tools/mb_generate.py)
function ruleOptions(r) {
  const w = r.when;
  const when = w.kind === 'time' ? `time:${w.value}:${w.days || 0}` : w.kind === 'boot' ? 'boot'
    : `${w.kind}:${w.slot}` + (VALUE_KINDS.includes(w.kind) || w.kind === 'press' ? `:${w.value}` : '');
  const opts = [`enabled=${r.enabled ? 1 : 0}`, `matter=${r.matter ? 1 : 0}`, `when=${when}`];
  const c = r.if;
  if (c) opts.push('if=' + (c.kind === 'time' ? `time:${c.value}:${c.value2}` : `${c.kind}:${c.slot}` + (VALUE_KINDS.includes(c.kind) ? `:${c.value}` : '')));
  for (const st of r.do) opts.push('do=' + (st.kind === 'wait' ? `wait:${st.value}` : st.kind === 'level' ? `level:${st.target}:${st.value}` : `${st.kind}:${st.target}`));
  opts.push('name-hex=' + Array.from(new TextEncoder().encode(r.name), b => b.toString(16).padStart(2, '0')).join(''));
  return opts.join(' ');
}
const ruleKey = r => ruleOptions(r);
// The commands that turn the device's rules into these
function ruleLines(before, after) {
  const old = new Map((before || []).map(r => [r.index, ruleKey(r)]));
  const lines = [];
  for (const r of after) {
    if (old.get(r.index) !== ruleKey(r)) lines.push(`rule set ${r.index} ${ruleOptions(r)}`);
    old.delete(r.index);
  }
  for (const index of old.keys()) lines.push(`rule clear ${index}`);
  return lines;
}
function rulesYaml(rules) {
  if (!rules || !rules.length) return [];
  const lines = ['', 'rules:'];
  const value = (kind, v) => (v / 100).toString();
  [...rules].sort((a, b) => a.index - b.index).forEach((r, position) => {
    lines.push(`  - name: ${r.name}`);
    if (r.index !== position) lines.push(`    id: ${r.index}`);  // its number on the device and in Matter
    const w = r.when;
    lines.push('    when: ' + (w.kind === 'time' ? `{ time: "${hm(w.value)}"${w.days ? `, days: [${DAY_KEYS.filter((d, i) => w.days & (1 << i)).join(', ')}]` : ''} }`
      : w.kind === 'boot' ? '{ boot: true }' : VALUE_KINDS.includes(w.kind) ? `{ ${w.kind}: ${w.slot}, value: ${value(w.kind, w.value)} }`
      : w.kind === 'press' && w.value > 1 ? `{ press: ${w.slot}, count: ${w.value} }` : `{ ${w.kind}: ${w.slot} }`));
    const c = r.if;
    if (c) lines.push('    if: ' + (c.kind === 'time' ? `{ time: "${hm(c.value)}-${hm(c.value2)}" }`
      : VALUE_KINDS.includes(c.kind) ? `{ ${c.kind}: ${c.slot}, value: ${value(c.kind, c.value)} }` : `{ ${c.kind}: ${c.slot} }`));
    lines.push('    do: [ ' + r.do.map(st => st.kind === 'wait' ? `{wait: ${st.value}}` : st.kind === 'level' ? `{level: [${st.target}, ${st.value}]}` : `{${st.kind}: ${st.target}}`).join(', ') + ' ]');
    if (!r.enabled) lines.push('    enabled: false');
    if (r.matter) lines.push('    matter: true');
  });
  return lines;
}

// The live state of the types of extra_types.cpp (generic 0.1.38), or null for others
function extraLiveText(type, l) {
  const waiting = value => value === undefined ? t('liveWaiting') : null;
  switch (type) {
    case 'water_leak': return l.active ? 'Leak' : 'Dry';
    case 'rain_sensor': return l.active ? 'Raining' : 'Dry';
    case 'freeze_alarm': return l.active ? 'Freezing' : 'Not freezing';
    case 'bh1750': return waiting(l.lux) ?? `${l.lux} lx`;
    case 'bme280': return waiting(l.temperature) ?? [`${l.temperature.toFixed(1)} °C`,
      l.humidity <= 100 ? `${l.humidity.toFixed(0)} %` : '', l.pressure === undefined ? '' : `${l.pressure.toFixed(1)} hPa`]
      .filter(Boolean).join(' · ');
    case 'soil_moisture': return waiting(l.soil) ?? `${l.soil} % moisture`;
    case 'cover': return waiting(l.open) ?? `${l.open} % open${l.moving < 0 ? ' · opening' : l.moving > 0 ? ' · closing' : ''}`;
    case 'fan': return l.on ? t('liveOn') : t('liveOff');
    case 'fan_speed': return l.on ? `${t('liveOn')} · ${Math.round(l.level / 2.54)} %` : t('liveOff');
    case 'valve': return l.on ? 'Open' : 'Closed';
    case 'thermostat': return l.mode === 'off' ? 'Off' : `${l.on ? 'Heating' : 'Idle'}${l.setpoint === undefined ? '' : ` · set to ${l.setpoint.toFixed(1)} °C`}`;
    // The air types of air_sensors.cpp and display.cpp (generic 0.1.42)
    case 'senseair_s8': return waiting(l.co2_ppm) ?? `${l.co2_ppm} ppm`;
    case 'pms5003': return waiting(l.pm25) ?? [`PM2.5 ${l.pm25}`, l.pm10 === undefined ? '' : `PM10 ${l.pm10}`,
      l.pm1 === undefined ? '' : `PM1 ${l.pm1}`].filter(Boolean).join(' · ') + ' µg/m³';
    case 'sgp41': return waiting(l.voc) ?? (l.voc === 0 ? t('sensorLearn') : `VOC ${l.voc}${l.nox === undefined ? '' : ` · NOx ${l.nox}`}`);
    case 'hw_watchdog': return '';
    case 'oled': return l.on ? t('liveOn') : t('liveOff');
  }
  return null;
}

class ConfigEditor {
  constructor(id) {
    this.id = id; this.host = null; this.name = ''; this.rows = []; this.pins = SAFE_PINS;
    this.mode = 'visual'; this.yaml = ''; this.error = ''; this.open = new Set(); this.cardYaml = {};
    this.picking = false; this.live = null; this.tester = null; this.onChange = null;
    this.badField = null;  // the field that failed the last check, as "kind:number"
    this.components = []; this.drivers = [];  // component types: from the config, or from the device
    this.rules = []; this.ruleOpen = new Set(); this.rulesSupported = true; this.clock = null;
    this.grouping = false;  // the Groups switch: connections shown and moved by group
    this.ble = null; this.bleSupported = true;  // a Bluetooth device it sends commands to (ESP32-C6)
    this.bleOpen = new Set(); this.bleSettingsOpen = false; this.bleSetupOpen = false;
    this.specDevice = null;
    this.board = null;  // the chip it is made for (the wizard), to show what does not work on it
    EDITORS[id] = this;
  }
  get ref() { return `EDITORS['${this.id}']`; }
  driver(type) { return connectionDriver(type, this.drivers); }
  // A linked device offers what its firmware has; a new configuration also the firmware's newer types
  types() {
    const own = this.drivers.map(d => d.type);
    const newer = this.id === 'dev' ? [] : FIRMWARE_DRIVERS.map(d => d.type)
      .filter(x => !own.includes(x) && !(this.board === 'esp32c3' && NOT_ON_C3.includes(x)));
    return [...TYPES, ...own, ...newer];
  }
  title(type) { const d = this.driver(type); return d ? d.title : TEXT.types[type] || type; }
  help(type) { const d = this.driver(type); return d ? (d.description || '') : TEXT.typeHelp[type] || ''; }
  pinCount(type) { const d = this.driver(type); return d ? d.pins : isBle(type) ? 0 : type === 'sht4x' ? 2 : 1; }
  mount(host) { this.host = host; this.render(); }
  noBluetooth() { return !!(this.board && BOARDS[this.board] && !BOARDS[this.board].bluetooth); }
  usesBluetooth() { return !!this.cleanBle() || this.rows.some(r => isBle(r.type)); }
  load(name, rows, pins, rules, ble) {
    this.ble = ble ? JSON.parse(JSON.stringify(ble)) : null;
    this.bleOpen.clear(); this.bleSettingsOpen = false;
    this.name = name; this.rows = rows.map(r => ({...r})); if (pins) this.pins = pins;
    this.rules = JSON.parse(JSON.stringify(rules || [])); this.ruleOpen.clear();
    this.yaml = specYaml(name, this.rows, this.components, this.drivers, this.rules, this.ble, this.specDevice); this.error = ''; this.open.clear(); this.cardYaml = {}; this.picking = false;
    this.originalYaml = this.yaml;
    this.grouping = this.rows.some(r => r.group);
    this.pinsOpen = false;
    this.render();
  }
  // A YAML text (a config or recipe): shown as it is in the YAML mode
  async loadText(text, parsed = null) {
    this.originalYaml = this.yaml = text; this.cardYaml = {}; this.open.clear(); this.ruleOpen.clear(); this.bleOpen.clear(); this.bleSettingsOpen = false;
    try { const s = parsed || await parseSpec(text); this.name = s.name; this.rows = s.rows; this.components = s.components; this.drivers = s.drivers; this.rules = s.rules; this.ble = s.ble; this.loadSpecDevice(s.device); this.error = ''; this.grouping = this.grouping || this.rows.some(r => r.group); }
    catch (e) { this.error = t('yamlError', e.message); this.mode = 'yaml'; }
    this.changed();
  }
  loadSpecDevice(device) {
    if (this.id !== 'spec') return;
    this.specDevice = device;
    this.board = chipKey(device.board) || null;
    this.pins = CHIP_PINS[this.board] || SAFE_PINS;
  }
  setLive(slots, tester) {
    this.live = slots; this.tester = tester;
    if (this.mode === 'visual' && !(this.host && this.host.contains(document.activeElement))) this.render();
  }
  changed(rerender = true) { if (this.onChange) this.onChange(); if (rerender) this.render(); }

  async setMode(mode) {
    if (mode === this.mode) return;
    if (mode === 'yaml') this.yaml = this.text();
    else {
      try { const s = await parseSpec(this.yaml); this.name = s.name; this.rows = s.rows; this.components = s.components; this.drivers = s.drivers; this.rules = s.rules; this.ble = s.ble; this.loadSpecDevice(s.device); this.originalYaml = this.yaml; this.error = ''; }
      catch (e) { this.error = t('yamlError', e.message); this.render(); return; }
    }
    this.mode = mode; this.error = '';
    this.render();
  }
  // The configuration as it stands; throws when the YAML is not valid
  async get() {
    if (this.mode === 'yaml') {
      const s = await parseSpec(this.yaml);
      this.name = s.name; this.rows = s.rows; this.components = s.components; this.drivers = s.drivers; this.rules = s.rules; this.ble = s.ble; this.error = '';
      return s;
    }
    this.checkPins();
    const rows = this.rows.map(r => ({...r, name: (r.name || '').trim() || this.title(r.type),
      code: isIr(r.type) ? normalCode(r.code) : '', mac: isBle(r.type) ? (r.mac || '').trim().toUpperCase() : '',
      pin: isBle(r.type) ? 0 : r.pin}));
    this.badField = null;
    for (const r of rows) {
      if (isIr(r.type) && !/^nec:[0-9A-F]{4}:[0-9A-F]{4}$/.test(r.code)) throw this.invalid('code:' + r.slot, t('needCode', r.name));
      if (isBle(r.type) && !/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(r.mac)) throw this.invalid('mac:' + r.slot, t('needMac', r.name));
    }
    // Rules: each needs a trigger on a connection that is there, and steps that point somewhere
    const slots = new Set(rows.map(r => r.slot));
    for (const r of this.rules) {
      if (!r.name.trim()) r.name = t('ruleN', r.index + 1);
      const w = r.when;
      if (!['time', 'boot'].includes(w.kind) && !slots.has(w.slot)) throw new Error(t('ruleNeedsSlot', r.name));
      if (r.if && r.if.kind !== 'time' && !slots.has(r.if.slot)) throw new Error(t('ruleNeedsSlot', r.name));
      if (!r.do.length) throw new Error(t('ruleNeedsStep', r.name));
      for (const st of r.do) {
        if (['on', 'off', 'toggle', 'level'].includes(st.kind) && !slots.has(st.target)) throw new Error(t('ruleNeedsSlot', r.name));
        if (['enable', 'disable', 'toggle_rule'].includes(st.kind) && !this.rules.some(x => x.index === st.target)) throw new Error(t('ruleNeedsRule', r.name));
      }
    }
    const ble = this.checkedBle(rows);
    if (ble?.setup?.length) return await parseSpec(this.text());
    return {name: this.name.trim(), rows, rules: JSON.parse(JSON.stringify(this.rules)), ble};
  }

  // ---- Bluetooth device
  cleanBle() {
    const b = this.ble;
    if (!b || (!(b.address || '').trim() && !(b.service || '').trim() && !(b.characteristic || '').trim() && !b.commands.length &&
        b.address_type === 'public' && b.write === 'response' && b.idle === 30 && !b.pair && !b.setup?.length)) return null;
    return {address: (b.address || '').trim().toUpperCase(), address_type: b.address_type || 'public', service: (b.service || '').trim().toUpperCase(),
      characteristic: (b.characteristic || '').trim().toUpperCase(), write: b.write, idle: Math.max(0, Math.min(3600, Math.round(+b.idle || 0))),
      ...(b.setup?.length ? {setup: b.setup} : b.pair ? {pair: true} : {}), commands: b.commands.map((c, i) => ({label: (c.label || '').trim() || `Command ${i + 1}`, bytes: bleHex(c.bytes),
        times: Math.max(1, Math.min(50, Math.round(+c.times || 1))), gap: Math.max(0, Math.min(2000, Math.round(+c.gap || 0))),
        ...(bleHex(c.finish || '') ? {finish: bleHex(c.finish), finish_gap: Math.max(0, Math.min(5000, Math.round(+c.finish_gap || 0)))} : {})}))};
  }
  // A value that fails a check: its card opens and the field is marked and focused,
  // next to the message the caller shows
  invalid(check, message) {
    this.badField = check;
    setTimeout(() => this.revealInvalid(), 0);
    return new Error(message);
  }
  revealInvalid() {
    if (!this.badField || !this.host || this.mode !== 'visual') return;
    const [kind, n] = this.badField.split(':');
    if (kind === 'mac' || kind === 'code') this.open.add(+n);
    else if (kind === 'blecmd') this.bleOpen.add(+n);
    else this.bleSettingsOpen = true;
    this.render();
    this.host.querySelector(`[data-check="${this.badField}"]`)?.focus();
  }
  markInvalid() {
    const field = this.badField && this.host?.querySelector(`[data-check="${this.badField}"]`);
    if (!field) return;
    field.setAttribute('aria-invalid', 'true');
    const box = {spec: 'specError', dev: 'mError', wiz: 'wError'}[this.id];
    if (box) field.setAttribute('aria-describedby', box);
    field.addEventListener('input', () => {
      this.badField = null;
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-describedby');
    }, {once: true});
  }
  // A check that failed on the server names the connection: the same field is marked here
  serverError(message) {
    const m = /^connection (\d+): (mac|code) like/.exec(message);
    const row = m && this.mode === 'visual' && this.rows.find(r => r.slot === +m[1]);
    if (!row) return message;
    this.badField = `${m[2]}:${m[1]}`;
    setTimeout(() => this.revealInvalid(), 0);
    return t(m[2] === 'mac' ? 'needMac' : 'needCode', (row.name || '').trim() || this.title(row.type));
  }
  checkedBle(rows) {
    const b = this.cleanBle(), uuid = /^([0-9A-F]{4}|[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})$/;
    const used = rows.filter(r => r.type === 'ble_command');
    if (!b) return null;
    if (!uuid.test(b.service) || !uuid.test(b.characteristic)) throw this.invalid(uuid.test(b.service) ? 'ble:characteristic' : 'ble:service', t('bleNeedUuid'));
    if (b.address && !/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(b.address)) throw this.invalid('ble:address', t('bleNeedAddress'));
    b.commands.forEach((c, i) => {
      const hexFrame = /^([0-9A-F]{2}){1,64}$/;
      if (!hexFrame.test(c.bytes) || (c.finish && !hexFrame.test(c.finish))) throw this.invalid('blecmd:' + i, t('bleNeedBytes', i + 1));
    });
    for (const r of used) if (!(r.number >= 1 && r.number <= b.commands.length)) throw new Error(t('bleNoCommand', r.name || this.title(r.type)));
    return b;
  }
  bleSet(key, value) {
    this.ble ??= bleEmpty();
    this.ble[key] = value;
    this.host.querySelector('[data-ble-remove]').hidden = !this.cleanBle();
    this.changed(false);
  }
  bleTiming(command) {
    return command.times > 1 ? t('bleSendRepeatedly', command.times, command.gap) : t('bleSendOnce');
  }
  bleCmd(i, key, value) {
    const command = this.ble.commands[i];
    command[key] = value;
    const row = this.host.querySelector(`[data-ble-command="${i}"]`);
    row.querySelector('.ble-command-name').textContent = command.label || t('bleLabel', i + 1);
    row.querySelector('.ble-command-timing').textContent = this.bleTiming(command);
    row.querySelector('[data-ble-pause]').disabled = command.times <= 1;
    row.querySelector('[data-ble-finish-gap]').disabled = !command.finish;
    this.changed(false);
  }
  trackBleCommand(i, open) {
    if (open) this.bleOpen.add(i);
    else this.bleOpen.delete(i);
  }
  async bleStart(template) {
    const tpl = BLE_TEMPLATES[template];
    if (!tpl) return;
    if (this.ble && !await confirmAction('Use a Bluetooth preset?',
      'This replaces the Bluetooth connection settings and commands. Connections linked to those commands will be removed.', 'Use preset')) return;
    this.rows = this.rows.filter(row => row.type !== 'ble_command');
    this.bleOpen.clear(); this.bleSettingsOpen = true;
    this.ble = {...bleEmpty(), service: tpl.service, characteristic: tpl.characteristic, write: tpl.write, idle: tpl.idle,
      commands: tpl.commands.map(([label, bytes, times, gap]) => ({label, bytes, times, gap}))};
    this.changed();
    this.host.querySelector('[data-ble-settings] > summary')?.focus();
  }
  async bleRemove() {
    if (!await confirmAction('Remove Bluetooth device?', t('bleRemoveConfirm'), 'Remove device')) return;
    this.ble = null;
    this.rows = this.rows.filter(r => r.type !== 'ble_command');
    this.changed();
  }
  bleAddCommand() {
    this.ble ??= bleEmpty();
    if (this.ble.commands.length >= BLE_COMMANDS_MAX) return;
    this.bleOpen.add(this.ble.commands.length);
    this.ble.commands.push({label: '', bytes: '', times: 1, gap: 0});
    this.changed();
    this.host.querySelector(`[data-ble-command="${this.ble.commands.length - 1}"] input`)?.focus();
  }
  bleDropCommand(i) {
    // Only the last one: connections point at commands by their number
    if (i !== this.ble.commands.length - 1) return;
    this.ble.commands.pop();
    this.bleOpen.delete(i);
    this.rows = this.rows.filter(r => !(r.type === 'ble_command' && r.number === i + 1));
    this.changed();
  }
  // A command as a connection: a momentary switch in Matter
  bleAsConnection(i) {
    const slot = [0, 1, 2, 3, 4, 5, 6, 7].find(x => !this.row(x));
    if (slot === undefined || this.rows.some(r => r.type === 'ble_command' && r.number === i + 1)) return;
    this.rows.push({slot, type: 'ble_command', pin: 0, pin2: 0, inverted: false, name: (this.ble.commands[i].label || `Command ${i + 1}`).slice(0, 23),
      code: '', mac: '', number: i + 1, ...ROW_OPTIONS});
    this.rows.sort((a, b) => a.slot - b.slot);
    this.changed();
  }
  bleStepAction(action, index = 0) {
    const steps = this.ble.setup ??= [];
    if (action === 'add') {
      if (steps.length === 0) {
        if (this.ble.pair) steps.push({type: 'pair', ms: 10000});
        steps.push({type: 'discover', ms: 5000});
      } else if (steps.length < 10) steps.push({type: 'delay', ms: 250});
      delete this.ble.pair;
    } else if (action === 'remove') steps.splice(index, 1);
    else {
      const other = index + (action === 'up' ? -1 : 1);
      if (other >= 0 && other < steps.length) [steps[index], steps[other]] = [steps[other], steps[index]];
    }
    this.changed();
  }
  bleStepField(index, key, value) {
    const step = this.ble.setup[index];
    if (key === 'type') {
      this.ble.setup[index] = {type: value, ms: value === 'delay' ? 250 : 3000};
      this.changed();
    } else {
      if (value === '' || value === false) delete step[key];
      else step[key] = value;
      this.changed(false);
    }
  }
  useOctoVerification() {
    this.ble.setup = structuredClone(OCTO_BLE_SETUP);
    delete this.ble.pair;
    this.bleSetupOpen = true;
    this.changed();
  }
  bleSetup(b) {
    const ref = this.ref, steps = b.setup || [];
    const field = (i, st, key, label, type = 'text') =>
      `<label class="field"><span>${label}</span><input type="${type}" ${type === 'number' ? 'min="1" max="10000"' : 'spellcheck="false"'} value="${esc(st[key] ?? '')}" oninput="${ref}.bleStepField(${i}, '${key}', ${type === 'number' ? '+this.value' : 'this.value'})"></label>`;
    const controls = steps.map((st, i) => {
      const target = ['subscribe', 'write', 'read', 'wait'].includes(st.type);
      const expected = ['read', 'wait'].includes(st.type);
      return `<div class="ed-item ble-panel"><div class="ed-item-body">
        <div class="ed-fields"><label class="field"><span>Step ${i + 1}</span><select onchange="${ref}.bleStepField(${i}, 'type', this.value)">
          ${Object.entries(BLE_STEP_TYPES).map(([type, label]) => `<option value="${type}" ${st.type === type ? 'selected' : ''}>${label}</option>`).join('')}
        </select></label>${field(i, st, 'ms', st.type === 'delay' ? 'Delay (ms)' : 'Timeout (ms)', 'number')}
        ${target ? field(i, st, 'service', 'Service UUID (optional)') + field(i, st, 'characteristic', 'Characteristic UUID (optional)') : ''}
        ${st.type === 'subscribe' ? `<label class="field"><span>Use indications</span><input type="checkbox" ${st.indicate ? 'checked' : ''} onchange="${ref}.bleStepField(${i}, 'indicate', this.checked)"></label>` : ''}
        ${st.type === 'write' ? field(i, st, 'bytes', 'Bytes (hex)') + field(i, st, 'secret', 'Local secret name') +
          `<label class="field"><span>Secret encoding</span><select onchange="${ref}.bleStepField(${i}, 'encoding', this.value)">
          <option value="">Hex (default)</option><option value="hex" ${st.encoding === 'hex' ? 'selected' : ''}>Hex bytes</option>
          <option value="digits" ${st.encoding === 'digits' ? 'selected' : ''}>One byte per digit</option></select></label>` +
          field(i, st, 'frame', 'Framing byte (hex)') + field(i, st, 'checksum', 'Checksum (negative-sum8)') +
          field(i, st, 'escape_byte', 'Escape byte (hex)') + field(i, st, 'escapes', 'Escape pairs (hex)') : ''}
        ${expected ? field(i, st, 'expect', 'Expected value (hex)') : ''}
        ${st.type === 'wait' ? field(i, st, 'reject', 'Rejection value (hex, optional)') : ''}
        </div><div class="actions"><button type="button" onclick="${ref}.bleStepAction('up', ${i})" ${i === 0 ? 'disabled' : ''}>Move up</button>
        <button type="button" onclick="${ref}.bleStepAction('down', ${i})" ${i === steps.length - 1 ? 'disabled' : ''}>Move down</button>
        <button type="button" class="warn" onclick="${ref}.bleStepAction('remove', ${i})">${t('remove')}</button></div>
        </div></div>`;
    }).join('');
    return `<details class="ed-item ble-panel" ${this.bleSetupOpen ? 'open' : ''} ontoggle="if (this.isConnected) ${ref}.bleSetupOpen = this.open">
      <summary><span class="info"><b>Bluetooth connection steps</b></span><span class="chev"></span></summary>
      <div class="ed-item-body"><p class="sub">Steps run after every new connection. Leave both UUID fields empty to use the main characteristic.</p>
      ${controls}
      <div class="actions"><button type="button" onclick="${ref}.bleStepAction('add')" ${steps.length >= 10 ? 'disabled' : ''}>Add step</button>
      ${!steps.length && bleUuidIs(b.service, 'FFE0') && bleUuidIs(b.characteristic, 'FFE1') && b.commands.some(c => c.bytes === '40027300000B40') ?
        `<button type="button" onclick="${ref}.useOctoVerification()">Verify Octo PIN</button>` : ''}
      </div></div>
    </details>`;
  }
  bleSection() {
    if (!this.bleSupported) return '';
    if (this.noBluetooth() && !this.ble) return `<div class="ed-section"><h3>${t('bleTitle')}</h3></div><div class="sub warnText" style="margin:-4px 2px 8px">${esc(t('notOnBoard', BOARDS[this.board].name))}</div>`;
    const ref = this.ref, b = this.ble || bleEmpty();
    const head = `<div class="ed-section"><h3>${t('bleTitle')}</h3>${this.ble ? `<span class="sub">${t('ofEightCommands', b.commands.length)}</span>` : ''}</div>
      <div class="sub" style="margin:-4px 2px 8px">${t(this.ble ? 'bleHelp' : 'bleSetupHelp')}</div>`;
    const presets = `<div class="ble-setup-actions">
      <details class="ble-presets">
        <summary>${t('bleBrowse')}<span class="chev" aria-hidden="true"></span></summary>
        <div class="ble-preset-list">
          ${Object.entries(BLE_TEMPLATES).map(([key, preset]) => `
            <div class="ble-preset">
              <span class="ico" aria-hidden="true">${preset.icon}</span>
              <div class="info"><b>${esc(preset.title)}</b><p class="sub">${esc(t(preset.description))}</p></div>
              <button aria-label="${esc(t('bleUseNamedPreset', preset.title))}" onclick="${ref}.bleStart('${key}')">${t('bleUsePreset')}</button>
            </div>`).join('')}
        </div>
      </details>
    </div>`;
    const full = this.rows.length >= 8;
    const field = (label, key, value, extra = '') => `<label class="field"><span>${label}</span><input data-check="ble:${key}" value="${esc(value)}" spellcheck="false" ${extra} oninput="${ref}.bleSet('${key}', this.value)"></label>`;
    const commands = b.commands.map((c, i) => {
      const linked = this.rows.some(r => r.type === 'ble_command' && r.number === i + 1);
      return `<details class="ed-item ble-panel" data-ble-command="${i}" ${this.bleOpen.has(i) ? 'open' : ''}
        ontoggle="if (this.isConnected) ${ref}.trackBleCommand(${i}, this.open)">
        <summary><span class="info"><b class="ble-command-name">${esc(c.label || t('bleLabel', i + 1))}</b>
          <span class="sub ble-command-timing" style="display:block">${esc(this.bleTiming(c))}</span></span>
          ${linked ? `<span class="chip ok">${t('bleIsConnection')}</span>` : ''}<span class="chev"></span></summary>
        <div class="ed-item-body"><div class="ed-fields ble-cmd">
          <label class="field"><span>${t('bleCommandName')}</span><input maxlength="32" value="${esc(c.label)}" oninput="${ref}.bleCmd(${i}, 'label', this.value)"></label>
          <div><label class="field"><span>${t('bleBytes')}</span><input required data-check="blecmd:${i}" class="mono" spellcheck="false" value="${esc(groupHex(bleHex(c.bytes)))}" oninput="${ref}.bleCmd(${i}, 'bytes', formatHexInput(this, bleHex, event))"></label>
            <div class="sub ble-field-help">${t('bleBytesHelp')}</div></div></div>
        <div class="ble-timing">
          <div><label class="field"><span>${t('bleTimes')}</span><input type="number" min="1" max="50" value="${c.times}" oninput="${ref}.bleCmd(${i}, 'times', +this.value)"></label>
            <div class="sub ble-field-help">${t('bleTimesHelp')}</div></div>
          <div><label class="field"><span>${t('bleGap')}</span><input type="number" min="0" max="2000" value="${c.gap}" data-ble-pause ${c.times <= 1 ? 'disabled' : ''} oninput="${ref}.bleCmd(${i}, 'gap', +this.value)"></label>
            <div class="sub ble-field-help">${t('bleGapHelp')}</div></div>
        </div>
        <div class="ble-timing">
          <label class="field"><span>Finish bytes (hex)</span><input class="mono" spellcheck="false" value="${esc(c.finish || '')}" oninput="${ref}.bleCmd(${i}, 'finish', this.value)"></label>
          <label class="field"><span>Delay before finish (ms)</span><input type="number" min="0" max="5000" value="${c.finish_gap || 0}" data-ble-finish-gap ${c.finish ? '' : 'disabled'} oninput="${ref}.bleCmd(${i}, 'finish_gap', +this.value)"></label>
        </div>
        <div class="actions">
          ${linked ? '' : `<button onclick="${ref}.bleAsConnection(${i})" ${full ? 'disabled' : ''}>${t('bleAsConnection')}</button>`}
          <span class="grow"></span>${i === b.commands.length - 1 ? `<button class="warn" onclick="${ref}.bleDropCommand(${i})">${t('remove')}</button>` : ''}</div></div></details>`;
    }).join('');
    return `${head}<details class="ed-item ble-panel" data-ble-settings ${this.bleSettingsOpen ? 'open' : ''}
      ontoggle="if (this.isConnected) ${ref}.bleSettingsOpen = this.open">
      <summary><span class="info"><b>${t('bleSettings')}</b></span><span class="chev"></span></summary>
      <div class="ed-item-body"><div class="ed-fields">
        ${field(t('bleAddress') + ' (optional)', 'address', b.address, `placeholder="${t('bleAddressHint')}" maxlength="17"`)}
        <label class="field"><span>${t('bleAddressType')}</span><select onchange="${ref}.bleSet('address_type', this.value)">
          <option value="public" ${b.address_type !== 'random' ? 'selected' : ''}>${t('blePublic')}</option><option value="random" ${b.address_type === 'random' ? 'selected' : ''}>${t('bleRandom')}</option></select></label>
        ${field(t('bleService'), 'service', b.service, 'required placeholder="FFE0"')}${field(t('bleCharacteristic'), 'characteristic', b.characteristic, 'required placeholder="FFE1"')}
        <label class="field"><span>${t('bleWrite')}</span><select onchange="${ref}.bleSet('write', this.value)">
          <option value="response" ${b.write === 'response' ? 'selected' : ''}>${t('bleWriteResp')}</option><option value="no-response" ${b.write === 'no-response' ? 'selected' : ''}>${t('bleWriteNoResp')}</option></select></label>
        <label class="field"><span>${t('bleIdle')}</span><input type="number" min="0" max="3600" value="${b.idle}" oninput="${ref}.bleSet('idle', +this.value)"></label></div>
      ${b.setup?.length ? '' : `<label class="field"><span>Pair with the Bluetooth device</span><input type="checkbox" ${b.pair ? 'checked' : ''} onchange="${ref}.bleSet('pair', this.checked)"></label>`}
      <p class="sub ble-settings-help">${t('bleSettingsHelp')} ${t('bleIdleHelp')}</p>
      <p class="sub ble-settings-help">${t('blePinNote')}</p>
      <div class="actions"><span class="grow"></span><button class="warn" data-ble-remove ${this.cleanBle() ? '' : 'hidden'} onclick="${ref}.bleRemove()">${t('bleRemove')}</button></div></div></details>
      ${this.ble ? this.bleSetup(b) : ''}
      ${presets}
      ${commands}
      <button class="ed-add" onclick="${ref}.bleAddCommand()" ${b.commands.length >= BLE_COMMANDS_MAX ? 'disabled' : ''}>${icon('plus')} ${t('bleAddCommand')}</button>`;
  }
  setOctoPacket(key, input, event) {
    this.specDevice.packets[key] = formatHexInput(input, packetHex, event);
    this.changed(false);
  }
  resetOctoPackets() {
    this.specDevice.packets = {...this.specDevice.packetDefaults};
    this.changed();
    this.host.querySelector('#resetOctoPackets')?.focus();
  }
  text() { return this.mode === 'yaml' ? this.yaml : recipeHeader(this.originalYaml) + specYaml(this.name.trim(), this.rows, this.components, this.drivers, this.rules, this.cleanBle(), this.specDevice); }

  // ---- rules
  slotsFor(role) { return this.rows.filter(x => roleOf(x, this.driver(x.type)) === role); }
  addRule() {
    const index = [...Array(RULES_MAX).keys()].find(i => !this.rules.some(r => r.index === i));
    if (index === undefined) return;
    const input = this.rows.find(x => ['button', 'input'].includes(roleOf(x, this.driver(x.type))));
    const output = this.slotsFor('output')[0];
    const kind = input ? (roleOf(input, this.driver(input.type)) === 'button' ? 'press' : 'active') : 'boot';
    this.rules.push({index, name: t('ruleN', index + 1), enabled: true, matter: false,
      when: {kind, slot: input ? input.slot : 0, value: kind === 'press' ? 1 : 0, days: 0}, if: null,
      do: [{kind: 'toggle', target: output ? output.slot : 0, value: 0}]});
    this.ruleOpen.add(index);
    this.changed();
  }
  removeRule(index) {
    this.rules = this.rules.filter(r => r.index !== index);
    for (const r of this.rules) r.do = r.do.filter(st => !(['enable', 'disable', 'toggle_rule'].includes(st.kind) && st.target === index));
    this.changed();
  }
  rule(index) { return this.rules.find(r => r.index === index); }
  setWhen(index, key, value) {
    const r = this.rule(index), w = r.when;
    w[key] = value;
    if (key === 'kind') {
      const role = ROLE_OF_KIND[value], first = role ? this.slotsFor(role)[0] : null;
      if (first && !this.slotsFor(role).some(x => x.slot === w.slot)) w.slot = first.slot;
      w.value = value === 'press' ? 1 : value === 'time' ? 7 * 60 : value.startsWith('humid') ? 6000 : VALUE_KINDS.includes(value) ? 2500 : 0;
      w.days = 0;
    }
    this.changed();
  }
  setIf(index, key, value) {
    const r = this.rule(index);
    if (key === 'kind') {
      if (!value) r.if = null;
      else {
        const role = ROLE_OF_KIND[value], first = role ? this.slotsFor(role)[0] : null;
        r.if = {kind: value, slot: first ? first.slot : 0, value: value === 'time' ? 22 * 60 : value.startsWith('humid') ? 6000 : 2000, value2: 7 * 60};
      }
    } else r.if[key] = value;
    this.changed();
  }
  setStep(index, n, key, value) {
    const st = this.rule(index).do[n];
    st[key] = value;
    if (key === 'kind') {
      const role = ROLE_OF_KIND[value];
      if (role && !this.slotsFor(role).some(x => x.slot === st.target)) st.target = (this.slotsFor(role)[0] || {slot: 0}).slot;
      if (['enable', 'disable', 'toggle_rule'].includes(value)) st.target = (this.rules.find(x => x.index !== index) || {index: 0}).index;
      st.value = value === 'wait' ? 60 : value === 'level' ? 128 : 0;
    }
    this.changed();
  }
  addStep(index) { const r = this.rule(index); if (r.do.length < RULE_STEPS) r.do.push({kind: 'wait', target: 0, value: 60}); this.changed(); }
  removeStep(index, n) { this.rule(index).do.splice(n, 1); this.changed(); }
  setRuleField(index, key, value, rerender = true) { this.rule(index)[key] = value; this.changed(rerender); }
  toggleRule(index) { this.ruleOpen.has(index) ? this.ruleOpen.delete(index) : this.ruleOpen.add(index); this.render(); }
  slotName(slot) { const x = this.row(slot); return x ? (x.name || this.title(x.type)) : '#' + slot; }
  ruleName(index) { const x = this.rule(index); return x ? x.name : '#' + index; }
  // "When Motion becomes active, between 22:00 and 07:00: Lamp on, wait 120 s, Lamp off"
  ruleSummary(r) {
    const w = r.when, c = r.if;
    const unit = k => k.startsWith('humid') ? ' %' : ' °C';
    const when = w.kind === 'time' ? t('whenTime', hm(w.value), w.days ? DAY_KEYS.filter((d, i) => w.days & (1 << i)).map(d => t('day_' + d)).join(' ') : t('everyDay'))
      : w.kind === 'boot' ? t('whenBoot') : VALUE_KINDS.includes(w.kind) ? t('when_' + w.kind, this.slotName(w.slot), (w.value / 100) + unit(w.kind))
      : w.kind === 'press' ? t('whenPress', this.slotName(w.slot), w.value || 1) : t('when_' + w.kind, this.slotName(w.slot));
    const cond = !c ? '' : ', ' + (c.kind === 'time' ? t('ifTime', hm(c.value), hm(c.value2))
      : VALUE_KINDS.includes(c.kind) ? t('if_' + c.kind, this.slotName(c.slot), (c.value / 100) + unit(c.kind)) : t('if_' + c.kind, this.slotName(c.slot)));
    const steps = r.do.map(st => st.kind === 'wait' ? t('stepWait', st.value) : st.kind === 'level' ? t('stepLevel', this.slotName(st.target), Math.round(st.value / 2.54))
      : ['enable', 'disable', 'toggle_rule'].includes(st.kind) ? t('step_' + st.kind, this.ruleName(st.target)) : t('step_' + st.kind, this.slotName(st.target))).join(', ');
    return `${when}${cond}: ${steps}`;
  }
  slotSelect(role, value, onchange) {
    const list = role ? this.slotsFor(role) : this.rows;
    return `<select onchange="${onchange}">${list.map(x => `<option value="${x.slot}" ${x.slot === value ? 'selected' : ''}>${esc(x.name || this.title(x.type))}</option>`).join('')}
      ${list.some(x => x.slot === value) ? '' : `<option value="${value}" selected>${t('missingSlot')}</option>`}</select>`;
  }
  ruleCard(r) {
    const ref = this.ref, i = r.index, open = this.ruleOpen.has(i), w = r.when, c = r.if;
    const kindSelect = (list, value, prefix, onchange, none) => `<select onchange="${onchange}">${none ? `<option value="">${t('ifNone')}</option>` : ''}${list.map(k => `<option value="${k}" ${k === value ? 'selected' : ''}>${t(prefix + k)}</option>`).join('')}</select>`;
    const valueInput = (kind, value, onchange) => `<label class="field"><span>${kind.startsWith('humid') ? '%' : '°C'}</span><input type="number" aria-label="${kind.startsWith('humid') ? 'Humidity in percent' : 'Temperature in degrees Celsius'}" step="${kind.startsWith('humid') ? 1 : 0.1}" value="${value / 100}" onchange="${onchange}"></label>`;
    const whenFields = `<label class="field"><span>${t('ruleWhen')}</span>${kindSelect(TRIGGERS, w.kind, 'kind_', `${ref}.setWhen(${i}, 'kind', this.value)`)}</label>
      ${ROLE_OF_KIND[w.kind] ? `<label class="field"><span>${t('ruleWhich')}</span>${this.slotSelect(ROLE_OF_KIND[w.kind], w.slot, `${ref}.setWhen(${i}, 'slot', +this.value)`)}</label>` : ''}
      ${w.kind === 'press' ? `<label class="field"><span>${t('pressCount')}</span><input type="number" min="1" max="5" value="${w.value || 1}" onchange="${ref}.setWhen(${i}, 'value', Math.max(1, Math.min(5, +this.value || 1)))"></label>` : ''}
      ${VALUE_KINDS.includes(w.kind) ? valueInput(w.kind, w.value, `${ref}.setWhen(${i}, 'value', Math.round(+this.value * 100))`) : ''}
      ${w.kind === 'time' ? `<label class="field"><span>${t('ruleAt')}</span><input type="time" value="${hm(w.value)}" onchange="${ref}.setWhen(${i}, 'value', minuteOf(this.value) ?? 0)"></label>
        <div class="days">${DAY_KEYS.map((d, n) => `<label class="day"><input type="checkbox" ${w.days & (1 << n) ? 'checked' : ''} onchange="${ref}.setWhen(${i}, 'days', ${ref}.rule(${i}).when.days ^ ${1 << n})"><span>${t('day_' + d)}</span></label>`).join('')}</div>` : ''}`;
    const ifFields = `<label class="field"><span>${t('ruleIf')}</span>${kindSelect(CONDS, c ? c.kind : '', 'cond_', `${ref}.setIf(${i}, 'kind', this.value)`, true)}</label>
      ${c && ROLE_OF_KIND[c.kind] ? `<label class="field"><span>${t('ruleWhich')}</span>${this.slotSelect(ROLE_OF_KIND[c.kind] === 'button' ? 'input' : ROLE_OF_KIND[c.kind], c.slot, `${ref}.setIf(${i}, 'slot', +this.value)`)}</label>` : ''}
      ${c && VALUE_KINDS.includes(c.kind) ? valueInput(c.kind, c.value, `${ref}.setIf(${i}, 'value', Math.round(+this.value * 100))`) : ''}
      ${c && c.kind === 'time' ? `<label class="field"><span>${t('ruleFrom')}</span><input type="time" value="${hm(c.value)}" onchange="${ref}.setIf(${i}, 'value', minuteOf(this.value) ?? 0)"></label>
        <label class="field"><span>${t('ruleTo')}</span><input type="time" value="${hm(c.value2)}" onchange="${ref}.setIf(${i}, 'value2', minuteOf(this.value) ?? 0)"></label>` : ''}`;
    const steps = r.do.map((st, n) => `<div class="step">
        <label class="field"><span>${n ? t('ruleThenNext') : t('ruleThen')}</span>${kindSelect(STEP_KINDS, st.kind, 'act_', `${ref}.setStep(${i}, ${n}, 'kind', this.value)`)}</label>
        ${ROLE_OF_KIND[st.kind] ? `<label class="field"><span>${t('ruleWhich')}</span>${this.slotSelect('output', st.target, `${ref}.setStep(${i}, ${n}, 'target', +this.value)`)}</label>` : ''}
        ${['enable', 'disable', 'toggle_rule'].includes(st.kind) ? `<label class="field"><span>${t('ruleRule')}</span><select onchange="${ref}.setStep(${i}, ${n}, 'target', +this.value)">${this.rules.map(x => `<option value="${x.index}" ${x.index === st.target ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
        ${st.kind === 'wait' ? `<label class="field"><span>${t('seconds')}</span><input type="number" min="1" max="65535" value="${st.value}" onchange="${ref}.setStep(${i}, ${n}, 'value', Math.max(1, Math.min(65535, Math.round(+this.value || 1))))"></label>` : ''}
        ${st.kind === 'level' ? `<label class="field"><span>%</span><input type="number" aria-label="Brightness in percent" min="1" max="100" value="${Math.round(st.value / 2.54)}" onchange="${ref}.setStep(${i}, ${n}, 'value', Math.max(1, Math.min(254, Math.round(+this.value * 2.54))))"></label>` : ''}
        <button class="icon" onclick="${ref}.removeStep(${i}, ${n})" aria-label="${t('remove')}" ${r.do.length < 2 ? 'disabled' : ''}>${icon('close')}</button></div>`).join('');
    return `<div class="ed-item ${open ? 'open' : ''}">
      <div class="ed-item-head" onclick="if (!event.target.closest('details,button,label')) ${ref}.toggleRule(${i})">
        <span class="ico">${icon('sync')}</span>
        <div class="info"><b>${esc(r.name)}</b><div class="sub">${esc(this.ruleSummary(r))}</div></div>
        ${r.matter ? `<span class="chip">${t('ruleMatterChip')}</span>` : ''}
        <label class="switch" title="${t('ruleEnabled')}"><input type="checkbox" aria-label="${t('ruleEnabled')}" ${r.enabled ? 'checked' : ''} onchange="${ref}.setRuleField(${i}, 'enabled', this.checked)"></label>
        <details class="more"><summary aria-label="${t('more')}">${icon('dots')}</summary><div class="pop" style="bottom:auto;top:40px">
          ${this.runner ? `<button onclick="${ref}.runner(${i})">${t('ruleRun')}</button>` : ''}
          <button class="warn" onclick="${ref}.removeRule(${i})">${t('remove')}</button></div></details>
      </div>
      ${open ? `<div class="ed-item-body"><div class="ed-fields">
          <label class="field" style="grid-column:1/-1"><span>${t('name')}</span><input maxlength="23" value="${esc(r.name)}" oninput="${ref}.setRuleField(${i}, 'name', this.value, false)"></label>
          ${whenFields}</div>
        <div class="ed-fields" style="margin-top:8px">${ifFields}</div>
        <div class="steps">${steps}</div>
        ${r.do.length < RULE_STEPS ? `<button class="text" onclick="${ref}.addStep(${i})">${icon('plus')} ${t('addStep')}</button>` : ''}
        <label class="switch" style="margin-top:10px"><input type="checkbox" ${r.matter ? 'checked' : ''} onchange="${ref}.setRuleField(${i}, 'matter', this.checked)"><span class="sub">${t('ruleMatterHelp')}</span></label>
        ${['time'].includes(w.kind) || (c && c.kind === 'time') ? `<div class="sub" style="margin-top:6px">${this.clock ? (this.clock.set ? t('clockIs', this.clock.local) : t('clockNotSet')) : t('clockHelp')}</div>` : ''}
      </div>` : ''}
    </div>`;
  }

  // Who else uses a pin; IR codes of the same kind share their LED or receiver
  // I2C sensors and displays may share their SDA and SCL pins (one bus)
  isI2c(type) { const d = this.driver(type); return ['sht4x', 'scd4x', 'bh1750', 'bme280'].includes(type) || !!(d && d.i2c); }
  usedBy(pin, slot, type = this.row(slot)?.type) {
    const r = this.rows.find(x => x.slot !== slot && this.pinCount(x.type) > 0 && !(isIr(type) && x.type === type) &&
      !(this.isI2c(type) && this.isI2c(x.type)) &&
      (x.pin === pin || (this.pinCount(x.type) === 2 && x.pin2 === pin)));
    return r ? ((r.name || '').trim() || this.title(r.type)) : null;
  }
  pinKeys(r) { return ['pin', 'pin2'].slice(0, this.pinCount(r.type)); }
  pinRole(r, key) {
    if (this.isI2c(r.type)) return key === 'pin' ? 'SDA (data)' : 'SCL (clock)';
    if (['senseair_s8', 'pms5003'].includes(r.type)) return key === 'pin' ? 'TX (to sensor RX)' : 'RX (from sensor TX)';
    if (r.type === 'cover') return key === 'pin' ? 'Up (opens)' : 'Down (closes)';
    if (r.type === 'soil_moisture') return 'Analog input';
    if (this.pinCount(r.type) === 2) return key === 'pin' ? 'Pin 1' : 'Pin 2';
    const role = roleOf(r, this.driver(r.type));
    if (role === 'output') return 'Output';
    if (['input', 'button'].includes(role) || r.type === 'pulse_meter') return 'Input';
    return 'Pin';
  }
  pinTakenBy(r, key, pin) {
    if (this.pinCount(r.type) === 2) {
      const other = key === 'pin' ? 'pin2' : 'pin';
      if (pin === r[other]) return this.pinRole(r, other);
    }
    return this.usedBy(pin, r.slot, r.type);
  }
  pinIssue(r, key) {
    const pin = r[key];
    if (pin == null) return 'Choose a pin.';
    if (!this.pins.includes(pin)) return `GPIO ${pin} is unavailable on this board.`;
    const by = this.pinTakenBy(r, key, pin);
    return by ? `GPIO ${pin} is already used by ${by}.` : '';
  }
  checkPins() {
    if (this.mode !== 'visual') return;
    const conflicts = this.rows.filter(r => this.pinKeys(r).some(key => this.pinIssue(r, key)));
    if (!conflicts.length) return;
    conflicts.forEach(r => this.open.add(r.slot));
    this.render();
    this.host?.querySelector('.pin-field select[aria-invalid="true"]')?.focus();
    throw new Error('Check the highlighted pins before continuing.');
  }
  pinSummary(r) {
    return this.pinKeys(r).map(key => {
      const pin = r[key], role = this.pinRole(r, key);
      return [pin == null ? 'Choose a pin' : `GPIO ${pin}`, role === 'Pin' ? '' : role].filter(Boolean).join(' · ');
    }).join(' / ');
  }
  pinMap(rows) {
    const targets = rows.flatMap(r => this.pinKeys(r).map(key => ({r, key, id: `${r.slot}-${key}`})));
    const chosen = targets.find(x => x.id === this.pinTarget) || targets[0];
    if (!chosen) return '';
    const {r, key} = chosen;
    const field = `${this.id}-pinTarget`;
    return `<label class="field"><span>${t('connections')}</span>
      <select id="${field}" onchange="${this.ref}.pinTarget=this.value; ${this.ref}.render(); document.getElementById('${field}').focus()">
      ${targets.map(x => `<option value="${x.id}" ${x === chosen ? 'selected' : ''}>${esc(x.r.name || this.title(x.r.type))} · ${esc(this.pinRole(x.r, x.key))}</option>`).join('')}
      </select></label>
      <div class="pin-map">${this.pins.map(pin => {
        const used = this.pinTakenBy(r, key, pin);
        const id = `${field}-${pin}`;
        return `<button type="button" id="${id}" aria-pressed="${r[key] === pin}" ${used ? 'disabled' : ''}
          onclick="${this.ref}.set(${r.slot}, '${key}', ${pin}); document.getElementById('${id}').focus()">
          GPIO ${pin}${used ? `<small>${esc(used)}</small>` : ''}</button>`;
      }).join('')}</div>`;
  }
  pinOverview() {
    const assignments = this.rows.filter(r => this.pinCount(r.type) > 0);
    if (!assignments.length) return '';
    return `<details class="pin-overview" ${this.pinsOpen ? 'open' : ''} ontoggle="${this.ref}.pinsOpen = this.open">
      <summary>${t('pinMap')}</summary>
      <p class="sub">${t('pinHelp')}</p>
      ${assignments.some(r => r.type === 'hw_watchdog' && r.pin === 2) && assignments.some(r => r.type === 'senseair_s8') ?
        `<div class="one-wiring"><b>AirGradient ONE V9 · GPIO</b><span>S8 TX/RX · 1/0</span><span>PMS TX/RX · 21/20</span>
         <span>I²C SDA/SCL · 7/6</span><span>LED · 10</span><span>Watchdog · 2</span></div>` : ''}
      ${this.pinMap(assignments)}
      <ul>${assignments.map(r => `<li><strong>${esc((r.name || '').trim() || this.title(r.type))}</strong> · ${esc(this.pinSummary(r))}</li>`).join('')}</ul>
    </details>`;
  }
  freePin(slot, not) { return this.pins.find(p => p !== not && !this.usedBy(p, slot)); }
  row(slot) { return this.rows.find(r => r.slot === slot); }
  // " · at power-on as it was · off after 60 s · switches Lamp"
  optionsText(r) {
    const d = this.driver(r.type), parts = [];
    if (optOutput(r.type, d) && r.power && r.power !== 'off') parts.push(t('cardPower', t('power_' + r.power).toLowerCase()));
    if (optOutput(r.type, d) && r.off_after) parts.push(t('cardOffAfter', r.off_after));
    const target = r.controls !== null && r.controls !== undefined && optControl(r.type, d) ? this.row(r.controls) : null;
    if (target) parts.push(t('cardControls', target.name || this.title(target.type)));
    return parts.map(p => ' · ' + p).join('');
  }

  set(slot, key, value) {
    const r = this.row(slot);
    r[key] = value;
    if (key === 'type') {
      if (isBle(value)) r.pin = 0;
      else if (this.usedBy(r.pin, slot) || !this.pins.includes(r.pin) || r.pin === 0 && this.usedBy(0, slot)) r.pin = this.freePin(slot);
      if (this.pinCount(value) === 2 && (r.pin2 === r.pin || this.usedBy(r.pin2, slot) || !this.pins.includes(r.pin2))) r.pin2 = this.freePin(slot, r.pin);
      if (value === 'sht4x' || isIr(value) || isBle(value)) r.inverted = false;
      if (!optOutput(value, this.driver(value))) { r.power = 'off'; r.off_after = 0; }
      if (!optControl(value, this.driver(value))) r.controls = null;
    }
    this.changed();
  }
  setQuiet(slot, key, value) { this.row(slot)[key] = value; this.changed(false); }
  // The fields of an open connection, in sections: what it is, how it is wired,
  // its own settings and what it does by itself
  cardFields(r) {
    const ref = this.ref, d = this.driver(r.type);
    const behaviour = optOutput(r.type, d) || optControl(r.type, d);
    const settings = [d && d.number ? this.numberField(r, 'number') : '', r.type === 'oled' ? '' : d && d.number2 ? this.numberField(r, 'number2') : '']
      .filter(Boolean).join('');
    const wiring = isBle(r.type)
      ? `<label class="field"><span>${t('mac')}</span><input required data-check="mac:${r.slot}" value="${esc(r.mac)}" placeholder="${t('macHint')}" maxlength="17" spellcheck="false" oninput="${ref}.setQuiet(${r.slot}, 'mac', this.value)"></label>`
      : this.pinKeys(r).map(key => this.pinField(r, key)).join('');
    const inverted = !this.isI2c(r.type) && !['senseair_s8', 'pms5003', 'hw_watchdog'].includes(r.type) && !isIr(r.type) && this.pinCount(r.type) > 0;
    const help = this.help(r.type);
    return `<div class="ed-part"><div class="ed-fields">
        <label class="field"><span>${t('name')}</span><input maxlength="23" value="${esc(r.name)}" placeholder="${esc(this.title(r.type))}" oninput="${ref}.setQuiet(${r.slot}, 'name', this.value)"></label>
        <label class="field span2"><span>${t('type')}</span><select onchange="${ref}.set(${r.slot}, 'type', this.value)">
          ${[...new Set([...this.types(), r.type])].map(x => `<option value="${esc(x)}" ${x === r.type ? 'selected' : ''}>${esc(this.title(x))}</option>`).join('')}</select></label>
      </div>${help ? `<div class="sub" style="margin-top:6px">${esc(help)}</div>` : ''}</div>
      ${wiring || isIr(r.type) ? `<div class="ed-part"><h4>Wiring</h4><div class="ed-fields">${wiring}
        ${isIr(r.type) ? `<label class="field span2"><span>${t('irCode')}</span><input required data-check="code:${r.slot}" value="${esc(r.code)}" placeholder="${t('irCodeHint')}" maxlength="13" spellcheck="false" oninput="${ref}.setQuiet(${r.slot}, 'code', this.value)"></label>` : ''}</div>
        ${isIr(r.type) && this.irLast !== undefined ? (this.irLast ? `<div class="actions" style="margin-top:6px"><button class="text" onclick="${ref}.set(${r.slot}, 'code', '${esc(this.irLast)}')">${esc(t('useLastCode', this.irLast))}</button></div>`
          : `<div class="sub" style="margin-top:6px">${t('noLastCode')}</div>`) : ''}
        ${inverted ? `<label class="switch"><input type="checkbox" ${r.inverted ? 'checked' : ''} onchange="${ref}.set(${r.slot}, 'inverted', this.checked)"><span class="sub">${t('invertedHelp')}</span></label>` : ''}</div>` : ''}
      ${settings ? `<div class="ed-part"><h4>Settings</h4><div class="ed-fields">${settings}</div></div>` : ''}
      ${r.type === 'oled' ? this.displayFields(r) : ''}
      ${behaviour ? `<div class="ed-part"><h4>On its own</h4><div class="sub">${t('optionsHelp')}</div><div class="ed-fields">
        ${optOutput(r.type, d) ? `<label class="field"><span>${t('powerOn')}</span><select onchange="${ref}.set(${r.slot}, 'power', this.value)">
          ${['off', 'on', 'last', 'toggle'].map(m => `<option value="${m}" ${m === (r.power || 'off') ? 'selected' : ''}>${t('power_' + m)}</option>`).join('')}</select></label>
        <label class="field"><span>${t('offAfter')}</span><input type="number" min="0" max="65535" placeholder="never" value="${r.off_after || ''}" oninput="${ref}.setQuiet(${r.slot}, 'off_after', Math.max(0, Math.min(65535, Math.round(+this.value || 0))))"></label>` : ''}
        ${optControl(r.type, d) ? `<label class="field"><span>${t('controls')}</span><select onchange="${ref}.set(${r.slot}, 'controls', this.value === '' ? null : +this.value)">
          <option value="">${t('controlsNone')}</option>
          ${this.rows.filter(x => x.slot !== r.slot && (optOutput(x.type, this.driver(x.type)) || x.type === 'ir_send')).map(x => `<option value="${x.slot}" ${x.slot === r.controls ? 'selected' : ''}>${esc(x.name || this.title(x.type))}</option>`).join('')}</select></label>` : ''}
      </div></div>` : ''}`;
  }
  // A type's setting (number or number2) as the control it means (NUMBER_UI): a
  // choice, another connection, a value in a unit, or a plain number
  numberField(r, key) {
    const ref = this.ref, d = this.driver(r.type), ui = (NUMBER_UI[r.type] || {})[key] || {};
    const label = esc(ui.label || d[key]), value = r[key] || 0;
    if (ui.options) return `<label class="field"><span>${label}</span><select onchange="${ref}.set(${r.slot}, '${key}', +this.value)">
      ${ui.options.map(([v, text]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
    if (ui.connection) {
      const sources = this.rows.filter(x => x.slot !== r.slot && ui.connection.includes(x.type));
      return `<label class="field"><span>${label}</span><select onchange="${ref}.set(${r.slot}, '${key}', +this.value)">
        ${sources.length ? '' : '<option value="0">Add a temperature sensor first</option>'}
        ${sources.map(x => `<option value="${x.slot}" ${x.slot === value ? 'selected' : ''}>${esc(x.name || this.title(x.type))}</option>`).join('')}</select></label>`;
    }
    const scale = ui.scale || 1;
    return `<label class="field"><span>${label}${ui.unit ? ` (${esc(ui.unit)})` : ''}</span><input type="number" min="0" max="${65535 / scale}" step="${1 / scale}"
      ${ui.placeholder !== undefined ? `placeholder="${esc(ui.placeholder)}"` : ''} value="${value ? value / scale : ui.placeholder !== undefined ? '' : 0}"
      oninput="${ref}.setQuiet(${r.slot}, '${key}', Math.max(0, Math.min(65535, Math.round((+this.value || 0) * ${scale}))))"></label>`;
  }
  // The display: what it shows, as toggles in their order on the screen, and its
  // options; all in setting 2 (bit 0 upside down, 10 °F, the others the lines)
  displayFields(r) {
    const ref = this.ref, n = r.number2 || 0;
    const flip = bit => `${ref}.set(${r.slot}, 'number2', (${ref}.row(${r.slot}).number2 || 0) ^ ${1 << bit})`;
    const lines = DISPLAY_LINES.filter(([bit]) => n & (1 << bit));
    const selected = DISPLAY_LINES.filter(([bit]) => (lines.length ? n : 984) & (1 << bit));
    const example = {1:'12:34',2:'13-12-2026',3:'CO₂  678 ppm',12:'0.3  342',11:'PM1  4',4:'PM2.5  8',13:'AQI  32',
      5:'PM10  12',6:n & 1024 ? '70.2°F' : '21.2°C',7:'48%',8:'VOC 102',9:'NOx 3'};
    const rows = [];
    for (let i=0; i<selected.length; i++) {
      const bit = selected[i][0];
      const pair = (bit === 6 || bit === 8) && selected[i+1]?.[0] === bit+1;
      rows.push(example[bit] + (pair ? '  ' + example[selected[++i][0]] : ''));
    }
    const pages = Array.from({length:Math.ceil(rows.length/4)}, (_,i) => rows.slice(i*4,i*4+4));
    return `<div class="ed-part"><h4>${t('screenPreview')}</h4>
        <div class="oled-pages">${pages.map(page => `<div class="oled-preview" style="transform:rotate(${n&1?180:0}deg);font-size:${page.length<3?19:15}px">${page.map(row => `<div>${row}</div>`).join('')}</div>`).join('')}</div>
        <div class="sub">${t('screenHelp', pages.length)}</div>
        <div class="toggles">${DISPLAY_LINES.map(([bit, label]) => `<button type="button" class="${n & (1 << bit) ? 'on' : ''}" aria-pressed="${!!(n & (1 << bit))}" onclick="${flip(bit)}">${labelText(label)}</button>`).join('')}</div>
        <label class="switch"><input type="checkbox" ${n & 1 ? 'checked' : ''} onchange="${flip(0)}"><span class="sub">${t('screenFlip')}</span></label>
        <label class="switch"><input type="checkbox" ${n & (1 << 10) ? 'checked' : ''} onchange="${flip(10)}"><span class="sub">${t('screenF')}</span></label>
      </div>`;
  }
  // Groups: connections in one group are one device in Matter (Apple Home: one
  // accessory with its parts; Home Assistant: one device)
  async setGrouping(on) {
    if (!on && this.rows.some(r => r.group) && !await confirmAction('Turn off groups?', t('groupsOffConfirm'), 'Turn off groups')) { this.render(); return; }
    this.grouping = on;
    if (!on) this.rows.forEach(r => { r.group = ''; });
    this.changed();
  }
  newGroupName() {
    const names = groupNames(this.rows);
    for (let n = 1; ; n++) if (!names.includes(t('groupN', n))) return t('groupN', n);
  }
  moveTo(slot, group) {
    if (group === null) group = this.newGroupName();
    if (group && !groupNames(this.rows).includes(group) && groupNames(this.rows).length >= GROUPS_MAX) return;
    this.row(slot).group = group;
    this.changed();
  }
  renameGroup(from, to, field) {
    to = to.trim().replace(/["\\]/g, '').slice(0, 23);
    if (!to || to === from) { this.render(); return; }
    if (groupNames(this.rows).includes(to)) {
      const error = field.parentElement.querySelector('.group-error');
      error.textContent = t('groupExists', to);
      field.setAttribute('aria-invalid', 'true');
      return;
    }
    this.rows.forEach(r => { if (r.group === from) r.group = to; });
    this.changed();
  }
  dragOver(e, el) { e.preventDefault(); el.classList.add('over'); }
  drop(e, el, group) {
    e.preventDefault(); el.classList.remove('over');
    const slot = parseInt(e.dataTransfer.getData('text/plain'), 10);
    if (Number.isInteger(slot) && this.row(slot)) this.moveTo(slot, group);
  }
  // The connections of the section: by group when grouping, else all of them
  groupedCards() {
    const ref = this.ref, names = groupNames(this.rows), zone = (group, inner, extra = '') =>
      `<div class="ed-group" ${extra} ondragover="${ref}.dragOver(event, this)" ondragleave="this.classList.remove('over')" ondrop="${ref}.drop(event, this, ${group === null ? 'null' : `'${esc(group)}'`})">${inner}</div>`;
    const groups = names.map(g => zone(g, `<div class="ed-group-head"><span class="ico">${icon('group')}</span>
        <input value="${esc(g)}" maxlength="23" aria-label="${t('groupName')}" oninput="this.removeAttribute('aria-invalid'); this.parentElement.querySelector('.group-error').textContent = ''"
          onchange="${ref}.renameGroup('${esc(g)}', this.value, this)"><span class="group-error sub warnText" role="status"></span>
        <span class="sub">${t('groupHelpShort')}</span></div>
        ${this.rows.filter(r => r.group === g).map(r => this.card(r)).join('')}
        <div class="ed-drop">${t('dropHere')}</div>`)).join('');
    const loose = this.rows.filter(r => !r.group);
    return groups
      + zone('', `<div class="ed-group-head"><b style="font-weight:500;flex:1">${t('notGrouped')}</b></div>
          ${loose.map(r => this.card(r)).join('')}${loose.length ? '' : `<div class="ed-drop">${t('dropHere')}</div>`}`)
      + (names.length < GROUPS_MAX ? zone(null, `<div class="ed-drop">${icon('plus')}&nbsp;${t('dropNewGroup')}</div>`) : '');
  }
  setName(value) { this.name = value; this.changed(false); }
  setYaml(value) { this.yaml = value; this.changed(false); }
  toggle(slot) { this.open.has(slot) ? this.open.delete(slot) : this.open.add(slot); this.render(); }

  add(type) {
    const slot = [0, 1, 2, 3, 4, 5, 6, 7].find(s => !this.row(s));
    if (slot === undefined) return;
    const pin = this.freePin(slot);
    const r = {slot, type, pin, pin2: 0, inverted: false, name: '', code: '', mac: '', number: 0, number2: 0, ...ROW_OPTIONS};
    this.rows.push(r);
    // A second IR code of the same kind starts on the first one's LED or receiver
    const same = isIr(type) && this.rows.find(x => x.slot !== slot && x.type === type);
    if (same) r.pin = same.pin;
    if (isBle(type)) r.pin = 0;
    if (type === 'sht4x' || this.pinCount(type) === 2) r.pin2 = this.freePin(slot, pin);
    if (this.pinCount(type) === 0) r.pin = 0;
    this.rows.sort((a, b) => a.slot - b.slot);
    this.picking = false; this.open.add(slot);
    this.changed();
  }
  duplicate(slot) {
    const from = this.row(slot), to = [0, 1, 2, 3, 4, 5, 6, 7].find(s => !this.row(s));
    if (to === undefined) return;
    const r = {...from, slot: to, name: `${from.name || this.title(from.type)} 2`, pin: undefined, pin2: 0};
    this.rows.push(r);
    r.pin = this.freePin(to);
    if (this.pinCount(r.type) === 2) r.pin2 = this.freePin(to, r.pin);
    this.rows.sort((a, b) => a.slot - b.slot);
    this.open.add(to);
    this.changed();
  }
  remove(slot) {
    this.rows = this.rows.filter(r => r.slot !== slot);
    for (const r of this.rows) if (r.controls === slot) r.controls = null;  // nothing left to switch
    this.open.delete(slot);
    this.changed();
  }

  // One card in YAML, like "Edit in YAML" on a Home Assistant trigger
  connectionYaml(row) {
    const lines = specYaml('x', [row], [], this.drivers).split('\n');
    return lines.slice(lines.indexOf('connections:') + 1).map(l => l.slice(2)).join('\n').trim() + '\n';
  }
  editCardYaml(slot) {
    this.cardYaml[slot] = this.connectionYaml(this.row(slot));
    this.open.add(slot);
    this.render();
  }
  async doneCardYaml(slot) {
    const text = `device:\n  name: x\nconnections:\n${this.cardYaml[slot].split('\n').map(l => '  ' + l).join('\n')}\n`;
    try {
      const s = await parseSpec(text);
      if (s.rows.length !== 1) throw new Error(t('oneConnection'));
      const r = {...s.rows[0], slot, number: s.rows[0].number || 0};
      const issue = this.pinKeys(r).map(key => this.pinIssue(r, key)).find(Boolean);
      if (issue) throw new Error(issue);
      this.rows = this.rows.map(x => x.slot === slot ? r : x);
      delete this.cardYaml[slot]; this.error = '';
      this.changed();
    } catch (e) { this.error = t('yamlError', e.message); this.render(); }
  }

  liveText(r) {
    const l = this.live && this.live[r.slot];
    if (!l || l.type !== r.type || (!isBle(r.type) && l.pin !== r.pin)) return '';
    if (l.sensor_state === 'error') return t('sensorFault');
    if (l.sensor_state === 'learning') return t('sensorLearn');
    if (r.type === 'contact') return l.active ? t('liveClosed') : t('liveOpen');
    if (r.type === 'motion') return l.active ? t('liveMotion') : t('liveNoMotion');
    if (r.type === 'button') return l.active ? t('livePressed') : t('liveReleased');
    if (r.type === 'scd4x') return l.co2_ppm === undefined ? t('liveWaiting') : `${l.co2_ppm} ppm`;
    if (r.type === 'pulse_meter') return l.energy_mwh === undefined ? t('liveWaiting')
      : [l.power_mw === undefined ? '' : `${(l.power_mw / 1000).toFixed(1)} W`,
         `${(l.energy_mwh / 1e6).toFixed(3)} kWh`].filter(Boolean).join(' · ');
    if (r.type === 'sht4x' || r.type === 'ble_sensor') return l.temperature === undefined ? t('liveWaiting') : `${l.temperature.toFixed(1)} °C · ${l.humidity.toFixed(0)} %`;
    if (r.type === 'ble_presence') return l.active ? t('liveHere') : t('liveAway');
    if (r.type === 'ir_receive' || r.type === 'ir_send') return '';
    const extra = extraLiveText(r.type, l);
    if (extra !== null) return extra;
    return l.on ? t('liveOn') : t('liveOff');
  }

  pinField(r, key) {
    const id = `${this.id}-${r.slot}-${key}`;
    const issue = this.pinIssue(r, key), value = r[key], role = this.pinRole(r, key);
    const label = ['Input', 'Output'].includes(role) ? `${role} pin` : role;
    return `<div class="pin-field"><label class="field" for="${id}"><span id="${id}-label">${esc(label)}</span>
      <select id="${id}" aria-labelledby="${id}-label" ${issue ? `aria-invalid="true" aria-describedby="${id}-error"` : ''}
        onchange="${this.ref}.set(${r.slot}, '${key}', +this.value); document.getElementById('${id}').focus({preventScroll:true})">
        ${this.pins.includes(value) ? '' : `<option selected disabled>${value == null ? 'Choose a pin' : `GPIO ${esc(value)} · unavailable`}</option>`}
        ${this.pins.map(pin => {
          const by = this.pinTakenBy(r, key, pin);
          return `<option value="${pin}" ${pin === value ? 'selected' : ''} ${by && pin !== value ? 'disabled' : ''}>GPIO ${pin}${by && pin !== value ? ` · Used by ${esc(by)}` : ''}</option>`;
        }).join('')}
      </select></label>${issue ? `<span id="${id}-error" class="pin-error">${esc(issue)}</span>` : ''}</div>`;
  }

  card(r) {
    const open = this.open.has(r.slot), live = this.liveText(r), ref = this.ref;
    const pins = this.pinSummary(r) || (isBle(r.type) ? 'Bluetooth' : '');
    const pinIssue = this.pinKeys(r).some(key => this.pinIssue(r, key));
    const l = this.live && this.live[r.slot];
    const canTest = this.tester && (isOutputType(r.type) || r.type === 'ir_send') && l && l.type === r.type && l.pin === r.pin;
    const body = this.cardYaml[r.slot] !== undefined
      ? `${yamlEditor(this.cardYaml[r.slot], `${ref}.cardYaml[${r.slot}] = this.value`, '130px', this.connectionYaml(r))}
         <div class="actions end"><button class="plain" onclick="delete ${ref}.cardYaml[${r.slot}]; ${ref}.render()">${t('cancel')}</button>
           <button class="pri" onclick="${ref}.doneCardYaml(${r.slot})">${t('done')}</button></div>`
      : this.cardFields(r);
    const names = groupNames(this.rows);
    const moves = !this.grouping ? '' : names.filter(g => g !== r.group).map(g => `<button onclick="${ref}.moveTo(${r.slot}, '${esc(g)}')">${esc(t('moveTo', g))}</button>`).join('')
      + (names.length < GROUPS_MAX ? `<button onclick="${ref}.moveTo(${r.slot}, null)">${t('moveToNew')}</button>` : '')
      + (r.group ? `<button onclick="${ref}.moveTo(${r.slot}, '')">${t('moveOut')}</button>` : '');
    return `<div class="ed-item ${open ? 'open' : ''}" ${this.grouping ? `draggable="true" ondragstart="event.dataTransfer.setData('text/plain', '${r.slot}'); event.dataTransfer.effectAllowed = 'move'"` : ''}>
      <div class="ed-item-head" onclick="if (!event.target.closest('details,button')) ${ref}.toggle(${r.slot})">
        <span class="ico">${typeIcon(r.type, this.driver(r.type))}</span>
        <div class="info"><b>${esc(r.name || this.title(r.type))}</b><div class="sub">${esc(this.title(r.type))}${pins ? ' · ' + esc(pins) : ''}${isIr(r.type) && r.code ? ' · ' + esc(r.code) : ''}${r.inverted ? ' · ' + t('invertedShort') : ''}${esc(this.optionsText(r))}</div>${pinIssue && !open ? '<span class="pin-error">Check pin assignment</span>' : ''}</div>
        ${live ? `<span class="chip">${esc(live)}</span>` : ''}
        ${canTest ? (r.type === 'ir_send' ? `<button class="plain" onclick="${ref}.tester(${r.slot}, true)">${t('liveSend')}</button>`
          : `<button class="plain" onclick="${ref}.tester(${r.slot}, ${!l.on})">${l.on ? t('liveTurnOff') : t('liveTurnOn')}</button>`) : ''}
        <details class="more"><summary aria-label="${t('more')}">${icon('dots')}</summary><div class="pop" style="bottom:auto;top:40px">
          ${moves}
          <button onclick="${ref}.duplicate(${r.slot})" ${this.rows.length >= 8 ? 'disabled' : ''}>${t('duplicate')}</button>
          <button onclick="${ref}.editCardYaml(${r.slot})">${t('editInYaml')}</button>
          <button class="warn" onclick="${ref}.remove(${r.slot})">${t('remove')}</button></div></details>
        <span class="chev"></span>
      </div>
      ${open ? `<div class="ed-item-body">${body}</div>` : ''}
    </div>`;
  }

  render() {
    if (!this.host) return;
    const ref = this.ref;
    const need = needs(rowsNeed(this.rows), null);
    const head = `<div class="ed-head">${need.length ? `<span class="sub">${t('needsLabel')}</span>${needChips(need).replace('class="needs"', 'class="needs" style="margin:0"')}` : ''}<span class="grow"></span><div class="seg" style="margin:0">
        <button class="${this.mode === 'visual' ? 'on' : ''}" onclick="${ref}.setMode('visual')">${t('visualEditor')}</button>
        <button class="${this.mode === 'yaml' ? 'on' : ''}" onclick="${ref}.setMode('yaml')">YAML</button></div></div>`;
    const error = this.error ? `<div class="error" role="alert">${esc(this.error)}</div>` : '';
    if (this.mode === 'yaml') {
      this.host.innerHTML = `${head}${yamlEditor(this.yaml, `${ref}.setYaml(this.value)`, '', this.originalYaml)}
        <div class="sub">${t('yamlHelp')}</div>${error}`;
      return;
    }
    const nameField = `<div class="ed-item"><div class="ed-item-head" style="cursor:default"><span class="ico">${appIcon(this.specDevice?.app)}</span>
      <label class="field" style="flex:1"><span>${t('deviceName')}</span><input maxlength="32" value="${esc(this.name)}" placeholder="${esc(t('deviceNameExample'))}" oninput="${ref}.setName(this.value)"></label></div></div>`;
    if (this.specDevice?.app === 'octo_bridge') {
      this.host.innerHTML = `${head}${nameField}${octoConfigFields(this.specDevice, ref)}${error}`;
      return;
    }
    const full = this.rows.length >= 8;
    const section = content => this.id === 'spec' && content ? `<div class="spec-editor-section">${content}</div>` : content;
    this.host.innerHTML = `${head}${nameField}
      ${section(this.components.length ? `<div class="ed-section"><h3>${t('components')}</h3></div>
        <div class="sub" style="margin:-4px 2px 6px">${t('componentsHelp')}</div>
        ${this.components.map(c => `<div class="row"><div class="label mono">${esc(c.source)}</div></div>`).join('')}` : '')}
      ${section(`<div class="ed-section"><h3>${t('connections')}</h3><span class="sub">${t('ofEight', this.rows.length)}</span><span class="grow"></span>
        ${this.rows.length > 1 || this.grouping ? `<label class="switch" title="${esc(t('groupsHelp'))}"><input type="checkbox" ${this.grouping ? 'checked' : ''} onchange="${ref}.setGrouping(this.checked)"><span class="sub">${t('groups')}</span></label>` : ''}</div>
      ${this.grouping ? `<div class="sub" style="margin:-4px 2px 8px">${t('groupsHelp')}</div>` : ''}
      ${this.pinOverview()}
      ${!this.rows.length ? `<div class="sub" style="margin:4px 2px 8px">${t('nothingConnected')}</div>`
        : this.grouping ? this.groupedCards() : this.rows.map(r => this.card(r)).join('')}
      ${this.picking ? `<div class="ed-item open"><div class="ed-item-head" style="cursor:default"><b style="flex:1;font-weight:500">${t('addConnection')}</b>
          <button class="icon" onclick="${ref}.picking = false; ${ref}.render()" aria-label="${t('close')}">${icon('close')}</button></div>
          <div class="ed-item-body"><div class="choices" style="margin:0">${this.types().map(x => { const no = this.noBluetooth() && isBle(x); return `<button class="choice" onclick="${ref}.add('${x}')" ${no ? 'disabled' : ''}><span class="ico">${typeIcon(x, this.driver(x))}</span><span><b>${esc(this.title(x))}</b><span class="sub">${no ? `<span class="warnText">${esc(t('notOnBoard', BOARDS[this.board].name))}</span>` : esc(this.help(x))}</span></span></button>`; }).join('')}</div></div></div>`
        : `<button class="ed-add" onclick="${ref}.picking = true; ${ref}.render()" ${full ? 'disabled' : ''}>${icon('plus')} ${full ? t('allUsed') : t('addConnection')}</button>`}`)}
      ${section(this.bleSection())}
      ${section(this.rulesSupported ? `<div class="ed-section"><h3>${t('rules')}</h3><span class="sub">${t('ofTwelve', this.rules.length)}</span></div>
        <div class="sub" style="margin:-4px 2px 6px">${t('rulesHelp')}</div>
        ${[...this.rules].sort((a, b) => a.index - b.index).map(r => this.ruleCard(r)).join('')}
        <button class="ed-add" onclick="${ref}.addRule()" ${this.rules.length >= RULES_MAX ? 'disabled' : ''}>${icon('plus')} ${t('addRule')}</button>`
        : `<div class="sub" style="margin:12px 2px">${t('rulesNeedUpdate')}</div>`)}
      ${error}`;
    this.markInvalid();
  }
}
