#!/usr/bin/env node
/**
 * Each build guard must actually refuse. A guard that never fires passes every build and
 * protects nothing, so every case below mutates a clean build and expects a throw, and the
 * negative control proves a clean build is NOT refused (a guard that rejects everything
 * is just as useless).
 *
 *   node v2/scripts/test-guards.js
 */

const assert = require('assert');
const { buildAll, guard, CONFIG } = require('./build-workflows');

let failures = 0;
const clone = (x) => JSON.parse(JSON.stringify(x));
function check(name, fn) {
  try { fn(); console.log('  ok   ' + name); } catch (e) { failures++; console.log('  FAIL ' + name + ': ' + e.message); }
}
function refuses(name, mutate, pattern, cfg = CONFIG.runtime) {
  check(name, () => {
    const wfs = clone(buildAll());
    mutate(wfs);
    assert.throws(() => guard(wfs, cfg), pattern);
  });
}
// A Code node to mutate: the first real one, or a valid one added to main.
const anyCode = (wfs) => {
  let n = Object.values(wfs).flatMap((w) => w.nodes).find((x) => x.type === 'n8n-nodes-base.code');
  if (!n) {
    n = { name: 'Probe', type: 'n8n-nodes-base.code', typeVersion: 2, position: [0, 0], parameters: { jsCode: '// Why Code: probe\nreturn [];' } };
    wfs.main.nodes.push(n);
  }
  return n;
};

check('clean build passes every guard (negative control)', () => guard(buildAll(), CONFIG.runtime));

refuses('credentials block', (w) => { w.main.nodes[0].credentials = { x: { id: '1', name: 'x' } }; }, /credentials block/);
refuses('cross-node .item reference', (w) => { anyCode(w).parameters.jsCode += "\nconst x = $('Config').item.json;"; }, /\.item reference/);
refuses('retryOnFail on Video · Start Job', (w) => {
  w.main.nodes.push({ name: 'Video · Start Job', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [0, 0], parameters: {}, retryOnFail: true });
}, /retryOnFail/);
refuses('Code node without "// Why Code:"', (w) => { anyCode(w).parameters.jsCode = 'return [];'; }, /Why Code/);
refuses('connection to a missing node', (w) => { w.main.connections.Config = { main: [[{ node: 'Nope', type: 'main', index: 0 }]] }; }, /unknown node/);
refuses('privacy other than private', () => {}, /private/, { ...CONFIG.runtime, privacy_status: 'public' });
refuses('empty TTS attribution', () => {}, /attribution/, { ...CONFIG.runtime, tts_attribution_text: '  ' });

if (failures) { console.log(failures + ' guard test(s) failed'); process.exit(1); }
console.log('all guard tests passed');
