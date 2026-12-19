#!/usr/bin/env node
/**
 * Live test (PLAN Task 15 step 1): Pick Topic -> Research -> Analysis -> Build Script, each run
 * on its own. SPENDS OpenRouter cents and writes to the yt_autopilot database. Ask first.
 *
 *   node v2/scripts/test-subworkflow.js                  # all four, outputs in v2/test-runs/<stamp>/
 *   node v2/scripts/test-subworkflow.js --resume <dir>   # skip steps whose <key>.json already exists
 *   ... --video                                         # then Produce Video (SPENDS ElevenLabs credits)
 *   ... --video --edge                                  # Produce Video with the free voice, no Scribe
 *   ... --version N                                     # worker job version (a finished job id is returned as is)
 *
 * Sub-workflows start with an Execute Workflow trigger, which neither n8n_test_workflow nor the
 * public API can fire. So each one is copied as "TEMP test · <name>": the trigger is replaced by
 * a Webhook plus a Code node named "Start" that re-emits the request body, so every
 * $('Start').first() reference inside the copy still resolves. The copy has no errorWorkflow (a
 * failed test must not send the "Production stopped" email). The live sub-workflows are never
 * modified or activated. Copies are deactivated afterwards but NOT deleted: deleting a workflow
 * deletes its executions, which are the post-mortem. Their ids go into the run folder.
 *
 * Inputs mirror YT · Autopilot's Execute Workflow nodes exactly (build-workflows.js buildMain).
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { ROOT, DEPLOYED, n8nConfig, api, readJson } = require('./lib');

const SETTINGS_KEYS = ['executionOrder', 'executionTimeout', 'timezone', 'saveDataErrorExecution',
  'saveDataSuccessExecution', 'saveManualExecutions', 'saveExecutionProgress'];

// fetch() gives up on response headers after 300 s; an LLM chain can take longer.
function post(url, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('no response after ' + timeoutMs / 1000 + ' s')));
    req.on('error', reject);
    req.end(data);
  });
}

function webhookCopy(live, hookPath) {
  const start = live.nodes.find((n) => n.type === 'n8n-nodes-base.executeWorkflowTrigger');
  if (!start || start.name !== 'Start') throw new Error(live.name + ': no Execute Workflow trigger named Start');
  const [x, y] = start.position;
  const nodes = live.nodes.filter((n) => n !== start).concat([
    {
      id: crypto.randomUUID(), name: 'Test Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2.1,
      position: [x - 220, y], webhookId: crypto.randomUUID(),
      parameters: { httpMethod: 'POST', path: hookPath, responseMode: 'lastNode', responseData: 'firstEntryJson', options: {} },
    },
    {
      id: crypto.randomUUID(), name: 'Start', type: 'n8n-nodes-base.code', typeVersion: 2, position: [x, y],
      parameters: { jsCode: '// Why Code: test harness only -- re-emits the webhook body as the trigger item.\nreturn [{ json: $json.body }];' },
    },
  ]);
  const settings = {};
  for (const k of SETTINGS_KEYS) if (live.settings && live.settings[k] !== undefined) settings[k] = live.settings[k];
  return {
    name: 'TEMP test · ' + live.name,
    nodes,
    connections: { ...live.connections, 'Test Webhook': { main: [[{ node: 'Start', type: 'main', index: 0 }]] } },
    settings,
  };
}

async function runStep(C, key, liveId, input, outDir, made) {
  const live = await api(C, 'GET', '/api/v1/workflows/' + liveId);
  const hookPath = 'yt-test-' + key + '-' + crypto.randomBytes(4).toString('hex');
  const copy = await api(C, 'POST', '/api/v1/workflows', webhookCopy(live, hookPath));
  made.push({ key, id: copy.id, name: copy.name });
  fs.writeFileSync(path.join(outDir, 'temp-workflows.json'), JSON.stringify(made, null, 2));
  await api(C, 'POST', '/api/v1/workflows/' + copy.id + '/activate');
  const t0 = Date.now();
  try {
    const res = await post(C.url + '/webhook/' + hookPath, input, 900000);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    let out;
    try { out = JSON.parse(res.text); } catch (e) { out = { raw: res.text }; }
    fs.writeFileSync(path.join(outDir, key + '.json'), JSON.stringify(out, null, 2));
    console.log(key.padEnd(9) + ' HTTP ' + res.status + '  ' + secs + ' s  ok=' + out.ok + '  copy ' + copy.id);
    if (res.status !== 200) throw new Error(key + ' returned HTTP ' + res.status + ': ' + res.text.slice(0, 400));
    return out;
  } finally {
    await api(C, 'POST', '/api/v1/workflows/' + copy.id + '/deactivate').catch((e) => console.log('  deactivate failed: ' + e.message));
  }
}

async function main() {
  const C = n8nConfig();
  const deployed = readJson(DEPLOYED, {});
  const ri = process.argv.indexOf('--resume');
  const outDir = ri > 0 ? path.resolve(process.argv[ri + 1]) : path.join(ROOT, 'test-runs', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(outDir, { recursive: true });
  const made = readJson(path.join(outDir, 'temp-workflows.json'), []);

  // The config object exactly as YT · Autopilot's Config node holds it (placeholders substituted).
  const mainWf = await api(C, 'GET', '/api/v1/workflows/' + deployed.main);
  const config = JSON.parse(mainWf.nodes.find((n) => n.name === 'Config').parameters.jsonOutput);

  const have = (k) => fs.existsSync(path.join(outDir, k + '.json')) ? readJson(path.join(outDir, k + '.json')) : null;
  const step = async (k, input) => have(k) || runStep(C, k, deployed[k], input, outDir, made);
  const stop = (k, o) => { if (!o.ok) { console.log('stopped: ' + k + ' returned ok=false -> ' + JSON.stringify(o).slice(0, 600)); process.exit(1); } };

  const topic = await step('topic', { config }); stop('topic', topic);
  const research = await step('research', { config, topic }); stop('research', research);
  const analysis = await step('analysis', { config, topic, evidence: research.evidence }); stop('analysis', analysis);
  if (!analysis.produce) { console.log('analysis says do not produce: ' + JSON.stringify(analysis).slice(0, 600)); process.exit(1); }
  const script = await step('script', { config, topic, evidence: analysis.evidence, analysis });
  if (!(script.ok && script.passed)) { console.log('outputs in ' + path.relative(process.cwd(), outDir)); process.exit(1); }

  // --video (PLAN Task 15 step 2): SPENDS ElevenLabs credits. Version 900 keeps the worker's job
  // id (<slug>-v<version>-a<attempt>) clear of any real video's, and max_attempts 1 caps the
  // spend at one voicing: every QA retry is a new job that voices the script again.
  if (process.argv.includes('--video')) {
    // --edge: the free voice (edge-tts) and its own word timings instead of Scribe: spends nothing.
    const edge = process.argv.includes('--edge');
    const vcfg = { ...config, runtime: { ...config.runtime, max_attempts: 1, ...(edge ? { tts_provider: 'edge', transcribe: false } : {}) } };
    const video = await step('video', { config: vcfg, gate: script, version_id: null, video_version: process.argv.includes('--version') ? Number(process.argv[process.argv.indexOf('--version') + 1]) : (edge ? 901 : 900), topic_key: topic.topic_key, attempt: 1 });
    console.log('video: ' + JSON.stringify(video).slice(0, 600));
  }
  console.log('outputs in ' + path.relative(process.cwd(), outDir));
  process.exit(0);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
