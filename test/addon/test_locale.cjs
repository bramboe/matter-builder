const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const dir = path.join(__dirname, '../../ha-addon/matter_builder/www');
const scripts = ['en.js', 'nl.js'].map(file => fs.readFileSync(path.join(dir, file), 'utf8'));
const [en, nl] = vm.runInNewContext(scripts.join('\n') + '\n[TEXT, NL]');
for (const [key, value] of Object.entries(nl)) {
  assert.equal(typeof value, typeof en[key], key);
  if (typeof value === 'function') assert.equal(value.length, en[key].length, key);
}
console.log(Object.keys(nl).length, 'Dutch keys checked');
