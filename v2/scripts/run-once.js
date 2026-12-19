#!/usr/bin/env node
/**
 * Live test (PLAN Task 15 step 3): ONE full run of YT · Autopilot, headlessly. SPENDS OpenRouter,
 * ElevenLabs credits, a Gmail send and, on approval, YouTube quota. Ask first.
 *
 *   node v2/scripts/run-once.js            # graft, activate, start one run, remove the graft
 *   node v2/scripts/run-once.js --watch    # status of the newest executions
 *   node v2/scripts/run-once.js --restore  # deactivate main and remove any graft left behind
 *
 * The public API has no "execute workflow" endpoint and n8n_test_workflow drives only webhook
 * triggers, so a Webhook is grafted onto Config, main is activated, the webhook is POSTed, and the
 * graft is removed again. Main STAYS ACTIVE afterwards: the run waits for the review form, and an
 * approval should reach it exactly as it would in production. Its weekly schedule cannot fire
 * before the next Friday 09:00; run --restore after the upload (or before then).
 *
 * n8n refuses to activate a workflow whose Execute Workflow nodes point at unpublished
 * sub-workflows, so they must be active first (they register no trigger and never fire alone).
 * The live workflow is read and written back whole, so every node keeps its credentials block.
 */

const crypto = require('crypto');
const { DEPLOYED, n8nConfig, api, readJson } = require('./lib');

const TRIGGER = 'TEMP · Run Once';
const ENTRY = 'Config';
const SETTINGS_KEYS = ['executionOrder', 'executionTimeout', 'timezone', 'errorWorkflow', 'saveDataErrorExecution',
  'saveDataSuccessExecution', 'saveManualExecutions', 'saveExecutionProgress', 'callerPolicy'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const payload = (wf) => {
  const settings = {};
  for (const k of SETTINGS_KEYS) if (wf.settings && wf.settings[k] !== undefined) settings[k] = wf.settings[k];
  return { name: wf.name, nodes: wf.nodes, connections: wf.connections, settings };
};
const strip = (wf) => {
  wf.nodes = wf.nodes.filter((n) => n.name !== TRIGGER);
  delete wf.connections[TRIGGER];
  return wf;
};

async function newest(C, id, n = 3) {
  const lists = await Promise.all(['', '&status=running', '&status=waiting'].map((q) =>
    api(C, 'GET', '/api/v1/executions?workflowId=' + id + '&limit=20' + q).catch(() => ({ data: [] }))));
  const all = new Map();
  for (const l of lists) for (const e of l.data) all.set(+e.id, e);
  return [...all.values()].sort((a, b) => b.id - a.id).slice(0, n);
}

async function main() {
  const C = n8nConfig();
  const ID = readJson(DEPLOYED, {}).main;
  if (process.argv.includes('--watch')) {
    for (const e of await newest(C, ID)) console.log(e.id, e.status, e.startedAt, e.stoppedAt || '');
    return;
  }
  if (process.argv.includes('--restore')) {
    await api(C, 'POST', '/api/v1/workflows/' + ID + '/deactivate').then(() => console.log('main deactivated'), (e) => console.log('deactivate: ' + e.message.slice(0, 120)));
    const wf = await api(C, 'GET', '/api/v1/workflows/' + ID);
    if (wf.nodes.some((n) => n.name === TRIGGER)) { await api(C, 'PUT', '/api/v1/workflows/' + ID, payload(strip(wf))); console.log('graft removed'); }
    return;
  }

  const live = await api(C, 'GET', '/api/v1/workflows/' + ID);
  const grafted = strip(JSON.parse(JSON.stringify(live)));
  const hookPath = 'yt-run-once-' + crypto.randomBytes(4).toString('hex');
  const entry = grafted.nodes.find((n) => n.name === ENTRY);
  grafted.nodes.push({ id: crypto.randomUUID(), name: TRIGGER, type: 'n8n-nodes-base.webhook', typeVersion: 2.1,
    position: [entry.position[0] - 240, entry.position[1] + 220], webhookId: crypto.randomUUID(),
    parameters: { httpMethod: 'POST', path: hookPath, responseMode: 'onReceived', options: {} } });
  grafted.connections[TRIGGER] = { main: [[{ node: ENTRY, type: 'main', index: 0 }]] };
  await api(C, 'PUT', '/api/v1/workflows/' + ID, payload(grafted));
  console.log('grafted ' + TRIGGER + ' -> ' + ENTRY);
  await api(C, 'POST', '/api/v1/workflows/' + ID + '/activate');
  console.log('main activated');
  await sleep(3000);
  const res = await fetch(C.url + '/webhook/' + hookPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  console.log('run started: webhook ' + res.status);
  await sleep(5000);

  // Remove the graft; main stays active so the review form resumes the run as in production.
  const now = await api(C, 'GET', '/api/v1/workflows/' + ID);
  await api(C, 'PUT', '/api/v1/workflows/' + ID, payload(strip(now)));
  const after = await api(C, 'GET', '/api/v1/workflows/' + ID);
  console.log('graft removed; main ' + after.nodes.length + ' nodes, active=' + after.active +
    ', credentials blocks=' + after.nodes.filter((n) => n.credentials).length);
  for (const e of await newest(C, ID)) console.log('  execution ' + e.id + ' ' + e.status);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
