const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ctx = vm.createContext({language:'nl', t:key=>key, date:()=>'', ago:()=>'5 min',
  esc:value=>String(value).replaceAll('<','&lt;')});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../ha-addon/matter_builder/www/dashboard.js'), 'utf8'), ctx);
const office = {ok:true, uptime:300, io:{slots:[
  {type:'senseair_s8', co2_ppm:678}, {type:'sht4x',temperature:22, humidity:44, age_s:100},
  {type:'sgp41', sensor_state:'learning'}, {type:'pms5003', pm25:7, corrected:true, pm25_raw:11}
]}};
const html = ctx.telemetry(office);
for (const label of ['678','sensorFault','sensorLearn','EPA','RAW']) assert.ok(html.includes(label));
assert.doesNotMatch(html,/22|44/);
for (const state of [{stale:true},{partial:true},{ok:false}]) assert.doesNotMatch(ctx.telemetry({...office,...state}), /678/);
assert.match(ctx.spark([700,650,null,600,590],'CO₂'), /M.*L.*M.*L/);
assert.doesNotMatch(ctx.spark([600,600],'CO₂'), /NaN/);
assert.equal(ctx.spark([null,null],''),'');
assert.doesNotMatch(ctx.telemetry({ok:true,bed_links:[{state:'<img>',name:'<script>'}]}), /<img>|<script>/);
const history = ctx.diagnosticRows([{t:1,ok:true,metrics:{'bed0.drops':2}}, {t:2,ok:true,metrics:{'bed0.drops':3}}]);
assert.match(history,/bed0.drops \+1/);
console.log('Dashboard checks passed');
