const units = {co2_ppm:'CO₂|ppm', pm25:'PM2.5|µg/m³', pm25_raw:'PM2.5 · RAW|µg/m³', pm1:'PM1|µg/m³', pm10:'PM10|µg/m³',
  pm03_count:'≥ 0.3 µm|/0.1 L', temperature:'T|°C', humidity:'RH|%', voc:'VOC|index', nox:'NOx|index', rssi:'RSSI|dBm',
  drops:'BLE ↓|', pin_rejects:'PIN ×|', heap:'RAM|B', heap_block:'RAM ▭|B', heap_min:'RAM min|B', signal:'RSSI|dBm', rtt:'RTT|ms'};
function spark(values, label) {
  const valid = values.filter(Number.isFinite);
  if (valid.length < 2) return '';
  const low = Math.min(...valid), high = Math.max(...valid);
  const path = values.map((n,i) => Number.isFinite(n) ?
    (Number.isFinite(values[i-1]) ? 'L' : 'M') + (i*144/(values.length-1)).toFixed(1) + ' ' +
    (high === low ? 15 : 28-(n-low)*26/(high-low)).toFixed(1) : '').join('');
  return `<svg class="trend" viewBox="0 0 144 30" role="img" aria-label="${esc(label)} · ${low} – ${high}"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
}
function bedStats(b) {
  return [b.state, b.rssi < 0 && b.rssi + ' dBm', b.link_s > 0 && t('linkTime') + ' ' + b.link_s + ' s',
    b.ack_s >= 0 && 'ACK ' + b.ack_s + ' s', Number.isInteger(b.drops) && t('disconnects') + ' ' + b.drops,
    b.last_reason > 0 && '0x' + b.last_reason.toString(16), b.pin_rejects > 0 && 'PIN × ' + b.pin_rejects].filter(Boolean).map(esc).join(' · ');
}
function telemetry(s) {
  if (s?.stale && s.last_seen) return `<div class="sub">${t('lastRead')} ${esc(date(s.last_seen))}</div>`;
  if (!s?.ok || s.partial || s.stale) return '';
  const readings = [];
  for (const slot of s.io?.slots || []) {
    const name = esc(slot.name || slot.type);
    const air = ['sht4x','scd4x','senseair_s8','pms5003','sgp41'].includes(slot.type);
    if (slot.sensor_state === 'error' || (air && slot.age_s > 90)) {
      readings.push(`<span class="chip warn">${name} · ${t('sensorFault')}</span>`); continue;
    }
    const before = readings.length;
    for (const key of Object.keys(units)) {
      const n = slot[key];
      if (!Number.isFinite(n) || key === 'humidity' && n > 100 || key === 'pm25_raw' && !slot.corrected ||
          ['voc','nox'].includes(key) && n <= 0) continue;
      const [label,unit] = units[key].split('|');
      readings.push(`<span title="${name}"><small>${label}${key === 'pm25' && slot.corrected ? ' EPA' : ''}</small>
        <b>${n.toLocaleString(language,{maximumFractionDigits:1})}</b> ${unit}</span>`);
    }
    if (air && before === readings.length) readings.push(`<span>${name} · ${t(slot.type === 'sgp41' ? 'sensorLearn' : 'noReading')}</span>`);
  }
  const meta = [Number.isFinite(s.uptime) && t('upTime') + ' ' + ago(Date.now()/1000-s.uptime),
    Number.isFinite(s.signal) && s.signal + ' dBm', s.last_seen && t('lastRead') + ' ' + date(s.last_seen)].filter(Boolean);
  return `<div class="readings">${readings.join('')}</div>
    ${(s.bed_links || []).map(b => `<div><b>${esc(b.name)}</b> · ${bedStats(b)}</div>`).join('')}
    ${spark(s.trend || [], 'CO₂ · ' + t('last24'))}
    <div class="sub device-time">${esc(meta.join(' · '))}</div>`;
}
function diagnosticRows(samples) {
  const keys = new Set(['heap','heap_min','heap_block','signal','rtt']);
  const events = [];
  samples.forEach((s,i) => {
    const prev = samples[i-1];
    const event = text => events.push(esc(date(s.t) + ' · ' + text));
    if (prev && s.ok !== prev.ok) event(t(s.ok ? 'online' : 'offline'));
    if (prev && Number.isFinite(s.uptime) && Number.isFinite(prev.uptime) && s.uptime < prev.uptime) event(s.reset || t('restartedDevice'));
    for (const [k,v] of Object.entries(s.metrics || {})) {
      const old = prev?.metrics?.[k];
      if (k.endsWith('.state') && old !== v) event(k.split('.')[0] + ' · ' + t(v === 'learning' ? 'sensorLearn' : 'sensorFault'));
      if (/\.(drops|pin_rejects)$/.test(k) && v > old) event(k + ' +' + (v-old));
      if (units[k.split('.')[1]]) keys.add(k);
    }
  });
  const trends = [...keys].map(k => {
    const metric = k.split('.').pop();
    const [label,unit] = units[metric].split('|');
    const data = samples.map(s => k.includes('.') ? s.metrics?.[k] : s[k]);
    const good = data.filter(Number.isFinite);
    if (!good.length) return '';
    const low = Math.min(...good), high = Math.max(...good);
    return `<div class="row"><div class="label">${k.includes('.') ? esc(k.split('.')[0])+' · ' : ''}${esc(label)}
      <div class="sub">${low} – ${high} ${unit}</div></div>${spark(data,label)}</div>`;
  }).join('');
  return trends + (events.length ? `<h3>${t('recentIssues')}</h3><div class="sub">${events.reverse().slice(0,20).join('<br>')}</div>` : '');
}
let compactCards = false;
try { compactCards = localStorage.getItem('mb.compact') === '1'; } catch {}
function toggleCards() {
  compactCards = !compactCards;
  try { localStorage.setItem('mb.compact', compactCards ? '1' : '0'); } catch {}
  renderDevices();
}

async function loadAirProfile(device) {
  const box = $('#airProfile');
  if (device.io?.slots?.[4]?.type !== 'hw_watchdog' || device.io.slots[0]?.type !== 'senseair_s8') return;
  let values;
  try { values = JSON.parse(await proxyCommand(device.id, 'air')); } catch { return; }
  if (managed !== device || !Array.isArray(values) || values.length !== 7 || !values.every(Number.isInteger)) return;
  const fields = [['airTemp',-10,10], ['airRh',-20,20], ['airFrom',0,23], ['airTo',0,23],
    ['airLed'], ['airLimit',1,10000], ['airPower',1,100]];
  box.innerHTML = `<details class="device-settings-card"><summary>AirGradient ONE · ${t('airTitle')}</summary>
    <p class="sub">${t('airHelp')}</p><form class="air-form">${fields.map(([key,min,max],i) =>
    `<label class="field"><span>${t(key)}</span>${i === 4 ?
      `<select name="p4">${[t('airManual'),'CO₂ (ppm)','PM2.5 (µg/m³)'].map((name,k) =>
        `<option value="${k}" ${k===values[i]?'selected':''}>${name}</option>`).join('')}</select>` :
      `<input required type="number" name="p${i}" min="${min}" max="${max}" step="${i<2?0.1:1}" value="${values[i]/(i<2?10:1)}">`}</label>`).join('')}
    <button class="pri" type="submit">${t('applyDevice')}</button><output role="status"></output></form></details>`;
  const form = box.querySelector('form');
  form.onsubmit = async e => {
    e.preventDefault();
    if (managed !== device) return;
    const args = fields.map((_,i) => Math.round(Number(form.elements['p'+i].value)*(i<2?10:1)));
    const button = form.querySelector('button'), result = form.querySelector('output');
    button.disabled = true;
    result.textContent = t('saving');
    try {
      const reply = (await proxyCommand(device.id, 'air '+args.join(' '))).trim();
      result.textContent = reply === 'ok' ? t('saved') : reply;
    } catch (error) { result.textContent = error.message; }
    finally { button.disabled = false; }
  };
}
