// Exercise the browser-side polling lifecycle and release summaries without a board.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../ha-addon/matter_builder/www/workflows.js'), 'utf8');

async function test() {
  const elements = {'#liveMode': {closest: () => null}, '#liveStatus': {}};
  const calls = [];
  const ctx = vm.createContext({
    $: selector => elements[selector], t: key => key, document: {hidden: false},
    openId: 'desk', statuses: {}, devEditor: {setLive: v => calls.push(v)},
    renderDevicePanel: () => calls.push('render'), setTimeout: () => 1, clearTimeout() {},
    state: {builds: [{file: 'own.bin'}], releases: [
      {source: 'owner/module', file: 'a.bin'}, {source: 'owner/module', file: 'own.bin'}]},
    api: async () => ({'owner/module': 'New sensor'})
  });
  vm.runInContext(source, ctx);
  assert.equal(await ctx.releaseChanges(['own.bin']), 'own.bin · localBuild');
  assert.equal(await ctx.releaseChanges(['a.bin', 'a.bin']), 'owner/module\nNew sensor');
  ctx.api = async () => { throw new Error('offline'); };
  assert.equal(await ctx.releaseChanges(['a.bin']), 'owner/module\nnoNotes');

  let finish;
  ctx.api = () => new Promise(resolve => { finish = resolve; });
  ctx.startLive('desk');
  ctx.stopLive();
  finish({ok: true, io: {}});
  await new Promise(setImmediate);
  assert.deepEqual(calls, []);
  ctx.startLive('desk');
  finish({ok: true, io: {}});
  await new Promise(setImmediate);
  assert.deepEqual(calls, ['render']);
  ctx.startLive('desk');
  finish({ok: true, stale: true, io: {}});
  await new Promise(setImmediate);
  assert.deepEqual(calls, ['render', null]);
  assert.equal(elements['#liveMode'].checked, false);
  assert.equal(elements['#liveStatus'].textContent, 'notReachable');
  console.log('Live polling and release notes passed');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
