const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const dir = path.join(__dirname, '../../ha-addon/matter_builder/www');
const scripts = ['en.js', 'nl.js'].map(file => fs.readFileSync(path.join(dir, file), 'utf8'));
const [en, nl] = vm.runInNewContext(scripts.join('\n') + '\n[TEXT, NL]');
function check(reference, translated, path = '') {
  assert.deepEqual(Object.keys(translated).sort(), Object.keys(reference).sort(), path);
  for (const [key, value] of Object.entries(translated)) {
    const name = path + key;
    assert.equal(typeof value, typeof reference[key], name);
    if (typeof value === 'function') assert.equal(value.length, reference[key].length, name);
    if (typeof value === 'object') check(reference[key], value, name + '.');
  }
}
check(en, nl);
console.log(Object.keys(nl).length, 'Dutch keys checked');
